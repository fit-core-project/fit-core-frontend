import { AxiosError, type InternalAxiosRequestConfig } from "axios"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { POST as exchange } from "@/app/api/session/exchange/route"
import { POST as logout } from "@/app/api/session/logout/route"
import { POST as refresh } from "@/app/api/session/refresh/route"

/*
 * The 30-day login over time, through both real layers: store/authStore and lib/session in every tab, and the Next handlers
 * of /api/session. Only the clock, the browser around the page (storage, cookie jar, locks) and the backend are synthetic.
 * The backend does what session-contract.md and PROOF.md say and nothing else.
 * After every test: what went over the wire, how the cookie was set, and everything JavaScript could read.
 */
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const START = Date.UTC(2026, 11, 29, 3, 0)

const SITE = "http://localhost:3000"
const BACKEND = "https://backend.invalid"
const COOKIE = "__Host-fitcore_session"
const ROUTES: Record<string, (request: Request) => Promise<Response>> = {
    "/api/session/exchange": exchange,
    "/api/session/refresh": refresh,
    "/api/session/logout": logout,
}

/** Two accounts with one address, as after leaving and joining again. Only the `uid` tells them apart. */
const A = "0b6f1c1e-3a52-4c0e-9d0a-5b1f0f6c7a01"
const B = "7f2d9b34-11aa-4e6b-8c55-2f7f3f0d9b02"
const EMAIL = "member@example.invalid"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const jwt = (claims: object) => `${encode({ alg: "none" })}.${encode({ sub: EMAIL, auth: "ROLE_USER", ...claims })}.sig`
const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString())
/** A login from before the 30-day session, as `?token=` still brings it. */
const legacyJwt = (uid: string) => jwt({ uid, jti: "legacy", iat: Date.now() / 1000, exp: (Date.now() + HOUR) / 1000 })

const abortable = <T>(work: Promise<T>, signal?: AbortSignal | null) =>
    Promise.race([work, new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)))])

/* ---------------------------------------------------------------- backend */

interface Session {
    uid: string
    end: number
    credential: string
    revoked: boolean
}

class Backend {
    /** How far the clock of the device is ahead of the server. */
    deviceAhead = 0
    calls: { action: string; url: string; init: RequestInit; headers: Headers }[] = []
    sessions: Session[] = []
    codes = new Map<string, { uid: string; loginAt: number; used: boolean }>()
    private credentials = new Map<string, { session: Session; replacedAt?: number }>()
    private held: Promise<void> | null = null

    now = () => Date.now() - this.deviceAhead
    count = (action: string) => this.calls.filter((call) => call.action === action).length
    ownerOf = (credential?: string) => this.credentials.get(credential ?? "")?.session.uid ?? null

    /** A social login: the code its redirect carries. */
    login(uid: string): string {
        const code = `code-${this.codes.size}`.padEnd(43, "_")
        this.codes.set(code, { uid, loginAt: this.now(), used: false })
        return code
    }

    /** What every other endpoint makes of an access token: its account, or null for a 401. */
    whoIs(token: string | null): string | null {
        if (!token) return null
        const { uid, exp, sid } = claimsOf(token)
        return exp * 1000 > this.now() && !this.sessions[sid]?.revoked ? uid : null
    }

    /** Holds the next answer back until the returned function is called. The backend has already acted by then. */
    holdNextAnswer(): () => void {
        let release = () => {}
        this.held = new Promise((resolve) => (release = resolve))
        return release
    }

    async fetch(url: string, init: RequestInit): Promise<Response> {
        const action = url.slice(`${BACKEND}/api/v1/auth/session/`.length)
        const headers = new Headers(init.headers)
        this.calls.push({ action, url, init, headers })
        const credential = headers.get("cookie")?.slice(COOKIE.length + 1) ?? ""
        const answer =
            action === "exchange" ? this.exchange(headers.get("authorization")!.slice(7), credential) : action === "refresh" ? this.refresh(credential) : this.logout(credential)
        const { held } = this
        this.held = null
        if (held) await abortable(held, init.signal)
        return answer
    }

    private exchange(code: string, replaced: string): Response {
        const proof = this.codes.get(code)
        if (!proof || this.now() - proof.loginAt >= 2 * MINUTE) return refuse(401, "LOGIN_PROOF_INVALID")
        if (proof.used) return refuse(409, "LOGIN_PROOF_USED")
        proof.used = true
        // LoginSessionService.exchange revokes the session whose cookie the browser sent, whoever signs in.
        const known = this.credentials.get(replaced)
        if (known) known.session.revoked = true
        const session = { uid: proof.uid, end: proof.loginAt + 30 * DAY, credential: "", revoked: false }
        this.sessions.push(session)
        return this.issue(session)
    }

    private refresh(credential: string): Response {
        const known = this.credentials.get(credential)
        if (!known || known.session.revoked || this.now() >= known.session.end) return refuse(401, "SESSION_INVALID")
        const { session, replacedAt } = known
        if (replacedAt === undefined) {
            known.replacedAt = this.now()
            return this.issue(session)
        }
        // For 60 seconds the same new one again. Later it counts as stolen.
        if (this.now() - replacedAt <= MINUTE) return this.issue(session, session.credential)
        session.revoked = true
        return refuse(401, "SESSION_INVALID")
    }

    private logout(credential: string): Response {
        const known = this.credentials.get(credential)
        if (known) known.session.revoked = true
        return new Response(null, { status: 204, headers: { "Set-Cookie": `${COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax` } })
    }

    private issue(session: Session, credential = `credential-${this.credentials.size}`): Response {
        session.credential = credential
        if (!this.credentials.has(credential)) this.credentials.set(credential, { session })
        const left = Math.floor((session.end - this.now()) / 1000)
        const iat = Math.floor(this.now() / 1000)
        const expiresIn = Math.min(3600, left)
        const accessToken = jwt({ uid: session.uid, sid: this.sessions.indexOf(session), iat, exp: iat + expiresIn })
        return Response.json(
            // `refreshToken` breaks the contract on purpose: the handlers must not pass it on.
            { accessToken, expiresIn, sessionExpiresAt: new Date(session.end).toISOString(), refreshToken: credential },
            { headers: { "Set-Cookie": `${COOKIE}=${credential}; Path=/; Max-Age=${left}; Secure; HttpOnly; SameSite=Lax` } },
        )
    }
}

const refuse = (status: number, code: string) => Response.json({ status, error: "", code, message: "" }, { status })

/* ---------------------------------------------------------------- browser */

class MemoryStorage {
    data = new Map<string, string>()
    written: string[] = []
    get length() {
        return this.data.size
    }
    key = (index: number) => [...this.data.keys()][index] ?? null
    getItem = (key: string) => this.data.get(key) ?? null
    setItem = (key: string, value: string) => {
        this.written.push(value)
        this.data.set(key, value)
    }
    removeItem = (key: string) => void this.data.delete(key)
}

/** One name, one holder at a time across all tabs, in order. */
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

let backend: Backend
let local: MemoryStorage
let session: MemoryStorage
let offline: boolean
/** The refresh cookie. JavaScript has no way to it. */
let jar: { value: string; expires: number } | null
let setCookies: string[]
/** The 200 answers as the page got them. */
let answers: { accessToken: string; expiresIn: number; sessionExpiresAt: string }[]
/** Everything else JavaScript or a log could get hold of. */
let readable: string[]
let reload: ReturnType<typeof vi.fn>

function storeCookie(line: string) {
    setCookies.push(line)
    const value = line.slice(COOKIE.length + 1).split(";")[0]
    const maxAge = Number(/max-age=(\d+)/i.exec(line)?.[1])
    jar = maxAge > 0 ? { value, expires: Date.now() + maxAge * 1000 } : null
}

async function pageFetch(path: string, init: RequestInit): Promise<Response> {
    readable.push(path)
    if (offline) throw new TypeError("Failed to fetch")
    const headers = new Headers(init.headers)
    headers.set("Origin", SITE)
    headers.set("Host", new URL(SITE).host)
    headers.set("Sec-Fetch-Site", "same-origin")
    if (jar && jar.expires > Date.now()) headers.set("Cookie", `${COOKIE}=${jar.value}`)
    const request = new NextRequest(new URL(path, SITE), { method: init.method, headers, body: init.body })
    const response = await abortable(ROUTES[path](request), init.signal)
    response.headers.getSetCookie().forEach(storeCookie)
    const visible = new Headers(response.headers)
    visible.delete("Set-Cookie")
    const text = await response.text()
    readable.push(text, JSON.stringify([...visible]))
    if (response.ok && text) answers.push(JSON.parse(text))
    return new Response(text || null, { status: response.status, headers: visible })
}

/** Loads the page: new module state, the same browser. Opening one after another is also how a restart looks. */
async function openTab() {
    vi.resetModules()
    const { useAuthStore } = await import("@/store/authStore")
    const session = await import("@/lib/session/renewal")
    return {
        ...session,
        login: () => useAuthStore.getState(),
        signIn: (code: string) =>
            session.signInWithCode(code, (token) => {
                useAuthStore.getState().setToken(token, { renewable: true })
                return true
            }),
    }
}

type Login = ReturnType<Awaited<ReturnType<typeof openTab>>["login"]>

const stored = (): { token: string | null; renewable: boolean } => JSON.parse(local.getItem("auth-storage") ?? "null")?.state ?? { token: null, renewable: false }

const settle = async () => {
    for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve))
}
/** Time with the device awake. */
async function pass(ms: number, step = Math.min(ms, 30 * SECOND), afterEachStep = () => {}) {
    for (let left = ms; left > 0; left -= step) {
        vi.advanceTimersByTime(Math.min(step, left))
        await settle()
        afterEachStep()
    }
}
/** The clock goes on, timers stand still. */
const sleep = (ms: number) => void vi.setSystemTime(Date.now() + ms)
const wake = async () => {
    window.dispatchEvent(new Event("focus"))
    await settle()
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: START })
    backend = new Backend()
    local = new MemoryStorage()
    session = new MemoryStorage()
    offline = false
    jar = null
    setCookies = []
    answers = []
    readable = []
    reload = vi.fn()
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", BACKEND)
    vi.stubGlobal("localStorage", local)
    vi.stubGlobal("sessionStorage", session)
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: local, sessionStorage: session, location: { reload } }))
    vi.stubGlobal("document", Object.assign(new EventTarget(), { cookie: "", visibilityState: "visible", documentElement: { style: {} } }))
    vi.stubGlobal("navigator", { locks: webLocks() })
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
        if (url.startsWith("/")) return pageFetch(url, init)
        if (url.startsWith(`${BACKEND}/`)) return backend.fetch(url, init)
        throw new Error("a request left the test")
    })
    // The timeout of the handlers follows the same clock as everything else.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const controller = new AbortController()
        setTimeout(() => controller.abort(new DOMException("", "TimeoutError")), ms)
        return controller.signal
    })
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
        vi.spyOn(console, level).mockImplementation((...args) => void readable.push(args.map(String).join(" ")))
    }
})

afterEach(() => {
    vi.useRealTimers()
    const { cookie } = document
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()

    for (const { action, url, init, headers } of backend.calls) {
        expect([url, init.method, init.body]).toEqual([`${BACKEND}/api/v1/auth/session/${action}`, "POST", undefined])
        expect(headers.get("origin")).toBe(SITE)
        // Only `exchange` has an Authorization, and it is a code. The other two are known by the cookie alone.
        expect(headers.get("authorization") ?? "").toMatch(action === "exchange" ? /^Bearer [\w-]{43}$/ : /^$/)
        expect(headers.get("cookie") ?? "").toMatch(action === "exchange" ? /^(__Host-fitcore_session=[^;]+)?$/ : /^__Host-fitcore_session=[^;]+$/)
    }
    for (const line of setCookies) {
        const [pair, ...attributes] = line.split("; ")
        expect(pair.startsWith(`${COOKIE}=`)).toBe(true)
        expect(attributes.filter((item) => !item.startsWith("Max-Age=")).sort()).toEqual(["HttpOnly", "Path=/", "SameSite=Lax", "Secure"])
    }
    // The refresh credential never reaches JavaScript, and a code is neither kept nor logged.
    const reachable = [cookie, ...local.written, ...session.written, ...readable].join("\n")
    expect(reachable).not.toMatch(/credential-|refreshToken/)
    for (const code of backend.codes.keys()) expect(reachable).not.toContain(code)
    // A stored login never names one account and carries the token of another.
    for (const value of local.written.filter((item) => item.includes('"state"'))) {
        const { token, user } = JSON.parse(value).state
        if (token) expect(user.id).toBe(claimsOf(token).uid)
    }
})

/* ------------------------------------------------------------------ tests */

describe("signing in with the one-time code", () => {
    it("exchanges the code once and gives the page nothing but the access token", async () => {
        const tab = await openTab()
        const code = backend.login(A)
        expect(await tab.signIn(code)).toBe("signedIn")

        expect(backend.calls.map(({ action, headers }) => [action, headers.get("authorization")])).toEqual([["exchange", `Bearer ${code}`]])
        expect(Object.keys(answers[0]).sort()).toEqual(["accessToken", "expiresIn", "sessionExpiresAt"])
        expect(stored()).toMatchObject({ token: answers[0].accessToken, renewable: true })
        expect([backend.whoIs(tab.login().token), backend.ownerOf(jar?.value)]).toEqual([A, A])
    })

    it.each([
        ["an access JWT", () => legacyJwt(A)],
        ["42 characters", () => "x".repeat(42)],
        ["44 characters", () => "x".repeat(44)],
        ["a character outside base64url", () => "x".repeat(42) + "."],
        ["nothing", () => ""],
    ])("never sends %s to the backend", async (_name, proof) => {
        const tab = await openTab()
        expect(await tab.signIn(proof())).toBe("failed")
        await settle()
        expect([backend.calls, stored().token, jar]).toEqual([[], null, null])
    })

    it("takes a code for less than two minutes, and a late one leaves the login in use alone", async () => {
        const tab = await openTab()
        const inTime = backend.login(A)
        await pass(2 * MINUTE - SECOND)
        expect(await tab.signIn(inTime)).toBe("signedIn")

        const tooLate = backend.login(B)
        await pass(2 * MINUTE)
        const before = [stored(), jar]
        expect(await tab.signIn(tooLate)).toBe("failed")
        await settle()
        expect([stored(), jar]).toEqual(before)
        expect(backend.count("logout")).toBe(0)
    })

    it("signs in once when the same code is used twice, at once and again after a reload", async () => {
        const tab = await openTab()
        const code = backend.login(A)
        expect(await Promise.all([tab.signIn(code), tab.signIn(code)])).toEqual(["signedIn", "failed"])
        const { token } = stored()

        const reloaded = await openTab()
        expect(await reloaded.signIn(code)).toBe("failed")
        await settle()
        expect(stored()).toMatchObject({ token, renewable: true })
        expect([backend.sessions.length, backend.count("refresh"), backend.count("logout")]).toEqual([1, 0, 0])
    })

    it("does not fall back to the cookie of an earlier account when the code was already used", async () => {
        await (await openTab()).signIn(backend.login(A))
        local.removeItem("auth-storage")
        const code = backend.login(B)
        backend.codes.get(code)!.used = true

        const tab = await openTab()
        expect(await tab.signIn(code)).toBe("failed")
        await settle()
        expect([tab.login().token, stored().token, backend.count("refresh")]).toEqual([null, null, 0])
    })

    it("signs the first account out when the answer to the second one's code is lost, because its session was replaced", async () => {
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        const ofA = stored().token
        backend.holdNextAnswer()
        const result = tab.signIn(backend.login(B))
        await settle()
        await pass(9 * SECOND, SECOND)

        // The second try finds the code used. Whose cookie the browser has is not guessed from that, but asked once.
        expect([await result, backend.count("exchange"), backend.count("refresh")]).toEqual(["failed", 3, 1])
        expect([backend.sessions[0].revoked, backend.whoIs(ofA), stored().token, tab.login().user]).toEqual([true, null, null, null])
        await pass(HOUR)
        expect([await tab.tokenForRequest(), backend.count("refresh")]).toEqual([null, 1])
    })

    it("keeps the login in use when a code from before is tried again and only the connection was lost", async () => {
        const tab = await openTab()
        const code = backend.login(A)
        await tab.signIn(code)
        offline = true
        const result = tab.signIn(code)
        await settle()
        offline = false
        await pass(2 * SECOND, SECOND)

        expect([await result, backend.count("exchange"), backend.count("logout")]).toEqual(["failed", 2, 0])
        expect([backend.whoIs(stored().token), stored().renewable, backend.ownerOf(jar?.value), tab.login().user?.id]).toEqual([A, true, A, A])
    })
})

describe("the access token of one hour", () => {
    it("is replaced ahead of time on an open page, about once an hour and without a new login", async () => {
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        const { user, loginId } = tab.login()
        // Off the beat of the regular checks, so that a token which ends between two of them is noticed.
        await pass(10 * SECOND)
        const stop = tab.keepSession()
        await pass(25 * SECOND)
        const refused: number[] = []
        await pass(DAY, 30 * SECOND, () => {
            if (backend.whoIs(stored().token) !== A) refused.push(Date.now() - START)
        })
        stop()

        expect(refused).toEqual([])
        expect(backend.count("refresh")).toBeGreaterThanOrEqual(23)
        expect(backend.count("refresh")).toBeLessThanOrEqual(30)
        expect(tab.login().user).toBe(user)
        expect(tab.login().loginId).toBe(loginId)
        const cookies = backend.calls.filter(({ action }) => action === "refresh").map(({ headers }) => headers.get("cookie"))
        expect(new Set(cookies).size).toBe(cookies.length)
    })

    it.each([
        ["is about to end", HOUR - 30 * SECOND],
        ["ended while the device slept", 9 * HOUR],
    ])("is replaced once for all requests that need it when it %s", async (_name, slept) => {
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        const old = stored().token
        sleep(slept)
        const tokens = await Promise.all(Array.from({ length: 5 }, () => tab.tokenForRequest()))
        expect([new Set(tokens).size, tokens[0] === old, backend.whoIs(tokens[0]), backend.count("refresh")]).toEqual([1, false, A, 1])
    })

    it.each([
        ["goes on when a lost answer is asked for again within a minute", 30 * SECOND, "renewed", A],
        ["ends without another account when the device slept longer before asking again", 2 * MINUTE, "ended", null],
    ])("%s", async (_name, slept, outcome, account) => {
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        await pass(HOUR)
        backend.holdNextAnswer()
        const renewal = tab.renewSession(stored().token!)
        await settle()
        await pass(8 * SECOND, SECOND)
        sleep(slept)
        await pass(SECOND)

        expect([await renewal, backend.count("refresh")]).toEqual([outcome, 2])
        expect(backend.whoIs(stored().token)).toBe(account)
        expect([tab.login().user?.id, stored().renewable]).toEqual([A, account !== null])
    })

    it.each([
        ["ahead", 3 * HOUR, false],
        ["behind", -3 * HOUR, true],
    ])("survives a device clock three hours %s, before and after a restart", async (_name, ahead, refusedAfterRestart) => {
        backend.deviceAhead = ahead
        vi.setSystemTime(START + ahead)
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        const stop = tab.keepSession()
        const refused: number[] = []
        await pass(3 * HOUR, 30 * SECOND, () => {
            if (backend.whoIs(stored().token) !== A) refused.push(backend.now() - START)
        })
        stop()
        expect(refused).toEqual([])
        expect(backend.count("refresh")).toBeLessThanOrEqual(4)

        sleep(2 * HOUR)
        const restarted = await openTab()
        const sent = await restarted.tokenForRequest()
        expect(backend.whoIs(sent)).toBe(refusedAfterRestart ? null : A)
        expect(await restarted.renewAfterRefusal(sent!)).toBe("renewed")
        expect(backend.whoIs(await restarted.tokenForRequest())).toBe(A)
    })

    it("of a login without a session is never renewed, not even with the cookie of the account before it", async () => {
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        const ofA = stored().token
        tab.login().setToken(legacyJwt(B))
        const stop = tab.keepSession()
        await settle()
        expect([backend.whoIs(stored().token), backend.whoIs(ofA), jar]).toEqual([B, null, null])

        await pass(2 * HOUR)
        stop()
        expect(await tab.renewAfterRefusal(stored().token!)).toBe("ended")
        expect([claimsOf(stored().token!).uid, backend.whoIs(stored().token), backend.count("refresh")]).toEqual([B, null, 0])
    })
})

describe("the end after 30 days", () => {
    it.each([
        ["the browser has dropped the cookie", false],
        ["the browser still sends the cookie", true],
    ])("does not move with renewals, sleep or restarts, and is final when %s", async (_name, cookieKept) => {
        const code = backend.login(A)
        const end = START + 30 * DAY
        await pass(90 * SECOND)
        let tab = await openTab()
        await tab.signIn(code)
        for (let day = 1; day < 30; day++) {
            sleep(DAY)
            if (day % 3 === 0) tab = await openTab()
            expect(backend.whoIs(await tab.tokenForRequest())).toBe(A)
            // Counted from the social login, not from the exchange or the last renewal.
            expect(jar!.expires).toBe(end)
        }
        sleep(end - 20 * MINUTE - Date.now())
        const last = await tab.tokenForRequest()
        expect([backend.whoIs(last), claimsOf(last!).exp * 1000, answers.at(-1)!.expiresIn]).toEqual([A, end, 20 * 60])
        expect(new Set(answers.map(({ sessionExpiresAt }) => sessionExpiresAt))).toEqual(new Set([new Date(end).toISOString()]))
        expect(answers).toHaveLength(31)

        if (cookieKept) jar!.expires = Infinity
        sleep(end - Date.now())
        const stop = tab.keepSession()
        await settle()
        expect([backend.whoIs(stored().token), stored().renewable, answers.length]).toEqual([null, false, 31])
        stop()

        const requests = readable.length
        const restarted = await openTab()
        restarted.keepSession()()
        await pass(HOUR)
        expect(await restarted.renewAfterRefusal(stored().token!)).toBe("ended")
        expect(readable).toHaveLength(requests)
    })

    it("has passed for a device that slept through it", async () => {
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        const stop = tab.keepSession()
        sleep(31 * DAY)
        await wake()
        await pass(HOUR)
        stop()
        expect([backend.whoIs(stored().token), stored().renewable, answers.length]).toEqual([null, false, 1])
    })
})

describe("logout", () => {
    it("wins over a renewal that is still on its way, and ends the cookie that one brings", async () => {
        const tab = await openTab()
        const other = await openTab()
        await tab.signIn(backend.login(A))
        await pass(HOUR - MINUTE)
        const token = stored().token!
        const release = backend.holdNextAnswer()
        const renewal = tab.renewSession(token)
        await settle()
        tab.login().logout()
        release()

        expect(await renewal).toBe("changed")
        await settle()
        expect([tab.login().token, stored().token, jar, backend.sessions[0].revoked]).toEqual([null, null, null, true])
        // An access token that is still around is refused at once, and the refusal starts nothing.
        expect(backend.whoIs(answers.at(-1)!.accessToken)).toBeNull()
        expect([await other.renewAfterRefusal(token), await other.tokenForRequest(), backend.count("refresh")]).toEqual(["changed", null, 1])
    })

    it("without Web Locks a late renewal of another tab brings back only a dead cookie", async () => {
        vi.stubGlobal("navigator", {})
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        const other = await openTab()
        await pass(HOUR)
        const release = backend.holdNextAnswer()
        const late = tab.renewSession(stored().token!)
        await settle()
        other.login().logout()
        await settle()
        release()

        expect(await late).toBe("changed")
        expect([stored().token, backend.sessions[0].revoked]).toEqual([null, true])
        const restarted = await openTab()
        const stop = restarted.keepSession()
        await pass(HOUR)
        stop()
        expect([restarted.login().token, stored().token, backend.count("refresh")]).toEqual([null, null, 1])
    })

    it.each([
        ["when the browser is opened again", null, false],
        ["before the next account signs in, whose session stays", B, false],
        ["before the next account signs in, whose session stays even if that answer is lost", B, true],
    ])("made without a connection reaches the server %s", async (_name, next, lost) => {
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        const token = stored().token
        offline = true
        tab.login().logout()
        await settle()
        expect([stored().token, backend.whoIs(token), backend.ownerOf(jar?.value)]).toEqual([null, A, A])

        sleep(8 * HOUR)
        const restarted = await openTab()
        offline = false
        if (lost) backend.holdNextAnswer()
        if (next) {
            const signIn = restarted.signIn(backend.login(next))
            await settle()
            await pass(8 * SECOND, SECOND)
            expect(await signIn).toBe("signedIn")
        }
        const stop = restarted.keepSession()
        await pass(HOUR)
        stop()
        expect(backend.sessions.map(({ revoked }) => revoked)).toEqual(next ? [true, false] : [true])
        expect([backend.whoIs(stored().token), backend.ownerOf(jar?.value), backend.count("logout")]).toEqual([next, next, 1])
    })
})

describe("another account in the same browser", () => {
    it("signs in after the renewal of the first one, whose tab then neither writes nor renews over it", async () => {
        const first = await openTab()
        await first.signIn(backend.login(A))
        const second = await openTab()
        await pass(HOUR - MINUTE)
        const ofA = stored().token!
        const release = backend.holdNextAnswer()
        const renewal = first.renewSession(ofA)
        const signIn = second.signIn(backend.login(B))
        await settle()
        expect(backend.count("exchange")).toBe(1)
        release()
        expect([await renewal, await signIn]).toEqual(["renewed", "signedIn"])
        expect([backend.whoIs(stored().token), backend.ownerOf(jar?.value)]).toEqual([B, B])

        // Zustand saves on every change. The first tab must not put its old login back that way.
        first.login().setIsLoading(false)
        expect(backend.whoIs(stored().token)).toBe(B)

        // A refusal that reaches the first tab only now does not touch the new login, nor does that tab renew it.
        const calls = backend.calls.length
        expect([await first.renewAfterRefusal(ofA), await first.renewSession(ofA)]).toEqual(["changed", "changed"])
        expect([first.login().user?.id, backend.calls.length]).toEqual([A, calls])

        await pass(HOUR)
        expect([backend.whoIs(await second.tokenForRequest()), backend.ownerOf(jar?.value)]).toEqual([B, B])
    })

    it("without Web Locks still waits for the renewal of its own tab", async () => {
        vi.stubGlobal("navigator", {})
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        await pass(HOUR - MINUTE)
        const release = backend.holdNextAnswer()
        const renewal = tab.renewSession(stored().token!)
        const signIn = tab.signIn(backend.login(B))
        await settle()
        expect(backend.count("exchange")).toBe(1)
        release()
        expect([await renewal, await signIn]).toEqual(["renewed", "signedIn"])
        expect([backend.whoIs(stored().token), backend.ownerOf(jar?.value)]).toEqual([B, B])
    })

    it("without Web Locks a late answer for the first account signs nobody into the wrong one", async () => {
        vi.stubGlobal("navigator", {})
        const first = await openTab()
        await first.signIn(backend.login(A))
        const second = await openTab()
        await pass(HOUR - MINUTE)
        const release = backend.holdNextAnswer()
        const late = first.renewSession(stored().token!)
        await settle()
        expect(await second.signIn(backend.login(B))).toBe("signedIn")
        release()
        expect(await late).toBe("changed")
        // The browser now has the cookie of one account next to the login of the other. The exchange has ended its session.
        expect([backend.whoIs(stored().token), backend.ownerOf(jar?.value), backend.sessions[0].revoked]).toEqual([B, A, true])

        await pass(HOUR - MINUTE)
        const { token } = stored()
        expect(await second.renewSession(token!)).toBe("ended")
        expect([stored(), second.login().user?.id, backend.whoIs(token)]).toMatchObject([{ token, renewable: false }, B, B])
    })

    it("without Web Locks a cookie of the first account that still works signs nobody in as the second", async () => {
        vi.stubGlobal("navigator", {})
        // Both codes are sent without a cookie, so neither ends the session of the other. The first page is gone before its
        // answer is there: the browser keeps the cookie, and no script sees the token.
        const release = backend.holdNextAnswer()
        const late = pageFetch("/api/session/exchange", { method: "POST", headers: { Authorization: `Bearer ${backend.login(A)}` } })
        await settle()
        const second = await openTab()
        expect(await second.signIn(backend.login(B))).toBe("signedIn")
        release()
        await late
        expect([backend.whoIs(stored().token), backend.ownerOf(jar?.value), backend.sessions.map(({ revoked }) => revoked)]).toEqual([B, A, [false, false]])

        await pass(HOUR - MINUTE)
        const renewal = second.renewSession(stored().token!)
        await pass(2 * SECOND, SECOND)
        expect(await renewal).toBe("changed")
        expect([second.login().user, stored().token, jar, reload.mock.calls.length]).toEqual([null, null, null, 1])
    })

    it("that is turned down leaves no session behind and is never renewed into the first login", async () => {
        const tab = await openTab()
        await tab.signIn(backend.login(A))
        const ofA = stored().token
        // Nothing was started in this tab, as when the provider comes back in another one.
        expect(session.getItem("fitcore_oauth_intent")).toBeNull()
        expect(await tab.signInWithCode(backend.login(B), () => false)).toBe("refused")
        await settle()
        const ofB = answers.at(-1)!.accessToken
        expect(claimsOf(ofB).uid).toBe(B)
        expect([backend.sessions.map(({ revoked }) => revoked), backend.whoIs(ofA), backend.whoIs(ofB)]).toEqual([[true, true], null, null])
        expect([stored(), tab.login().token, tab.login().user, jar]).toMatchObject([{ token: null, renewable: false }, null, null, null])
        expect(local.written.join()).not.toContain(ofB)

        const stop = tab.keepSession()
        await pass(2 * HOUR)
        stop()
        expect([stored().token, await tab.tokenForRequest(), backend.count("refresh")]).toEqual([null, null, 0])
    })
})

/** A tab with the real HTTP client. Only what would leave the device is caught: `sent` has the account of each request. */
async function openTabWithRequests() {
    const tab = await openTab()
    const { default: http } = await import("@/lib/axios/AxiosController")
    const sent: (string | null)[] = []
    const network = { answers: Promise.resolve() }
    http.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        const token = String(config.headers.Authorization ?? "").slice("Bearer ".length)
        sent.push(token ? claimsOf(token).uid : null)
        await network.answers
        const status = backend.whoIs(token) ? 200 : 401
        const response = { data: "ok", status, statusText: "", headers: {}, config }
        if (status === 401) throw new AxiosError("refused", "ERR_BAD_REQUEST", config, {}, response)
        return response
    }
    return { ...tab, http, sent, network }
}

/* In the moment before a tab hears of the switch. Without the storage event, which these tabs never get, it lasts. */
describe("a tab that still shows the first account after another tab signed in as the second", () => {
    it.each([
        ["right after the switch", 0],
        ["when the token of the second is about to end", HOUR - 30 * SECOND],
    ])("sends nothing with the token of the second, %s", async (_name, later) => {
        const first = await openTab()
        await first.signIn(backend.login(A))
        const second = await openTab()
        await second.signIn(backend.login(B))
        sleep(later)
        expect(first.login().user?.id).toBe(A)

        const sent = await first.tokenForRequest().catch(() => null)
        expect(sent === null ? null : claimsOf(sent).uid).not.toBe(B)
    })

    it("does not sign the second out when its own login has expired", async () => {
        const first = await openTab()
        await first.signIn(backend.login(A))
        backend.sessions[0].revoked = true
        expect(await first.renewSession(stored().token!)).toBe("ended")
        await (await openTab()).signIn(backend.login(B))

        first.login().logout({ expired: true })
        await settle()
        expect([backend.ownerOf(jar?.value), backend.sessions[1].revoked]).toEqual([B, false])
        expect(backend.whoIs(stored().token)).toBe(B)
    })

    it.each([
        ["signs out", (login: Login) => login.logout()],
        ["was withdrawn", (login: Login) => login.logout({ withdrawn: true })],
        ["has expired", (login: Login) => login.logout({ expired: true })],
        ["drops its token", (login: Login) => login.clearToken()],
    ])("ends only itself when it %s", async (_name, end) => {
        const first = await openTab()
        await first.signIn(backend.login(A))
        const second = await openTab()
        await second.signIn(backend.login(B))
        // What all tabs share: the login, the workout in progress, the role cookie for /admin and the refresh cookie.
        local.setItem("fitcore_active_routine", JSON.stringify({ routineBlocks: [] }))
        local.setItem("fitcore_joined_here", "1")
        session.setItem("fitcore_supplement_chat_v1", "[]")
        const shared = () => ({ saved: Object.fromEntries(local.data), role: document.cookie, jar })
        const before = shared()
        expect(before.role).toMatch(/^fit-core-role=ROLE_USER;/)

        end(first.login())
        await settle()
        expect([first.login().token, shared()]).toEqual([null, before])
        // A page that finds nobody signed in may sign out once more, and saves other changes.
        first.login().logout()
        first.login().setIsLoading(false)
        await settle()
        expect([first.login().user, session.getItem("fitcore_supplement_chat_v1"), shared()]).toEqual([null, null, before])
        expect(backend.count("logout")).toBe(0)

        await expect(first.tokenForRequest()).rejects.toThrow("could not be confirmed")
        await pass(HOUR)
        expect(backend.whoIs(await second.tokenForRequest())).toBe(B)
    })

    it.each([
        ["right after the switch", 0],
        ["when the token of the second is about to end", HOUR - 30 * SECOND],
    ])("sends none of its requests through the real HTTP client, %s", async (_name, later) => {
        const first = await openTabWithRequests()
        await first.signIn(backend.login(A))
        const second = await openTabWithRequests()
        await second.signIn(backend.login(B))
        sleep(later)

        await expect(first.http.post("/api/workouts", { memo: "of the first" })).rejects.toMatchObject({ code: "ERR_NETWORK" })
        expect([first.sent, first.login().user?.id, backend.whoIs(stored().token)]).toEqual([[], A, B])
        await expect(second.http.get("/api/profile/me")).resolves.toBe("ok")
        expect(second.sent).toEqual([B])
    })

    it("does not end or use the login of the second when its own request is refused only then", async () => {
        const first = await openTabWithRequests()
        await first.signIn(backend.login(A))
        let answer = () => {}
        first.network.answers = new Promise((resolve) => (answer = resolve))
        const refused = first.http.get("/api/profile/me").catch((error: AxiosError) => error.response?.status)
        await settle()
        backend.sessions[0].revoked = true
        await (await openTab()).signIn(backend.login(B))
        const before = [stored(), jar, document.cookie]
        answer()

        expect([await refused, first.sent]).toEqual([401, [A]])
        await settle()
        expect([stored(), jar, document.cookie]).toEqual(before)
        expect([backend.count("refresh"), backend.count("logout")]).toEqual([0, 0])
    })

    it("sends nothing when the switch happens while it waits for its own renewal", async () => {
        vi.stubGlobal("navigator", {})
        const first = await openTab()
        await first.signIn(backend.login(A))
        const second = await openTab()
        await pass(HOUR - 30 * SECOND)
        const release = backend.holdNextAnswer()
        const sent = first.tokenForRequest().then(() => "sent", (error: Error) => error.name)
        await settle()
        await second.signIn(backend.login(B))
        release()
        expect([await sent, backend.whoIs(stored().token)]).toEqual(["SessionUnavailableError", B])
    })
})

describe("a tab that has not heard of a renewal in another tab", () => {
    it("still signs the same account out everywhere", async () => {
        const first = await openTab()
        await first.signIn(backend.login(A))
        const second = await openTab()
        await pass(HOUR)
        await second.tokenForRequest()
        expect(stored().token).not.toBe(first.login().token)

        first.login().logout()
        await settle()
        expect([stored().token, jar, backend.sessions[0].revoked]).toEqual([null, null, true])
        expect(document.cookie).toMatch(/^fit-core-role=; .*Max-Age=0/)
    })
})
