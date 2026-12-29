import { act, StrictMode, useState, type ReactElement } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { AxiosError } from "axios"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { PRIVACY_VERSION, TERMS_VERSION } from "@/app/terms/version"
import { A, AUTH_KEY, B, HOUR, MINUTE, openBrowser, sleep, tokenFor, uidOf, type Behaviour } from "./sessionHarness"

/*
 * Loading a page, coming back to it and signing in, on the real React DOM: providers, session check, gates, OAuth callback,
 * login page, stores and HTTP client. Only the network, the router and the toasts are fake.
 */
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), pathname: "/my" }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => nav.pathname }))
vi.mock("next/link", () => ({ default: () => null }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/components/AppInstall", () => ({ AppInstallProvider: ({ children }: { children: ReactElement }) => children }))

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null
let browser: ReturnType<typeof openBrowser>
let tab: Awaited<ReturnType<typeof browser.openTab>>
/** Requests to the API, without the session calls. */
let requests: string[]
/** What the address showed whenever a session call left. */
let addresses: string[]
/** One entry per mount of the private screen: a form in it would have been emptied as often. */
let mounts: number
let people: Set<unknown>
let caches: Set<unknown>
let render: () => ReactElement

const refreshes = () => browser.server.times("refresh")
const run = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const text = () => browser.page.body.textContent
const visited = () => nav.replace.mock.calls.map(([path]) => path)

/** A page load at `path`: new modules, the same browser. */
async function load(path: string, wrap: (app: ReactElement) => ReactElement = (app) => app) {
    await act(async () => root?.unmount())
    browser.page.body.textContent = ""
    const url = new URL(path, "https://app.example.invalid")
    const go = ({ pathname, search, hash }: URL) => {
        nav.pathname = pathname
        Object.assign(browser.location, { pathname, search, hash })
    }
    go(url)

    tab = await browser.openTab()
    const { default: api } = await import("@/lib/axios/AxiosController")
    const { default: Providers } = await import("@/components/Providers")
    const { ProtectedContent } = await import("@/components/AuthProvider")
    const { default: AuthInitializer } = await import("@/app/components/AuthInitializer")
    const { default: AgreementGate } = await import("@/components/AgreementGate")
    const { default: OAuth2RedirectHandler } = await import("@/components/OAuth2RedirectHandler")
    const { default: LoginPage } = await import("@/app/login/page")
    const { default: AccessGate } = await import("@/app/admin/accounts/_components/AccessGate")
    const { useSignedIn } = await import("@/hooks/useLogin")

    api.defaults.adapter = async (config) => {
        requests.push(`${config.method} ${config.url}`)
        await Promise.resolve()
        const token = String(config.headers.Authorization ?? "").replace("Bearer ", "")
        const status = !token || tab.isTokenExpired(token) ? 401 : 200
        const data = {
            "/api/v1/auth/agreements": { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, accepted: true },
            "/api/profile/me": { userId: uidOf(token), email: "member@example.invalid", nickname: "회원", goalType: "strength" },
            "/api/trainer/me": { role: "ADMIN", owner: true },
        }[config.url ?? ""]
        const response = { data, status, statusText: "", headers: {}, config }
        if (status === 401) throw new AxiosError("refused", "ERR_BAD_REQUEST", config, null, response)
        return response
    }
    function Private() {
        const [mount] = useState(() => ++mounts)
        people.add(useSignedIn())
        caches.add(useQueryClient())
        return <p>PRIVATE {mount}</p>
    }
    function App() {
        const screen =
            nav.pathname === "/oauth2/redirect" ? <OAuth2RedirectHandler /> : nav.pathname === "/login" ? <LoginPage /> : nav.pathname.startsWith("/admin") ? (
                <AccessGate requireAdmin>
                    <Private />
                </AccessGate>
            ) : (
                <Private />
            )
        return (
            <Providers>
                <AuthInitializer />
                <ProtectedContent>
                    <AgreementGate>{screen}</AgreementGate>
                </ProtectedContent>
            </Providers>
        )
    }
    render = () => wrap(<App />)
    nav.replace.mockImplementation((next: string) => {
        go(new URL(next, "https://app.example.invalid"))
        root?.render(render())
    })
    root = createRoot(browser.page.body.appendChild(browser.page.createElement("div")) as unknown as Element)
    await act(async () => root!.render(render()))
    await run()
}

/** Signed in some time ago in this browser, through the real callback. */
async function signedIn(uid = A) {
    await load(`/oauth2/redirect#code=${browser.server.code(uid)}`)
    await run()
    expect(uidOf(tab.login().token)).toBe(uid)
    await act(async () => root?.unmount())
    root = null
    reset()
}
function reset() {
    vi.clearAllMocks()
    browser.server.calls = []
    requests = []
    addresses = []
    mounts = 0
    people = new Set()
    caches = new Set()
}

beforeAll(async () => {
    openBrowser()
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    // React DOM looks for the browser while it loads.
    createRoot = (await import("react-dom/client")).createRoot as unknown as typeof createRoot
})
beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-29T00:00:00Z"))
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://backend.example.invalid")
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    vi.spyOn(console, "warn").mockImplementation(() => {})
    browser = openBrowser()
    const { fetch } = browser.server
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
        addresses.push(`${browser.location.pathname}${browser.location.search}${browser.location.hash}`)
        return fetch(url, init)
    })
    // The first load of a browser runs a clean-up that later ones do not.
    await browser.openTab()
    reset()
})
afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

describe("opening the app after the token has ended", () => {
    it("shows nothing private and no login page until the renewal answers, then goes on", async () => {
        await signedIn()
        sleep(8 * HOUR)
        browser.server.next.refresh = [{ after: 2_000 }]
        await load("/my")
        await run(1_000)
        // Nor a message that something could not be checked: that is not known yet.
        expect([text(), visited(), requests]).toEqual(["", [], []])
        await run(1_500)
        expect([text(), visited(), refreshes(), toast.error.mock.calls]).toEqual(["PRIVATE 1", [], 1, []])
        expect(requests).toEqual(["get /api/v1/auth/agreements", "get /api/profile/me"])
    })

    it("leaves for the login page once when the session has ended too, and stays there", async () => {
        await signedIn()
        sleep(8 * HOUR)
        browser.server.revoke(A)
        await load("/my")
        await run()
        expect([visited(), tab.login().token, mounts]).toEqual([["/login?next=%2Fmy"], null, 0])
        expect(toast.error).toHaveBeenCalledTimes(1)
        await run(HOUR)
        browser.window.emit("focus")
        await run(MINUTE)
        expect([visited().length, browser.server.actions(), requests, browser.location.reload.mock.calls]).toEqual([1, ["refresh"], [], []])
    })

    it("keeps the login without a connection, says that it could not check, and opens once it is back", async () => {
        await signedIn()
        sleep(8 * HOUR)
        browser.server.always.refresh = "offline"
        await load("/my")
        await run(3_000)
        expect(text()).toContain("약관 동의를 확인하지 못했어요")
        expect([visited(), uidOf(tab.login().token), toast.error.mock.calls]).toEqual([[], A, []])
        browser.server.always = {}
        browser.window.emit("online")
        await run()
        expect([text(), visited()]).toEqual(["PRIVATE 1", []])
    })

    it("treats a login from before as always: once to the login page, without asking the session server", async () => {
        const token = tokenFor(A)
        browser.local.setItem(AUTH_KEY, JSON.stringify({ state: { token, user: null }, version: 0 }))
        await load("/my")
        expect([text(), tab.login().renewable]).toEqual(["PRIVATE 1", false])
        sleep(2 * HOUR)
        await load("/my")
        expect([visited(), tab.login().token, browser.server.calls]).toEqual([["/login?next=%2Fmy"], null, []])
    })

    it("does not bounce between /login and /admin: back only with a token that is good again", async () => {
        await signedIn()
        sleep(8 * HOUR)
        browser.server.always.refresh = "offline"
        // proxy.ts sends /admin here once the role cookie has ended with the token.
        browser.page.cookie = ""
        await load("/login?next=%2Fadmin")
        await run(5_000)
        expect([visited(), browser.page.cookie]).toEqual([[], ""])
        browser.server.always = {}
        browser.window.emit("online")
        await run()
        expect(visited()).toEqual(["/admin"])
        expect(browser.page.cookie).toContain("fit-core-role=ROLE_USER")
    })
})

describe("a page that stays open", () => {
    it("keeps everything on screen while its token is renewed for hours", async () => {
        await signedIn()
        await load("/my")
        const { token } = tab.login()
        const checks = requests.length
        await run(5 * HOUR)
        expect(refreshes()).toBe(5)
        expect(tab.login().token).not.toBe(token)
        expect(requests.slice(checks)).toEqual([])
        expect([text(), mounts, people.size, caches.size, visited()]).toEqual(["PRIVATE 1", 1, 1, 1, []])
    })

    it("starts over with another account, with a cache of its own", async () => {
        await signedIn()
        await load("/my")
        await act(async () => tab.login().setToken(tokenFor(B)))
        await run()
        expect([text(), mounts, people.size, caches.size]).toEqual(["PRIVATE 2", 2, 2, 2])
    })

    it("starts over with another role of the same account", async () => {
        await signedIn()
        await load("/my")
        await act(async () => void tab.login().continueLogin(tokenFor(A, { role: "ROLE_TRAINER" }), true))
        await run()
        expect([mounts, caches.size]).toEqual([2, 2])
    })

    it("takes over what another tab renewed, without loading again", async () => {
        await signedIn()
        await load("/my")
        const before = browser.local.getItem(AUTH_KEY)
        const token = tokenFor(A)
        browser.local.setItem(AUTH_KEY, JSON.stringify({ state: { token, user: tab.login().user, renewable: true }, version: 0 }))
        await act(async () => browser.tell(before))
        await run()
        expect([tab.login().token, mounts, browser.location.reload.mock.calls, refreshes()]).toEqual([token, 1, [], 0])
    })

    it.each<[string, () => string | null]>([
        ["signed out", () => null],
        ["signed in as someone else", () => tokenFor(B)],
        ["signed in with another role", () => tokenFor(A, { role: "ROLE_ADMIN" })],
    ])("hides and loads again when another tab %s", async (_name, token) => {
        await signedIn()
        await load("/my")
        const before = browser.local.getItem(AUTH_KEY)
        browser.local.setItem(AUTH_KEY, JSON.stringify({ state: { token: token(), user: null, renewable: false }, version: 0 }))
        await act(async () => browser.tell(before))
        expect([browser.location.reload.mock.calls.length, browser.page.documentElement.style.visibility]).toEqual([1, "hidden"])
    })

    it("confirms an administrator again for another login, not for a renewed token", async () => {
        await signedIn()
        await load("/admin/accounts")
        await run()
        const asked = () => requests.filter((request) => request.endsWith("/api/trainer/me")).length
        expect([text(), asked()]).toEqual(["PRIVATE 1", 1])
        await run(3 * HOUR)
        const before = browser.local.getItem(AUTH_KEY)
        browser.local.setItem(AUTH_KEY, JSON.stringify({ state: { token: tokenFor(A), user: tab.login().user, renewable: true }, version: 0 }))
        await act(async () => browser.tell(before))
        await run()
        expect([text(), asked()]).toEqual(["PRIVATE 1", 1])
        await act(async () => tab.login().setToken(tokenFor(A)))
        await run()
        expect([text(), asked()]).toEqual(["PRIVATE 2", 2])
    })
})

describe("the callback with a code", () => {
    it("uses the code once in StrictMode, takes it out of the address first and returns to where the member was", async () => {
        browser.tab.setItem("fitcore_auth_return_to", "/my?tab=stats")
        const code = browser.server.code(A)
        await load(`/oauth2/redirect?mode=login#code=${code}`, (app) => <StrictMode>{app}</StrictMode>)
        await run()
        expect([browser.server.actions(), addresses]).toEqual([["exchange"], ["/oauth2/redirect"]])
        // Without Next's own state the router takes the clean address over as well.
        expect(browser.window.history.replaceState.mock.calls).toEqual([[null, "", "/oauth2/redirect"]])
        expect([visited(), uidOf(tab.login().token), tab.login().renewable]).toEqual([["/my?tab=stats"], A, true])
        expect(JSON.stringify([...browser.local.data, ...browser.tab.data, visited(), toast.error.mock.calls])).not.toContain(code)
        expect(toast.error).not.toHaveBeenCalled()
    })

    it.each<[string, () => string]>([
        ["a code in the query", () => `?code=${browser.server.code(A)}`],
        ["an access token as code", () => `#code=${tokenFor(A)}`],
        ["a code that is too short", () => `#code=${browser.server.code(A).slice(1)}`],
        ["a bad code next to a good token", () => `?token=${tokenFor(A)}#code=short`],
        ["an error next to a code", () => `?error=denied#code=${browser.server.code(A)}`],
        ["nothing", () => ""],
    ])("signs nobody in and exchanges nothing for %s", async (_name, address) => {
        await load(`/oauth2/redirect${address()}`)
        await run(MINUTE)
        expect([browser.server.calls, tab.login().token, visited()]).toEqual([[], null, ["/login"]])
        expect([browser.location.search, browser.location.hash, toast.error.mock.calls.length]).toEqual(["", "", 1])
    })

    it.each<[string, Behaviour | null]>([
        ["is refused", null],
        ["was used before", { status: 409, code: "LOGIN_PROOF_USED" }],
        ["gets no answer", { status: 503 }],
    ])("goes back to the login page once when the code %s", async (_name, behaviour) => {
        if (behaviour) browser.server.always.exchange = behaviour
        await load(`/oauth2/redirect#code=${"x".repeat(43)}`)
        await run(5_000)
        expect([tab.login().token, visited(), toast.error.mock.calls.length, refreshes()]).toEqual([null, ["/login"], 1, 0])
    })

    it("still takes a token from a server without sessions, for as long as that lasts, and never exchanges it", async () => {
        await load(`/oauth2/redirect?token=${tokenFor(A)}`)
        await run()
        expect([visited(), uidOf(tab.login().token), tab.login().renewable]).toEqual([["/"], A, false])
        expect([browser.location.search, browser.server.calls]).toEqual(["", []])
    })

    it("opens the app when the same callback is loaded a second time", async () => {
        const address = `/oauth2/redirect?token=${tokenFor(A)}`
        await load(address)
        await run()
        await load(address)
        await run()
        expect([text(), visited()]).toEqual(["PRIVATE 2", ["/", "/"]])
    })

    it("is not cut short by an older login that has ended", async () => {
        browser.local.setItem(AUTH_KEY, JSON.stringify({ state: { token: tokenFor(A), user: null }, version: 0 }))
        sleep(2 * HOUR)
        browser.server.next.exchange = [{ after: 3_000 }]
        await load(`/oauth2/redirect#code=${browser.server.code(A)}`)
        await run(4_000)
        expect([visited(), tab.login().renewable, toast.error.mock.calls]).toEqual([["/"], true, []])
    })

    it("neither signs in nor pulls back a member who went to another page meanwhile, and ends the session that came too late", async () => {
        browser.server.next = { exchange: [{ after: 3_000 }], logout: [{ after: 1_000 }] }
        await load(`/oauth2/redirect#code=${browser.server.code(A)}`)
        await act(async () => nav.replace("/terms"))
        nav.replace.mockClear()
        expect([browser.server.actions(), browser.server.cookie]).toEqual([["exchange"], null])

        // The late answer did bring a cookie. Its session is over on the server before the browser drops it.
        await run(3_500)
        expect(browser.server.cookie).not.toBeNull()
        expect([browser.server.actions(), browser.server.owner()]).toEqual([["exchange", "logout"], null])

        await run(MINUTE)
        expect([browser.server.actions(), browser.server.cookie, browser.server.owner()]).toEqual([["exchange", "logout"], null, null])
        expect([tab.login().token, tab.login().renewable, browser.stored().token ?? null]).toEqual([null, false, null])
        expect([visited(), browser.location.pathname, toast.error.mock.calls, toast.success.mock.calls]).toEqual([[], "/terms", [], []])
    })
})

describe("the callback for a member who is signed in", () => {
    const intent = (value: string) => browser.tab.setItem("fitcore_oauth_intent", value)

    it("connects an account and goes on with the new session", async () => {
        await signedIn()
        intent("link")
        await load(`/oauth2/redirect?mode=link#code=${browser.server.code(A)}`)
        await run()
        expect([visited(), toast.success.mock.calls, tab.login().renewable, browser.server.owner()]).toEqual([["/my"], [["계정을 연결했어요"]], true, A])
    })

    it.each<[string, string, string]>([
        ["a link that came back as a login", "link", ""],
        ["a link that failed", "link", "?mode=link&error=conflict"],
        ["a login nobody started here", "", "?mode=login"],
    ])("does not use the code of %s: that would replace their session", async (_name, started, query) => {
        await signedIn()
        if (started) intent(started)
        const { cookie } = browser.server
        await load(`/oauth2/redirect${query}#code=${browser.server.code(B)}`)
        await run()
        expect([browser.server.calls, browser.server.cookie, visited()]).toEqual([[], cookie, ["/my"]])
        expect([uidOf(tab.login().token), tab.login().renewable, toast.error.mock.calls.length]).toEqual([A, true, 1])
    })

    it("ends the session of a link that turns out to be another account's, and signs the member out", async () => {
        await signedIn()
        intent("link")
        await load(`/oauth2/redirect?mode=link#code=${browser.server.code(B)}`)
        await run()
        // The exchange has ended the member's own session and access token on the server as well.
        expect([tab.login().token, tab.login().renewable, browser.stored().token ?? null]).toEqual([null, false, null])
        expect([browser.server.cookie, browser.server.owner(), visited()]).toEqual([null, null, ["/login"]])
        expect(toast.error.mock.calls).toEqual([["계정을 연결하지 못했어요", { description: "로그인한 뒤 프로필에서 다시 시도해 주세요." }]])
        expect(toast.success).not.toHaveBeenCalled()
    })

    it("switches accounts after a login started on the login page", async () => {
        await signedIn()
        intent("login")
        await load(`/oauth2/redirect#code=${browser.server.code(B)}`)
        await run()
        expect([uidOf(tab.login().token), tab.login().renewable, browser.server.owner(), visited()]).toEqual([B, true, B, ["/"]])
    })
})
