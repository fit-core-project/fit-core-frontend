import { act, createElement, StrictMode, type FunctionComponent } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { closePage, location, openBrowser, render, settle as flush, storage as local } from "../fixtures/fakeBrowser"

/*
 * What another tab does while the callback page waits for the answer to its code. That tab is a second instance of the
 * real modules on the same storage, and its storage event has not arrived yet: it is a task of its own, and even the reload
 * it causes does not stop an answer that is already here. Handler, AuthProvider, session modules, store and Axios client
 * are real. The browser, router, toast, server and all data are synthetic.
 */
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => location.pathname }))
vi.mock("sonner", () => ({ toast }))

const SITE = "http://localhost:3000"
const BACKEND = "https://backend.invalid"
const CALLBACK = "/oauth2/redirect"
const CODE = "Ab0_-".repeat(8) + "xyz"
const START = Date.UTC(2026, 11, 29, 3, 0)

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (name: string, minutes = 60) => {
    const uid = `${name.repeat(8)}-0000-4000-8000-${name.repeat(12)}`
    const exp = START / 1000 + minutes * 60
    return `${encode({ alg: "none" })}.${encode({ sub: `${name}@example.invalid`, uid, auth: "ROLE_USER", iat: START / 1000, exp })}.sig`
}
const A = tokenFor("a")
const A_NEWER = tokenFor("a", 61)
const A_EXPIRED = tokenFor("a", -5)
const B = tokenFor("b")
const C = tokenFor("c")

const answer = (status: number, body: object | null = null) => new Response(body && JSON.stringify(body), { status })
const granted = (accessToken: string) => answer(200, { accessToken, expiresIn: 3600, sessionExpiresAt: "2027-01-28T03:00:00Z" })

let onSession: Record<string, () => Response | Promise<Response>>
let sessionCalls: { action: string; init: RequestInit }[]
let apiCalls: (string | null)[]
const assign = vi.fn()

const actions = () => sessionCalls.map(({ action }) => action)
const stored = () => {
    const { token = null, renewable = false } = JSON.parse(local.getItem("auth-storage") ?? "null")?.state ?? {}
    return [token, renewable]
}
const goesTo = () => router.replace.mock.calls.map(([path]) => path)
const says = () => toast.error.mock.calls.map(([title]) => title)

function show(address: string) {
    const { pathname, search, hash } = new URL(address, SITE)
    Object.assign(location, { pathname, search, hash })
}
async function settle() {
    for (let i = 0; i < 3; i++) await flush()
}
async function pass(ms: number) {
    await act(async () => void vi.advanceTimersByTime(ms))
    await settle()
}
/** The next answer to `action` waits until the returned function gives it. */
function hold(action: string) {
    let respond!: (response: Response) => void
    onSession[action] = () => new Promise<Response>((resolve) => (respond = resolve))
    return async (response: Response) => {
        respond(response)
        await settle()
    }
}

/** The login this browser has, saved by an earlier page. */
const signedIn = (token: string, renewable = true) =>
    local.setItem("auth-storage", JSON.stringify({ state: { token, user: null, renewable }, version: 0 }))
const startedAs = (intent: "login" | "link") => window.sessionStorage.setItem("fitcore_oauth_intent", intent)

/** New module state in the same browser. An earlier tab keeps its own. */
async function openTab() {
    vi.resetModules()
    const { useAuthStore } = await import("@/store/authStore")
    const { default: http } = await import("@/lib/axios/AxiosController")
    http.defaults.adapter = "fetch"
    return { http, login: () => useAuthStore.getState() }
}
async function open(address: string) {
    show(address)
    const tab = await openTab()
    const { default: AuthProvider } = await import("@/components/AuthProvider")
    const { default: OAuth2RedirectHandler } = await import("@/components/OAuth2RedirectHandler")
    const Page: FunctionComponent = location.pathname === CALLBACK ? OAuth2RedirectHandler : () => null
    await render(createElement(StrictMode, null, createElement(AuthProvider, null, createElement(Page))))
    // AuthProvider shows its content one timer later.
    await pass(1)
    return tab
}

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: START })
    vi.clearAllMocks()
    sessionCalls = []
    apiCalls = []
    onSession = { exchange: () => granted(B), refresh: () => answer(401), logout: () => answer(204) }
    let lock: Promise<unknown> = Promise.resolve()
    const request = (_name: string, _options: object, run: () => Promise<unknown>) => {
        const held = lock.then(run)
        lock = held.catch(() => {})
        return held
    }
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", BACKEND)
    vi.stubGlobal("navigator", { userAgent: "synthetic", locks: { request } })
    vi.stubGlobal("fetch", async (target: string | Request, init: RequestInit = {}) => {
        if (typeof target === "string" && target.startsWith("/api/session/")) {
            const action = target.slice("/api/session/".length)
            sessionCalls.push({ action, init })
            return onSession[action]()
        }
        if (target instanceof Request && target.url.startsWith(`${BACKEND}/`)) {
            apiCalls.push(target.headers.get("authorization"))
            return answer(401, { code: "UNAUTHORIZED" })
        }
        throw new Error("a request left the test")
    })
    router.replace.mockImplementation(show)
    await openBrowser()
    local.data.clear()
    ;(window.sessionStorage as unknown as typeof local).data.clear()
    // Any page of the app that was open before leaves these (utils/accountCutover).
    for (const storage of [local, window.sessionStorage]) storage.setItem("fitcore_account_cutover:v1", "done")
    document.cookie = ""
    Object.assign(location, { assign, reload: vi.fn() })
    Object.assign(window, { history: { state: null, replaceState: (_state: unknown, _title: string, address: string) => show(address) } })
})
afterEach(async () => {
    await closePage()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

describe("a logout in another tab while the code is on its way", () => {
    it.each<[string, "login" | "link", string, string, string]>([
        ["a login as another account", "login", "", B, "로그인하지 못했어요"],
        ["a login as the same account", "login", "", A_NEWER, "로그인하지 못했어요"],
        ["a link", "link", "?mode=link", A_NEWER, "계정을 연결하지 못했어요"],
    ])("wins over %s: nobody is signed in, in any tab, and the new session is ended", async (_name, intent, search, fresh, title) => {
        signedIn(A)
        const other = await openTab()
        startedAs(intent)
        const respond = hold("exchange")
        const page = await open(`${CALLBACK}${search}#code=${CODE}`)
        await act(async () => other.login().logout())
        expect([stored(), page.login().token]).toEqual([[null, false], A])

        await respond(granted(fresh))
        expect([stored(), page.login().token, page.login().user]).toEqual([[null, false], null, null])
        expect([goesTo(), says()]).toEqual([["/login"], [title]])
        expect([actions()[0], actions().includes("logout"), actions().includes("refresh")]).toEqual(["exchange", true, false])
    })

    it("also wins when the callback page was left before the answer", async () => {
        signedIn(A)
        const other = await openTab()
        startedAs("login")
        const respond = hold("exchange")
        const page = await open(`${CALLBACK}#code=${CODE}`)
        await act(async () => other.login().logout())
        await closePage()

        await respond(granted(B))
        expect([stored(), page.login().token, goesTo(), says()]).toEqual([[null, false], null, [], []])
    })

    it("does not send the member of a refused link back to a profile that is signed out", async () => {
        signedIn(A)
        const other = await openTab()
        startedAs("link")
        const respond = hold("exchange")
        await open(`${CALLBACK}?mode=link#code=${CODE}`)
        await act(async () => other.login().logout())

        await respond(answer(409, { code: "LOGIN_PROOF_USED" }))
        expect([stored(), goesTo(), says()]).toEqual([[null, false], ["/login"], ["계정을 연결하지 못했어요"]])
    })
})

describe("another login in another tab while the code is on its way", () => {
    it("stays, and the account this page still had is not stored over it", async () => {
        signedIn(A)
        const other = await openTab()
        startedAs("login")
        const respond = hold("exchange")
        const page = await open(`${CALLBACK}#code=${CODE}`)
        // An access token in the address waits for no lock, so this can happen in the middle of an exchange.
        await act(async () => other.login().setToken(C))

        await respond(granted(B))
        expect([stored(), page.login().token, goesTo(), says()]).toEqual([[C, false], C, ["/my"], ["쓰던 계정을 그대로 유지했어요"]])
    })

    it("is not a reason to refuse when it is only a newer token of the same account", async () => {
        signedIn(A)
        startedAs("login")
        const respond = hold("exchange")
        await open(`${CALLBACK}#code=${CODE}`)
        signedIn(A_NEWER)

        await respond(granted(B))
        expect([stored(), goesTo(), says(), actions()]).toEqual([[B, true], ["/"], [], ["exchange"]])
    })
})

describe("in a tab where the app was open before", () => {
    it("the login returns once to the page the member came from", async () => {
        window.sessionStorage.setItem("fitcore_auth_return_to", "/my/records?week=2")
        startedAs("login")
        await open(`${CALLBACK}?mode=login#code=${CODE}`)
        expect([stored(), goesTo()]).toEqual([[B, true], ["/my/records?week=2"]])
        expect(window.sessionStorage.getItem("fitcore_auth_return_to")).toBeNull()
    })

    it("a renewal that starts before the callback is read tells nobody the code", async () => {
        signedIn(A_EXPIRED)
        startedAs("login")
        const respond = hold("refresh")
        await open(`${CALLBACK}#code=${CODE}`)
        expect([actions(), location.hash]).toEqual([["refresh"], ""])
        const { init } = sessionCalls[0]
        // A referrer never has a fragment, and this policy leaves out the path as well.
        expect([init.headers, init.body, init.referrerPolicy]).toEqual([{}, undefined, "strict-origin"])

        await respond(granted(A))
        expect([actions(), stored(), goesTo()]).toEqual([["refresh", "exchange"], [B, true], ["/"]])
        expect([...local.data.values(), document.cookie].join()).not.toContain(CODE)
    })

    it("a login that ends is announced once and leaves by the route guard alone, after one repeat", async () => {
        signedIn(A)
        onSession.refresh = () => granted(A_NEWER)
        const page = await open("/my?tab=1")
        // What AuthInitializer does after its first check. The guard waits for it.
        await act(async () => page.login().setIsLoading(false))

        let failure: unknown
        await act(async () => void (failure = await page.http.get("/api/profile/me").catch((error: unknown) => error)))
        expect(failure).toMatchObject({ response: { status: 401 } })
        await pass(2_000)
        expect([apiCalls, actions().filter((action) => action === "refresh")]).toEqual([[`Bearer ${A}`, `Bearer ${A_NEWER}`], ["refresh"]])
        expect([stored(), says(), goesTo(), assign.mock.calls]).toEqual([[null, false], ["로그인이 만료됐어요"], ["/login?next=%2Fmy%3Ftab%3D1"], []])
    })
})
