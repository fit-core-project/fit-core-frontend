import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { A, AUTH_KEY, B, DAY, finish, HOUR, MINUTE, openBrowser, pass, sleep, tokenFor, uidOf, type Behaviour } from "./sessionHarness"

/* The real store, session calls and renewal against the server of the contract, on a fake clock. */

let browser: ReturnType<typeof openBrowser>
type Tab = Awaited<ReturnType<typeof browser.openTab>>
let tab: Tab
let stops: (() => void)[] = []
/** The part of AuthProvider that keeps a page signed in. */
const watch = (of: Tab) => void stops.push(of.keepSession())
const refreshes = () => browser.server.times("refresh")

beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-29T00:00:00Z"))
    browser = openBrowser()
    tab = await browser.openTab()
})
afterEach(() => {
    for (const stop of stops) stop()
    stops = []
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe("signing in with a code", () => {
    it("sends it once, as the contract says, and keeps only the access token", async () => {
        const code = browser.server.code(A)
        const accept = vi.fn((token: string) => (tab.login().setToken(token, { renewable: true }), true))
        expect(await finish(tab.signInWithCode(code, accept))).toBe("signedIn")

        expect(browser.server.calls).toHaveLength(1)
        const { init } = browser.server.calls[0]
        expect(init).toMatchObject({ method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", referrerPolicy: "strict-origin" })
        expect(init.headers).toEqual({ Authorization: `Bearer ${code}` })
        expect("body" in init).toBe(false)
        expect(browser.stored()).toMatchObject({ token: accept.mock.calls[0][0], renewable: true })
        const kept = JSON.stringify([...browser.local.data, ...browser.tab.data])
        expect(kept).not.toContain(code)
        expect(kept).not.toContain(browser.server.cookie)
    })

    it.each<[string, string | null, boolean]>([
        ["43 letters, digits, - and _", "Ab9-_".padEnd(43, "x"), true],
        ["one too few", "x".repeat(42), false],
        ["one too many", "x".repeat(44), false],
        ["another character", "x".repeat(42) + ".", false],
        ["a line break at the end", "x".repeat(43) + "\n", false],
        ["an access token", tokenFor(A), false],
        ["nothing", null, false],
    ])("tells a code from %s", (_name, value, expected) => {
        expect(tab.isLoginCode(value)).toBe(expected)
    })

    it("signs nobody in with a refused code, and ends what an earlier login left behind (401)", async () => {
        browser.server.plantCookie(B)
        expect(await finish(tab.signInWithCode("x".repeat(43), () => true))).toBe("failed")
        await pass(0)
        expect(browser.server.actions()).toEqual(["exchange", "logout"])
        expect([tab.login().token, browser.server.cookie]).toEqual([null, null])
    })

    it("keeps the login in use and its session when a code is refused", async () => {
        await finish(tab.signIn(A))
        const { token } = tab.login()
        await finish(tab.signInWithCode("x".repeat(43), () => true))
        expect(tab.login()).toMatchObject({ token, renewable: true })
        expect([browser.server.owner(), browser.server.times("logout")]).toEqual([A, 0])
    })

    it("does not sign in through the cookie when the code was used before (409)", async () => {
        const code = browser.server.code(A)
        await finish(tab.signInWithCode(code, () => true))
        const accept = vi.fn(() => true)
        expect(await finish(tab.signInWithCode(code, accept))).toBe("failed")
        expect(accept).not.toHaveBeenCalled()
        expect([tab.login().token, refreshes(), browser.server.times("logout"), browser.server.owner()]).toEqual([null, 0, 0, A])
    })

    it.each<[string, Behaviour]>([
        ["a busy server", { status: 409, code: "SESSION_BUSY" }],
        ["a failed gateway", { status: 502 }],
        ["a lost connection", "offline"],
    ])("tries once more after %s, not again", async (_name, behaviour) => {
        browser.server.next.exchange = [behaviour]
        expect(await finish(tab.signIn(A))).toBe("signedIn")
        browser.server.calls = []
        tab.login().logout()
        await pass(0)
        browser.server.always.exchange = behaviour
        expect(await finish(tab.signIn(A))).toBe("failed")
        expect([browser.server.times("exchange"), tab.login().token]).toEqual([2, null])
    })

    it("does not guess when the answer was lost: the code is used up, and nobody is signed in", async () => {
        browser.server.next.exchange = ["lost"]
        expect(await finish(tab.signIn(A))).toBe("failed")
        expect([tab.login().token, refreshes()]).toEqual([null, 0])
    })

    it("ends the new session when its token is turned down, and stops renewing the login in use", async () => {
        await finish(tab.signIn(A))
        expect(await finish(tab.signInWithCode(browser.server.code(B), () => false))).toBe("refused")
        await pass(0)
        expect(tab.login()).toMatchObject({ token: null, user: null, renewable: false })
        expect([browser.server.owner(), browser.server.actions().at(-1)]).toEqual([null, "logout"])
    })
})

describe("staying signed in", () => {
    it("lasts 30 days from the sign-in and not longer, however often it is renewed", async () => {
        await finish(tab.signIn(A))
        const start = Date.now()
        watch(tab)
        while (Date.now() + 55 * MINUTE < start + 30 * DAY) {
            sleep(50 * MINUTE)
            await pass(5 * MINUTE)
            expect([tab.isTokenExpired(tab.login().token!), tab.login().renewable]).toEqual([false, true])
        }
        expect(refreshes()).toBeGreaterThan(600)
        await pass(56 * MINUTE)
        expect(Date.now()).toBeGreaterThan(start + 30 * DAY)
        expect([tab.login().renewable, tab.isTokenExpired(tab.login().token!)]).toEqual([false, true])
        const calls = browser.server.calls.length
        await pass(HOUR)
        expect(browser.server.calls).toHaveLength(calls)
    })

    it("renews an open page before the token ends, with nothing but the cookie", async () => {
        await finish(tab.signIn(A))
        const { user, loginId } = tab.login()
        const key = tab.loginKeyOf(tab.login())
        watch(tab)
        await pass(54 * MINUTE)
        expect(refreshes()).toBe(0)
        await pass(2 * MINUTE)
        expect(refreshes()).toBe(1)
        const { init } = browser.server.calls.at(-1)!
        expect([init.headers, "body" in init]).toEqual([{}, false])
        // Same person, same login: nothing keyed by it starts over.
        expect(tab.login().user).toBe(user)
        expect([tab.login().loginId, tab.loginKeyOf(tab.login())]).toEqual([loginId, key])
        expect(browser.page.cookie).toContain("fit-core-role=ROLE_USER")
    })

    it.each<[string, () => void]>([
        ["the tab is shown again", () => browser.page.emit("visibilitychange")],
        ["the window gets the focus", () => browser.window.emit("focus")],
        ["the page is restored", () => browser.window.emit("pageshow", { persisted: true })],
        ["the connection returns", () => browser.window.emit("online")],
    ])("renews at once after a night when %s", async (_name, wake) => {
        await finish(tab.signIn(A))
        watch(tab)
        sleep(9 * HOUR)
        wake()
        await pass(0)
        expect([refreshes(), tab.isTokenExpired(tab.login().token!)]).toEqual([1, false])
    })

    it("leaves a hidden tab alone until it is shown", async () => {
        await finish(tab.signIn(A))
        watch(tab)
        browser.page.visibilityState = "hidden"
        await pass(3 * HOUR)
        expect(refreshes()).toBe(0)
        browser.page.visibilityState = "visible"
        browser.page.emit("visibilitychange")
        await pass(0)
        expect(refreshes()).toBe(1)
    })

    it("goes on after the browser was closed for days", async () => {
        await finish(tab.signIn(A))
        sleep(29 * DAY)
        tab = await browser.openTab()
        watch(tab)
        await pass(0)
        expect([uidOf(tab.login().token), tab.isTokenExpired(tab.login().token!), tab.login().renewable]).toEqual([A, false, true])
    })

    it("never asks for a login from before, which keeps its own end", async () => {
        const token = tokenFor(A)
        browser.local.setItem(AUTH_KEY, JSON.stringify({ state: { token, user: null }, version: 0 }))
        tab = await browser.openTab()
        watch(tab)
        expect(tab.login()).toMatchObject({ token, renewable: false })
        await pass(HOUR + MINUTE)
        browser.window.emit("focus")
        await pass(MINUTE)
        expect(browser.server.calls).toEqual([])
        expect(await tab.tokenForRequest()).toBe(token)
    })

    it("does not turn an old login into a new one when a cookie happens to be there", async () => {
        browser.server.plantCookie(A)
        tab.login().setToken(tokenFor(A))
        watch(tab)
        await pass(3 * HOUR)
        expect([refreshes(), tab.login().renewable]).toEqual([0, false])
    })

    it("does not renew again and again on a device whose clock is two hours ahead", async () => {
        browser.server.ahead = -2 * HOUR
        await finish(tab.signIn(A))
        tab = await browser.openTab()
        watch(tab)
        await pass(50 * MINUTE)
        expect(refreshes()).toBe(1)
        await pass(10 * MINUTE)
        expect(refreshes()).toBe(2)
    })
})

describe("the server ends the session", () => {
    it("keeps the token it has until that ends, and asks no more", async () => {
        await finish(tab.signIn(A))
        const { token } = tab.login()
        browser.server.revoke(A)
        watch(tab)
        await pass(56 * MINUTE)
        expect(tab.login()).toMatchObject({ token, renewable: false })
        expect(browser.stored()).toMatchObject({ token, renewable: false })
        await pass(DAY)
        // The dead cookie is left alone: another tab may have just signed in.
        expect(browser.server.actions()).toEqual(["exchange", "refresh"])
    })
})

describe("no certain answer", () => {
    it.each<[string, Behaviour]>([
        ["no connection", "offline"],
        ["a failed server", { status: 500 }],
        ["a gateway without a backend", { status: 502 }],
        ["a server under maintenance", { status: 503 }],
        ["a busy session", { status: 409, code: "SESSION_BUSY" }],
        ["a wrong origin", { status: 403, code: "ORIGIN_NOT_ALLOWED" }],
        ["a missing endpoint", { status: 404 }],
        ["a page instead of an answer", "page"],
        ["silence", "lost"],
    ])("is no logout: %s", async (_name, behaviour) => {
        await finish(tab.signIn(A))
        const { token } = tab.login()
        sleep(2 * HOUR)
        browser.server.always.refresh = behaviour
        const start = Date.now()
        expect(await finish(tab.renewSession(token!))).toBe("unavailable")
        // All tries within the time in which a replaced cookie still counts.
        expect([refreshes(), Date.now() - start < MINUTE]).toEqual([3, true])
        expect(tab.login()).toMatchObject({ token, renewable: true })
        expect(browser.server.times("logout")).toBe(0)
    })

    it("tries again later, less and less often, and goes on when the server is back", async () => {
        await finish(tab.signIn(A))
        browser.server.always.refresh = { status: 503 }
        sleep(HOUR)
        watch(tab)
        await pass(HOUR)
        expect(refreshes()).toBeLessThan(60)
        expect(refreshes()).toBeGreaterThan(20)
        browser.server.always = {}
        await pass(6 * MINUTE)
        expect([uidOf(tab.login().token), tab.isTokenExpired(tab.login().token!)]).toEqual([A, false])
    })

    it("asks again right away when an answer was lost, so the replaced cookie still counts", async () => {
        await finish(tab.signIn(A))
        const { token } = tab.login()
        browser.server.next.refresh = ["lost"]
        expect(await finish(tab.renewSession(token!))).toBe("renewed")
        expect([refreshes(), browser.server.owner(), tab.login().renewable]).toEqual([2, A, true])
        sleep(HOUR)
        expect(await finish(tab.renewSession(tab.login().token!))).toBe("renewed")
    })
})

describe("whose session it is", () => {
    it("never signs in the owner of another cookie: the login ends and the page starts over", async () => {
        await finish(tab.signIn(A))
        const { token } = tab.login()
        browser.server.plantCookie(B)
        expect(await finish(tab.renewSession(token!))).toBe("changed")
        await pass(0)
        expect([tab.login().token, tab.login().user, browser.stored().token]).toEqual([null, null, null])
        expect([browser.location.reload.mock.calls.length, browser.page.documentElement.style.visibility]).toEqual([1, "hidden"])
        expect([browser.server.owner(), browser.server.cookie]).toEqual([null, null])
    })

    it("goes on only with a token of the same account", async () => {
        await finish(tab.signIn(A))
        const { token, user } = tab.login()
        expect(tab.login().continueLogin(tokenFor(B), true)).toBe(false)
        expect([tab.login().token, tab.login().user, browser.stored().token]).toEqual([token, user, token])
        tab.login().logout()
        expect(tab.login().continueLogin(tokenFor(A), true)).toBe(false)
        expect([tab.login().token, browser.stored().token]).toEqual([null, null])
    })

    it("drops the answer when the member signed out meanwhile, and ends the session it renewed", async () => {
        await finish(tab.signIn(A))
        browser.server.next.refresh = [{ after: 2_000 }]
        const renewal = tab.renewSession(tab.login().token!)
        await pass(500)
        tab.login().logout()
        expect(await finish(renewal)).toBe("changed")
        await pass(0)
        expect([tab.login().token, browser.stored().token]).toEqual([null, null])
        expect(browser.server.actions()).toEqual(["exchange", "refresh", "logout"])
        expect([browser.server.cookie, tab.isLogoutPending()]).toEqual([null, false])
    })

    it("drops the answer when somebody else signed in meanwhile", async () => {
        await finish(tab.signIn(A))
        browser.server.next.refresh = [{ after: 2_000 }]
        const renewal = tab.renewSession(tab.login().token!)
        await pass(500)
        const other = tokenFor(B)
        tab.login().setToken(other)
        expect(await finish(renewal)).toBe("changed")
        await pass(0)
        expect(tab.login()).toMatchObject({ token: other, renewable: false, user: { id: B } })
        expect(browser.server.owner()).toBeNull()
    })

    it("switches with a new code: the renewal of the first account cannot come back", async () => {
        await finish(tab.signIn(A))
        browser.server.next.refresh = [{ after: 2_000 }]
        const renewal = tab.renewSession(tab.login().token!)
        await pass(500)
        const switched = tab.signIn(B)
        expect(await finish(switched)).toBe("signedIn")
        expect(await renewal).toBe("renewed")
        expect([uidOf(tab.login().token), uidOf(browser.stored().token!), browser.server.owner()]).toEqual([B, B, B])
    })
})

describe("signing out", () => {
    it("clears the login at once and ends the session on the server", async () => {
        await finish(tab.signIn(A))
        tab.login().logout()
        expect([tab.login().token, tab.login().renewable, browser.stored().token]).toEqual([null, false, null])
        await pass(0)
        const { init } = browser.server.calls.at(-1)!
        expect([browser.server.actions().at(-1), init.headers, init.keepalive, "body" in init]).toEqual(["logout", {}, true, false])
        expect([browser.server.cookie, browser.server.owner(), tab.isLogoutPending()]).toEqual([null, null, false])
    })

    it("is made up for after a logout without a connection, also by the next page", async () => {
        await finish(tab.signIn(A))
        browser.server.always.logout = "offline"
        tab.login().logout()
        await pass(0)
        expect([browser.server.owner(), tab.isLogoutPending()]).toEqual([A, true])
        tab = await browser.openTab()
        watch(tab)
        await pass(0)
        expect(tab.isLogoutPending()).toBe(true)
        browser.server.always = {}
        browser.window.emit("online")
        await pass(0)
        expect([browser.server.cookie, tab.isLogoutPending(), tab.login().token]).toEqual([null, false, null])
    })

    it("is sent again while the page just stays open, less and less often", async () => {
        await finish(tab.signIn(A))
        watch(tab)
        browser.server.next.logout = [{ status: 503 }]
        tab.login().logout()
        await pass(0)
        expect([browser.server.owner(), tab.isLogoutPending()]).toEqual([A, true])
        await pass(MINUTE)
        expect([browser.server.owner(), tab.isLogoutPending(), browser.server.times("logout")]).toEqual([null, false, 2])
        await pass(HOUR)
        expect(browser.server.times("logout")).toBe(2)

        await finish(tab.signIn(A))
        browser.server.calls = []
        browser.server.always.logout = { status: 404 }
        tab.login().logout()
        await pass(HOUR)
        expect(browser.server.times("logout")).toBeGreaterThan(10)
        expect(browser.server.times("logout")).toBeLessThan(20)
        browser.server.always = {}
        await pass(6 * MINUTE)
        expect([browser.server.owner(), tab.isLogoutPending()]).toEqual([null, false])
    })

    it("still owed, comes before a new sign-in and never after it", async () => {
        await finish(tab.signIn(A))
        browser.server.next.logout = ["offline", "offline"]
        tab.login().logout()
        await pass(0)
        await finish(tab.signIn(B))
        watch(tab)
        await pass(HOUR)
        expect(browser.server.actions().slice(0, 4)).toEqual(["exchange", "logout", "logout", "exchange"])
        expect(browser.server.times("logout")).toBe(2)
        expect([uidOf(tab.login().token), browser.server.owner()]).toEqual([B, B])
    })

    it("ends the last session when a login without one takes its place", async () => {
        await finish(tab.signIn(A))
        tab.login().setToken(tokenFor(B))
        await pass(0)
        expect([browser.server.owner(), tab.login().renewable]).toEqual([null, false])
    })
})

describe("several calls and several tabs", () => {
    it("send one request for one token", async () => {
        await finish(tab.signIn(A))
        const { token } = tab.login()
        const all = Promise.all([tab.renewSession(token!), tab.renewSession(token!), tab.tokenForRequest(), tab.renewAfterRefusal(token!)])
        const [first, second, , third] = await finish(all)
        expect([first, second, third, refreshes()]).toEqual(["renewed", "renewed", "renewed", 1])
    })

    it("wait for each other: the second tab takes over what the first one got", async () => {
        await finish(tab.signIn(A))
        const { token } = tab.login()
        const second = await browser.openTab()
        const results = await finish(Promise.all([tab.renewSession(token!), second.renewSession(token!)]))
        expect([results, refreshes()]).toEqual([["renewed", "renewed"], 1])
        expect(second.login().token).toBe(tab.login().token)
        expect(second.login().token).not.toBe(token)
    })

    it("end the same way without Web Locks", async () => {
        vi.unstubAllGlobals()
        browser = openBrowser({ webLocks: false })
        tab = await browser.openTab()
        await finish(tab.signIn(A))
        const { token } = tab.login()
        const second = await browser.openTab()
        const results = await finish(Promise.all([tab.renewSession(token!), second.renewSession(token!)]))
        expect(results).toEqual(["renewed", "renewed"])
        sleep(HOUR)
        expect(await finish(second.renewSession(second.login().token!))).toBe("renewed")
        expect([browser.server.owner(), uidOf(browser.stored().token!)]).toEqual([A, A])
    })

    it("do not put an old token back: a tab that heard nothing yet writes only what it changed", async () => {
        await finish(tab.signIn(A))
        const second = await browser.openTab()
        await finish(tab.renewSession(tab.login().token!))
        const { token } = tab.login()
        second.login().setIsLoading(false)
        expect(browser.stored()).toMatchObject({ token, renewable: true })
        tab.login().logout()
        second.login().setIsLoading(true)
        expect(browser.stored().token).toBeNull()
    })

    it("do not sign in again after another tab signed out", async () => {
        await finish(tab.signIn(A))
        const second = await browser.openTab()
        const { token } = second.login()
        tab.login().logout()
        expect(await finish(second.renewSession(token!))).toBe("changed")
        await expect(finish(second.tokenForRequest())).resolves.toBeNull()
        expect([browser.stored().token, refreshes()]).toEqual([null, 0])
    })

    it("give up waiting for a tab the system has frozen, without ending the login", async () => {
        await finish(tab.signIn(A))
        const { token } = tab.login()
        void tab.withSessionLock(() => new Promise(() => {}), async () => {})
        await pass(0)
        expect(await finish(tab.renewSession(token!))).toBe("unavailable")
        expect(tab.login()).toMatchObject({ token, renewable: true })
    })
})

describe("the token for a request", () => {
    it("is the one it has while that is good for longer than a request takes", async () => {
        await finish(tab.signIn(A))
        const { token } = tab.login()
        sleep(58 * MINUTE)
        expect(await finish(tab.tokenForRequest())).toBe(token)
        sleep(1.5 * MINUTE)
        expect(await finish(tab.tokenForRequest())).not.toBe(token)
        expect(refreshes()).toBe(1)
    })

    it("is still the old one while that is valid and the server cannot renew it", async () => {
        await finish(tab.signIn(A))
        browser.server.always.refresh = { status: 503 }
        sleep(59.5 * MINUTE)
        expect(await finish(tab.tokenForRequest())).toBe(tab.login().token)
        sleep(HOUR)
        await expect(finish(tab.tokenForRequest())).rejects.toBeInstanceOf(tab.SessionUnavailableError)
    })

    it("is never another account's", async () => {
        await finish(tab.signIn(A))
        sleep(HOUR)
        browser.server.next.refresh = [{ after: 2_000 }]
        const token = tab.tokenForRequest()
        token.catch(() => {})
        await pass(500)
        tab.login().setToken(tokenFor(B))
        await expect(finish(token)).rejects.toBeInstanceOf(tab.SessionUnavailableError)
    })
})
