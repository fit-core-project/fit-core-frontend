import { act, createElement, StrictMode, useEffect } from "react"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { POST as exchange } from "@/app/api/session/exchange/route"
import { POST as logout } from "@/app/api/session/logout/route"
import { POST as refresh } from "@/app/api/session/refresh/route"
import { closePage, location, openBrowser, render, settle as flush, storage as local } from "../fixtures/fakeBrowser"

/*
 * What one browser does over time: the real OAuth callback page under AuthProvider and Strict Mode, the real session
 * modules and stores, the real Axios client with its interceptors, and the real Next handlers behind /api/session.
 * Synthetic are only the clock, the browser around the page (address bar, history, storage, cookie jar, locks), the
 * router, the toast and the backend. No request leaves the test; an unknown address fails it.
 */
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => location.pathname }))
vi.mock("sonner", () => ({ toast }))

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const SITE = "http://localhost:3000"
const BACKEND = "https://backend.invalid"
const COOKIE = "__Host-fitcore_session"
const CALLBACK = "/oauth2/redirect"
const HANDLERS: Record<string, (request: Request) => Promise<Response>> = {
    "/api/session/exchange": exchange,
    "/api/session/refresh": refresh,
    "/api/session/logout": logout,
}

const A = "0b6f1c1e-3a52-4c0e-9d0a-5b1f0f6c7a01"
const B = "7f2d9b34-11aa-4e6b-8c55-2f7f3f0d9b02"
const ADDRESS: Record<string, string> = { [A]: "member-a@example.invalid", [B]: "member-b@example.invalid" }

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const jwt = (uid: string, claims: object) => `${encode({ alg: "none" })}.${encode({ sub: ADDRESS[uid], uid, auth: "ROLE_USER", ...claims })}.sig`
const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString())
const seconds = (ms: number) => Math.floor(ms / 1000)

const abortable = <T>(work: Promise<T>, signal?: AbortSignal | null) =>
    Promise.race([
        work,
        new Promise<never>((_, reject) => {
            if (signal?.aborted) reject(signal.reason)
            signal?.addEventListener("abort", () => reject(signal.reason))
        }),
    ])

/* ---------------------------------------------------------------- backend */

interface Session {
    uid: string
    end: number
    revoked: boolean
}
interface ApiCall {
    route: string
    /** Whose token it carried, also when that token was refused. */
    as: string | null
    token: string | null
    body: string
    status: number
}

let backend: ReturnType<typeof createBackend>

function createBackend() {
    const codes = new Map<string, { uid: string; loginAt: number; used: boolean }>()
    const sessions: Session[] = []
    const credentials = new Map<string, { session: Session; next?: string }>()
    const refusedTokens = new Set<string>()
    const sessionCalls: { action: string; headers: Headers }[] = []
    const api: ApiCall[] = []
    const gates: { matches: (route: string) => boolean; open: Promise<void> }[] = []

    const fail = (status: number, code: string) => Response.json({ status, error: "", code, message: "" }, { status })
    const issue = (session: Session, value = `credential-${credentials.size}`) => {
        credentials.set(value, credentials.get(value) ?? { session })
        const left = seconds(session.end - Date.now())
        const expiresIn = Math.min(3600, left)
        const iat = seconds(Date.now())
        return Response.json(
            {
                accessToken: jwt(session.uid, { sid: sessions.indexOf(session), n: credentials.size, iat, exp: iat + expiresIn }),
                expiresIn,
                sessionExpiresAt: new Date(session.end).toISOString(),
            },
            { headers: { "Set-Cookie": `${COOKIE}=${value}; Path=/; Max-Age=${left}; Secure; HttpOnly; SameSite=Lax` } },
        )
    }

    const actions: Record<string, (headers: Headers) => Response> = {
        exchange(headers) {
            const proof = codes.get((headers.get("authorization") ?? "").slice("Bearer ".length))
            if (!proof || Date.now() - proof.loginAt >= 2 * MINUTE) return fail(401, "LOGIN_PROOF_INVALID")
            if (proof.used) return fail(409, "LOGIN_PROOF_USED")
            proof.used = true
            // LoginSessionService.exchange revokes the session whose cookie the browser replaced.
            const replaced = credentials.get((headers.get("cookie") ?? "").slice(COOKIE.length + 1))
            if (replaced) replaced.session.revoked = true
            const session = { uid: proof.uid, end: proof.loginAt + 30 * DAY, revoked: false }
            sessions.push(session)
            return issue(session)
        },
        refresh(headers) {
            const known = credentials.get((headers.get("cookie") ?? "").slice(COOKIE.length + 1))
            if (!known || known.session.revoked) return fail(401, "SESSION_INVALID")
            const answer = issue(known.session, known.next)
            known.next ??= [...credentials.keys()].at(-1)
            return answer
        },
        logout(headers) {
            const known = credentials.get((headers.get("cookie") ?? "").slice(COOKIE.length + 1))
            if (known) known.session.revoked = true
            return new Response(null, { status: 204, headers: { "Set-Cookie": `${COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax` } })
        },
    }

    const whoIs = (token: string | null) => {
        if (!token || refusedTokens.has(token)) return null
        const { uid, exp, sid } = claimsOf(token)
        return exp * 1000 > Date.now() && !sessions[sid]?.revoked ? (uid as string) : null
    }

    /** The backend has decided by the time an answer is held back. */
    const passGate = async (route: string, signal?: AbortSignal | null) => {
        const index = gates.findIndex(({ matches }) => matches(route))
        if (index >= 0) await abortable(gates.splice(index, 1)[0].open, signal)
    }

    return {
        codes,
        sessions,
        sessionCalls,
        api,
        whoIs,
        count: (action: string) => sessionCalls.filter((call) => call.action === action).length,
        ownerOf: (credential?: string) => {
            const session = credentials.get(credential ?? "")?.session
            return session && !session.revoked ? session.uid : null
        },
        login(uid: string) {
            const code = `code-${codes.size}`.padEnd(43, "_")
            codes.set(code, { uid, loginAt: Date.now(), used: false })
            return code
        },
        refuse: (token: string) => void refusedTokens.add(token),
        /** Holds back the next answer for `route` ("exchange", "GET /api/…") until the returned function is called. */
        hold(route: string) {
            let release = () => {}
            const open = new Promise<void>((resolve) => (release = resolve))
            gates.push({ matches: (asked) => asked === route, open })
            return release
        },
        async session(url: string, init: RequestInit) {
            const action = url.slice(`${BACKEND}/api/v1/auth/session/`.length)
            const headers = new Headers(init.headers)
            expect([init.method, init.body]).toEqual(["POST", undefined])
            sessionCalls.push({ action, headers })
            const answer = actions[action](headers)
            await passGate(action, init.signal)
            return answer
        },
        async call(request: Request) {
            const { pathname } = new URL(request.url)
            const route = `${request.method} ${pathname}`
            const token = request.headers.get("authorization")?.slice("Bearer ".length) ?? null
            const uid = whoIs(token)
            api.push({ route, as: token && claimsOf(token).uid, token, body: await request.text(), status: uid ? 200 : 401 })
            expect(request.headers.get("cookie")).toBeNull()
            await passGate(route, request.signal)
            return uid ? Response.json({ owner: uid }) : fail(401, "UNAUTHORIZED")
        },
    }
}

/* ---------------------------------------------------------------- browser */

let jar: { value: string; expires: number } | null
/** The addresses of this tab, oldest first. The last one is on screen. */
let history: string[]
/** What was in the address bar whenever the page sent a code. */
let addressAtCall: string[]
/** Every text the page was given or put anywhere. */
let readable: string[]
let effects: number
let offline: boolean

function show(address: string) {
    const { pathname, search, hash, href } = new URL(address, SITE)
    Object.assign(location, { pathname, search, hash, href })
}

async function pageFetch(path: string, init: RequestInit) {
    if (path.endsWith("/exchange")) addressAtCall.push((location as unknown as { href: string }).href)
    readable.push(path)
    expect(init.body).toBeUndefined()
    if (offline) throw new TypeError("Failed to fetch")
    const headers = new Headers(init.headers)
    headers.set("Origin", SITE)
    headers.set("Host", new URL(SITE).host)
    headers.set("Sec-Fetch-Site", "same-origin")
    if (jar && jar.expires > Date.now()) headers.set("Cookie", `${COOKIE}=${jar.value}`)
    const response = await abortable(HANDLERS[path](new NextRequest(new URL(path, SITE), { method: init.method, headers })), init.signal)
    for (const line of response.headers.getSetCookie()) {
        expect(line).toMatch(/^__Host-fitcore_session=[^;]*; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/)
        const maxAge = Number(/Max-Age=(\d+)/.exec(line)![1])
        jar = maxAge > 0 ? { value: line.slice(COOKIE.length + 1).split(";")[0], expires: Date.now() + maxAge * 1000 } : null
    }
    const text = await response.text()
    const visible = new Headers(response.headers)
    visible.delete("Set-Cookie")
    readable.push(text, JSON.stringify([...visible]))
    return new Response(text || null, { status: response.status, headers: visible })
}

function webLocks() {
    let last: Promise<unknown> = Promise.resolve()
    return {
        request: (_name: string, _options: object, run: () => Promise<unknown>) => {
            const held = last.then(run)
            last = held.catch(() => {})
            return held
        },
    }
}

const settle = async () => {
    for (let i = 0; i < 3; i++) await flush()
}
async function pass(ms: number) {
    await act(async () => void vi.advanceTimersByTime(ms))
    await settle()
}

/** Loads the app: new module state in the same browser. An earlier page keeps running, as another tab does. */
async function openTab() {
    vi.resetModules()
    const { useAuthStore } = await import("@/store/authStore")
    const { default: http } = await import("@/lib/axios/AxiosController")
    const { signInWithCode } = await import("@/lib/session/renewal")
    // In Node the default would be its own http client. This one goes through the browser's `fetch`.
    http.defaults.adapter = "fetch"
    return {
        http,
        login: () => useAuthStore.getState(),
        signIn: (code: string) =>
            signInWithCode(code, (token) => {
                useAuthStore.getState().setToken(token, { renewable: true })
                return true
            }),
    }
}

function EffectProbe() {
    useEffect(() => void effects++, [])
    return null
}

/** The provider sends the browser to the callback page: a full page load in this tab. */
async function arrive(address: string) {
    await closePage()
    history.push(address)
    show(address)
    effects = 0
    const tab = await openTab()
    const { default: AuthProvider } = await import("@/components/AuthProvider")
    const { default: OAuth2RedirectHandler } = await import("@/components/OAuth2RedirectHandler")
    await render(createElement(StrictMode, null, createElement(AuthProvider, null, createElement(EffectProbe), createElement(OAuth2RedirectHandler))))
    // AuthProvider shows its content one timer later.
    await pass(1)
    // React really ran the effects of the callback page twice.
    expect(effects).toBe(2)
    return tab
}

/** What /login and the profile leave in the tab before they go to the provider (utils/oauthIntent). */
const startedAs = (intent: "login" | "link") => window.sessionStorage.setItem("fitcore_oauth_intent", intent)
/** Signs in through the callback page. */
async function signedIn(uid: string) {
    startedAs("login")
    const tab = await arrive(`${CALLBACK}#code=${backend.login(uid)}`)
    expect([backend.whoIs(stored().token), stored().renewable]).toEqual([uid, true])
    router.replace.mockClear()
    toast.error.mockClear()
    return tab
}

const stored = (): { token: string | null; renewable: boolean } => {
    const { token = null, renewable = false } = JSON.parse(local.getItem("auth-storage") ?? "null")?.state ?? {}
    return { token, renewable }
}
/** Whose access token is stored, and whose working session the cookie stands for. */
const browserIs = () => [stored().token && claimsOf(stored().token!).uid, backend.ownerOf(jar?.value)]
const wentTo = () => router.replace.mock.calls.map(([path]) => path)
const toasts = () => toast.error.mock.calls.map(([title]) => title)
const outcomeOf = (request: Promise<unknown>) =>
    request.then(
        (data) => ({ data }),
        (error) => ({ code: error.code as string | undefined, status: error.response?.status as number | undefined }),
    )
const assign = vi.fn()
const reload = vi.fn()

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: Date.UTC(2026, 11, 29, 3, 0) })
    vi.clearAllMocks()
    backend = createBackend()
    jar = null
    history = []
    addressAtCall = []
    readable = []
    offline = false
    local.data.clear()
    show("/")
    Object.assign(location, { assign, reload })
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", BACKEND)
    vi.stubGlobal("navigator", { userAgent: "synthetic", locks: webLocks() })
    vi.stubGlobal("fetch", (target: string | Request, init: RequestInit = {}) => {
        const url = typeof target === "string" ? target : target.url
        if (url.startsWith("/api/session/")) return pageFetch(url, init)
        if (url.startsWith(`${BACKEND}/api/v1/auth/session/`)) return backend.session(url, init)
        if (url.startsWith(`${BACKEND}/`) && target instanceof Request) return backend.call(target)
        throw new Error("a request left the test")
    })
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const controller = new AbortController()
        setTimeout(() => controller.abort(new DOMException("", "TimeoutError")), ms)
        return controller.signal
    })
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
        vi.spyOn(console, level).mockImplementation((...args) => void readable.push(args.map(String).join(" ")))
    }
    router.replace.mockImplementation((path: string) => {
        history[history.length - 1] = path
        show(path)
    })
    await openBrowser()
    ;(window.sessionStorage as unknown as typeof local).data.clear()
    document.cookie = ""
    Object.assign(window, {
        history: {
            state: null,
            replaceState: (state: unknown, _title: string, address: string) => {
                readable.push(JSON.stringify(state))
                history[history.length - 1] = address
                show(address)
            },
        },
    })
    document.documentElement.style.visibility = ""
    // The member has opened the app before going to a provider. The first load also cleans up what older versions left.
    await openTab()
})

afterEach(async () => {
    await closePage()
    const kept = [document.cookie, ...local.data.values(), ...(window.sessionStorage as unknown as typeof local).data.values()]
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()

    // On the wire: a code only as the Bearer of `exchange`, the cookie only between the handlers and the backend.
    for (const { action, headers } of backend.sessionCalls) {
        expect(headers.get("authorization") ?? "").toMatch(action === "exchange" ? /^Bearer [\w-]{43}$/ : /^$/)
        expect(headers.get("origin")).toBe(SITE)
    }
    const reachable = [...kept, ...readable, ...history, ...addressAtCall, ...backend.api.map(({ body, token }) => `${body} ${token}`), JSON.stringify([toast.error.mock.calls, toast.success.mock.calls])].join("\n")
    expect(reachable).not.toMatch(/credential-/)
    for (const code of backend.codes.keys()) expect(reachable).not.toContain(code)
})

/* ------------------------------------------------------------------ tests */

describe("the callback page in Strict Mode", () => {
    it("uses the code once and has cleared the address and its history entry before the first request", async () => {
        history = ["/login"]
        startedAs("login")
        window.sessionStorage.setItem("fitcore_auth_return_to", "/my/records?week=2")
        const code = backend.login(A)
        const release = backend.hold("exchange")
        const tab = await arrive(`${CALLBACK}?mode=login#code=${code}`)

        // The answer is still on its way.
        expect([history, addressAtCall]).toEqual([["/login", CALLBACK], [SITE + CALLBACK]])
        expect([stored().token, wentTo()]).toEqual([null, []])
        release()
        await settle()

        expect(backend.sessionCalls.map(({ action, headers }) => [action, headers.get("authorization")])).toEqual([["exchange", `Bearer ${code}`]])
        expect([browserIs(), stored().renewable, tab.login().user?.id, tab.login().loginId]).toEqual([[A, A], true, A, 1])
        expect([wentTo(), history]).toEqual([["/my/records?week=2"], ["/login", "/my/records?week=2"]])
        expect(toast.error).not.toHaveBeenCalled()
        expect(window.sessionStorage.getItem("fitcore_auth_return_to")).toBeNull()
        expect(window.sessionStorage.getItem("fitcore_oauth_intent")).toBeNull()
        expect(document.cookie).toMatch(/^fit-core-role=/)
    })

    it.each<[string, (code: string) => string, string]>([
        ["an error next to a good code", (code) => `?error=access_denied#code=${code}`, "/login"],
        ["a broken code next to an access token", () => `?token=${jwt(A, { exp: seconds(Date.now() + HOUR) })}#code=short`, "/login"],
        ["an empty code next to an access token", () => `?token=${jwt(A, { exp: seconds(Date.now() + HOUR) })}#code=`, "/login"],
        ["an access token in place of the code", () => `#code=${jwt(A, { exp: seconds(Date.now() + HOUR) })}`, "/login"],
    ])("signs nobody in and sends nothing for %s", async (_name, address, target) => {
        startedAs("login")
        await arrive(CALLBACK + address(backend.login(A)))
        expect([stored().token, jar, backend.sessionCalls, addressAtCall]).toEqual([null, null, [], []])
        expect([wentTo(), toasts(), history]).toEqual([[target], ["로그인하지 못했어요"], [target]])
    })

    it("does not sign in from the cookie when it is reloaded while the answer is on its way", async () => {
        startedAs("login")
        backend.hold("exchange")
        await arrive(`${CALLBACK}#code=${backend.login(A)}`)
        // The reload loads what is in the address bar by now: no code. The first page never hears its answer.
        await arrive(history.pop()!)
        expect([stored().token, wentTo(), backend.count("exchange"), backend.count("refresh")]).toEqual([null, ["/login"], 1, 0])
    })

    it("discards a login after the member leaves the callback and never redirects from the new page", async () => {
        startedAs("login")
        const release = backend.hold("exchange")
        await arrive(`${CALLBACK}#code=${backend.login(A)}`)
        await closePage()
        router.replace("/terms")
        router.replace.mockClear()
        release()
        await settle()
        expect([browserIs(), stored().renewable, wentTo(), location.pathname]).toEqual([[null, null], false, [], "/terms"])
    })
})

describe("from one account to another", () => {
    it("moves the login, the cookie and the device data to B, and keeps A's data from B", async () => {
        await signedIn(A)
        local.setItem("fitcore_active_routine", JSON.stringify({ routineDraftId: "of-a" }))
        startedAs("login")
        const tab = await arrive(`${CALLBACK}#code=${backend.login(B)}`)

        expect([browserIs(), tab.login().user?.id, wentTo()]).toEqual([[B, B], B, ["/"]])
        expect(local.getItem("fitcore_active_routine")).toBeNull()
        expect(await tab.http.get("/api/profile/me")).toEqual({ owner: B })
    })

    it("first finishes a renewal of A that the callback page itself started, and still ends as B", async () => {
        await signedIn(A)
        await closePage()
        await pass(2 * HOUR)
        startedAs("login")
        const release = backend.hold("refresh")
        await arrive(`${CALLBACK}#code=${backend.login(B)}`)
        // One cookie, one call at a time.
        expect(backend.sessionCalls.map(({ action }) => action)).toEqual(["exchange", "refresh"])
        release()
        await settle()
        expect(backend.sessionCalls.map(({ action }) => action)).toEqual(["exchange", "refresh", "exchange"])
        expect([browserIs(), wentTo(), toasts(), assign.mock.calls]).toEqual([[B, B], ["/"], [], []])
    })

    it("does not happen for a login nobody started here, and its code stays unused", async () => {
        await signedIn(A)
        const { token } = stored()
        const code = backend.login(B)
        await arrive(`${CALLBACK}#code=${code}`)
        expect([stored(), browserIs(), backend.codes.get(code)!.used]).toEqual([{ token, renewable: true }, [A, A], false])
        expect([wentTo(), toasts(), history.at(-1)]).toEqual([["/my"], ["쓰던 계정을 그대로 유지했어요"], "/my"])
    })

    it("does not happen again when an old callback address is opened, whatever was started since", async () => {
        startedAs("login")
        const ofA = `${CALLBACK}#code=${backend.login(A)}`
        await arrive(ofA)
        await signedIn(B)
        const { token } = stored()

        await arrive(ofA)
        expect([wentTo(), backend.count("exchange")]).toEqual([["/my"], 2])
        router.replace.mockClear()
        startedAs("login")
        const tab = await arrive(ofA)
        expect([wentTo(), backend.count("exchange"), backend.count("logout")]).toEqual([["/login"], 3, 0])
        expect([stored(), browserIs()]).toEqual([{ token, renewable: true }, [B, B]])
        await pass(HOUR)
        expect(await tab.http.get("/api/profile/me")).toEqual({ owner: B })
    })

    // The exchange has revoked A's session and its access token on the server, so there is no login of A to keep.
    it("is refused for a link, which ends the new session and signs A out, whose session it replaced", async () => {
        await signedIn(A)
        const ofA = stored().token
        startedAs("link")
        const tab = await arrive(`${CALLBACK}?mode=link#code=${backend.login(B)}`)
        expect([wentTo(), toasts()]).toEqual([["/login"], ["계정을 연결하지 못했어요"]])
        expect([browserIs(), stored().renewable, jar, tab.login().token, tab.login().user]).toEqual([[null, null], false, null, null, null])
        expect([backend.whoIs(ofA), backend.sessions.map(({ revoked }) => revoked)]).toEqual([null, [true, true]])
        expect(document.cookie).toMatch(/^fit-core-role=; .*Max-Age=0/)

        await outcomeOf(tab.http.get("/api/profile/me"))
        await pass(HOUR)
        expect([backend.api.map(({ token }) => token), backend.count("refresh"), backend.count("logout")]).toEqual([[null], 0, 1])
    })

    it("signs A out when the member leaves the callback before the answer for B, and never uses B", async () => {
        await signedIn(A)
        startedAs("login")
        const release = backend.hold("exchange")
        const tab = await arrive(`${CALLBACK}#code=${backend.login(B)}`)
        await closePage()
        release()
        await settle()
        expect([browserIs(), jar, tab.login().token, wentTo()]).toEqual([[null, null], null, null, []])
        expect([backend.sessions.map(({ revoked }) => revoked), backend.count("refresh")]).toEqual([[true, true], 0])
    })

    it("with an access token in the address ends A's session and never renews B with A's cookie", async () => {
        await signedIn(A)
        startedAs("login")
        const ofB = jwt(B, { exp: seconds(Date.now() + HOUR) })
        const tab = await arrive(`${CALLBACK}?token=${ofB}`)
        expect([stored(), jar, backend.sessions[0].revoked]).toEqual([{ token: ofB, renewable: false }, null, true])
        expect([history.join(), backend.count("exchange")]).toEqual(["/,/", 1])

        backend.refuse(ofB)
        expect(await outcomeOf(tab.http.get("/api/profile/me"))).toMatchObject({ status: 401 })
        expect([stored().token, backend.count("refresh"), toasts()]).toEqual([null, 0, ["로그인이 만료됐어요"]])
    })
})

describe("a logout while the code is on its way", () => {
    /** Signed in as A, the member starts a login as B, and signs out of A before the answer is there. */
    async function signOutOfAWhileBSignsIn() {
        await signedIn(A)
        startedAs("login")
        const release = backend.hold("exchange")
        const tab = await arrive(`${CALLBACK}#code=${backend.login(B)}`)
        await act(async () => tab.login().logout())
        const between = [stored().token, backend.count("exchange")]
        release()
        await settle()
        return between
    }
    /** Signed in as A in two tabs, one links another provider to A, and the other signs out before the answer is there. */
    async function signOutInAnotherTabWhileLinking() {
        await signedIn(A)
        const other = await openTab()
        startedAs("link")
        const release = backend.hold("exchange")
        await arrive(`${CALLBACK}?mode=link#code=${backend.login(A)}`)
        await act(async () => other.login().logout())
        const between = [stored().token, backend.count("exchange")]
        release()
        await settle()
        return between
    }

    it.each([
        ["of A during a login as B", signOutOfAWhileBSignsIn],
        ["in another tab during a link", signOutInAnotherTabWhileLinking],
    ])("%s never leaves the token of one account next to the cookie of another", async (_name, run) => {
        expect(await run()).toEqual([null, 2])
        const [token, cookie] = browserIs()
        expect(token).toBe(cookie)
    })

    // lib/session/renewal.ts: "A logout, another account or a newer token that came in the meantime wins".
    it("of A during a login as B wins over the late answer", async () => {
        await signOutOfAWhileBSignsIn()
        expect(browserIs()).toEqual([null, null])
    })

    it("in another tab during a link wins over the late answer", async () => {
        await signOutInAnotherTabWhileLinking()
        expect(browserIs()).toEqual([null, null])
    })

    it("in another tab at the moment the new login is stored still wins", async () => {
        await signedIn(A)
        const other = await openTab()
        const tab = await openTab()
        const { signInWithCode } = await import("@/lib/session/renewal")
        startedAs("link")
        const outcome = await signInWithCode(backend.login(A), (token) => {
            tab.login().setToken(token, { renewable: true })
            other.login().logout()
            return true
        })
        await settle()
        expect([outcome, browserIs(), jar, tab.login().token]).toEqual(["refused", [null, null], null, null])
        expect(backend.sessions.map(({ revoked }) => revoked)).toEqual([true, true])
    })

    // session-contract.md, 14:37:47: the logout revokes every access token of its session at once.
    it("of A during a login as B still ends A's session on the server", async () => {
        await signOutOfAWhileBSignsIn()
        expect(backend.sessions[0].revoked).toBe(true)
    })
})

describe("a refused request of the real Axios client", () => {
    it("is sent once more after one shared renewal, with the same body", async () => {
        const tab = await signedIn(A)
        const old = stored().token!
        backend.refuse(old)
        const answers = await Promise.all([
            tab.http.get("/api/profile/me"),
            tab.http.get("/api/workouts", { params: { ids: [1, 2] } }),
            tab.http.put("/api/profile/me", { nickname: "회원" }),
            tab.http.delete("/api/workouts/7"),
            tab.http.post("/api/meals", { requestId: "r-1", name: "식사" }),
        ])
        expect(answers).toEqual(Array(5).fill({ owner: A }))
        expect([backend.count("refresh"), backend.api.length]).toEqual([1, 10])
        for (const route of new Set(backend.api.map((call) => call.route))) {
            const [first, second, ...more] = backend.api.filter((call) => call.route === route)
            expect([more, first.token, first.status, second.token, second.status]).toEqual([[], old, 401, stored().token, 200])
            expect(second.body).toBe(first.body)
        }
        expect(backend.api.find(({ route }) => route.startsWith("PUT"))!.body).toBe('{"nickname":"회원"}')
        expect([browserIs(), stored().renewable, toasts(), assign.mock.calls]).toEqual([[A, A], true, [], []])
    })

    it("is not sent again when a second one could count twice, and does not end the login", async () => {
        const tab = await signedIn(A)
        backend.refuse(stored().token!)
        expect(await outcomeOf(tab.http.post("/api/meals", { name: "식사" }))).toEqual({ code: "ERR_NETWORK", status: undefined })
        expect([backend.api.length, backend.count("refresh"), browserIs(), toasts()]).toEqual([1, 1, [A, A], []])
        // The member tries again.
        expect(await tab.http.post("/api/meals", { name: "식사" })).toEqual({ owner: A })
        expect(backend.count("refresh")).toBe(1)
    })

    it("is never sent a third time, and then the login ends once", async () => {
        const tab = await signedIn(A)
        show("/my?tab=1")
        const release = backend.hold("refresh")
        backend.refuse(stored().token!)
        const outcome = outcomeOf(tab.http.get("/api/profile/me"))
        await settle()
        // The session ends on the server after the renewal, so the new token is refused as well.
        backend.sessions[0].revoked = true
        release()
        expect(await outcome).toMatchObject({ status: 401 })
        expect([backend.api.map(({ status }) => status), backend.count("refresh"), stored().token]).toEqual([[401, 401], 1, null])
        await pass(2 * SECOND)
        expect([toasts(), assign.mock.calls]).toEqual([["로그인이 만료됐어요"], [["/login?next=%2Fmy%3Ftab%3D1"]]])
    })

    it("keeps the login when the renewal gets no answer", async () => {
        const tab = await signedIn(A)
        backend.refuse(stored().token!)
        offline = true
        const outcome = outcomeOf(tab.http.get("/api/profile/me"))
        for (let i = 0; i < 4; i++) await pass(SECOND)
        expect(await outcome).toEqual({ code: "ERR_NETWORK", status: undefined })
        expect([browserIs(), stored().renewable, toasts(), backend.api.length]).toEqual([[A, A], true, [], 1])
        offline = false
        expect(await tab.http.get("/api/profile/me")).toEqual({ owner: A })
    })

    it("is not sent again after the caller cancelled it during the renewal", async () => {
        const tab = await signedIn(A)
        backend.refuse(stored().token!)
        const release = backend.hold("refresh")
        const caller = new AbortController()
        const outcome = outcomeOf(tab.http.get("/api/profile/me", { signal: caller.signal }))
        await settle()
        caller.abort()
        release()
        expect(await outcome).toEqual({ code: "ERR_CANCELED", status: undefined })
        expect([backend.api.length, browserIs()]).toEqual([1, [A, A]])
    })
})

describe("an answer that is late", () => {
    it("and refuses A's token leaves B's login alone", async () => {
        const ofA = await signedIn(A)
        const release = backend.hold("GET /api/profile/me")
        backend.refuse(stored().token!)
        const outcome = outcomeOf(ofA.http.get("/api/profile/me"))
        await settle()
        await signedIn(B)
        const { token } = stored()
        release()

        expect(await outcome).toMatchObject({ status: 401 })
        await pass(2 * SECOND)
        expect([stored(), browserIs()]).toEqual([{ token, renewable: true }, [B, B]])
        expect([backend.api.map(({ as }) => as), backend.count("refresh"), backend.count("logout")]).toEqual([[A], 0, 0])
        expect([toasts(), assign.mock.calls]).toEqual([[], []])
    })

    it("and refuses the repeated request of A leaves B's login alone", async () => {
        const ofA = await signedIn(A)
        backend.refuse(stored().token!)
        const releaseRefresh = backend.hold("refresh")
        const outcome = outcomeOf(ofA.http.get("/api/profile/me"))
        await settle()
        backend.sessions[0].revoked = true
        const releaseRepeat = backend.hold("GET /api/profile/me")
        releaseRefresh()
        await settle()
        expect(backend.api.map(({ as, status }) => [as, status])).toEqual([[A, 401], [A, 401]])
        await signedIn(B)
        releaseRepeat()

        expect(await outcome).toMatchObject({ status: 401 })
        await pass(2 * SECOND)
        expect([browserIs(), backend.api.length, toasts(), assign.mock.calls]).toEqual([[B, B], 2, [], []])
    })

    it("and renews A after a logout neither repeats the request nor signs A in again", async () => {
        const tab = await signedIn(A)
        backend.refuse(stored().token!)
        const release = backend.hold("refresh")
        const outcome = outcomeOf(tab.http.get("/api/profile/me"))
        await settle()
        await act(async () => tab.login().logout())
        release()

        expect(await outcome).toMatchObject({ status: 401 })
        await pass(2 * SECOND)
        expect([stored().token, tab.login().token, jar, backend.sessions[0].revoked]).toEqual([null, null, null, true])
        expect([backend.api.length, toasts(), assign.mock.calls]).toEqual([1, [], []])
    })

    it("from the sign-in as B keeps a waiting request of A from going out as B", async () => {
        const ofA = await signedIn(A)
        // Without the page nothing renews ahead of time.
        await closePage()
        await pass(HOUR - 30 * SECOND)
        const other = await openTab()
        const release = backend.hold("exchange")
        const signIn = other.signIn(backend.login(B))
        await settle()
        // The token of A is about to end, so the request has to wait for its renewal, and that for the sign-in.
        const outcome = outcomeOf(ofA.http.put("/api/profile/me", { nickname: "of-a" }))
        await settle()
        expect([backend.count("refresh"), backend.api.length]).toEqual([0, 0])
        release()
        expect([await signIn, await outcome]).toEqual(["signedIn", { code: "ERR_NETWORK", status: undefined }])
        expect([backend.api, browserIs()]).toEqual([[], [B, B]])
    })
})

describe("the page of A after another tab signed in as B", () => {
    async function pageOfAWhileBIsSignedIn() {
        const ofA = await signedIn(A)
        const other = await openTab()
        await act(async () => void (await other.signIn(backend.login(B))))
        return ofA
    }

    it("does not put A back, and reloads as soon as it is told", async () => {
        const ofA = await pageOfAWhileBIsSignedIn()
        ofA.login().setIsLoading(false)
        expect([ofA.login().user?.id, browserIs(), reload.mock.calls.length]).toEqual([A, [B, B], 0])

        const { listeners } = window as unknown as { listeners: { type: string; run: (event: object) => void }[] }
        await act(async () => listeners.filter(({ type }) => type === "storage").forEach(({ run }) => run({ type: "storage", key: "auth-storage" })))
        expect([reload.mock.calls.length, document.documentElement.style.visibility, browserIs()]).toEqual([1, "hidden", [B, B]])
    })

    // Until the browser has delivered that event and unloaded the page, its requests take B's token from storage.
    it("does not write what was entered as A into B's account", async () => {
        const ofA = await pageOfAWhileBIsSignedIn()
        await outcomeOf(ofA.http.post("/api/workouts", { requestId: "r-1", memo: "of-a" }))
        expect(backend.api.filter(({ as }) => as === B)).toEqual([])
    })
})
