import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PERSONAS, type Persona } from "@/lib/persona/persona"
import { AUTH_KEY, B, finish, HOUR, MINUTE, sleep, tokenFor, uidOf } from "../auth/sessionHarness"
import { ENTER, openPersonaBrowser, OWNER, roleToken, UID, type LoadedPage, type PersonaBrowser } from "./personaBrowser"

/* How the owner's page becomes the page of a role, how the role's token is replaced, and what refuses both. */

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

let browser: PersonaBrowser
let page: LoadedPage

beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-29T00:00:00Z"))
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://backend.example.invalid")
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    browser = openPersonaBrowser()
    browser.signInOwner()
    page = await browser.load("/admin/sandbox")
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

const FIRST = ["TRAINER", "MEMBER_1", "MEMBER_2"] as const
const enter = async (persona: Persona, available?: readonly Persona[]) => {
    await finish(page.enterPersona(persona, available))
    page = await browser.follow()
}
const reasonOf = (attempt: Promise<unknown>) => finish(attempt.then(() => "opened", (cause: { reason?: string }) => cause.reason ?? String(cause)))

describe("opening a role", () => {
    it.each(PERSONAS.map((persona) => [persona, persona === "TRAINER" ? "/trainer" : "/"] as const))("asks as the owner for %s and loads %s as that account", async (persona, home) => {
        const saved = browser.shared()
        const { token: owner } = page.login()
        await finish(page.enterPersona(persona))
        expect(browser.went).toEqual([home])
        expect(browser.server.controls).toEqual([{ call: ENTER, as: "OWNER", token: owner, header: null, cookies: false, body: { persona } }])
        // Until the next page has loaded, this one is still the owner's.
        expect(page.isPersonaPage()).toBe(false)

        page = await browser.follow()
        expect(page.getPersonaPage()).toMatchObject({ mode: "active", entry: { persona, userId: UID[persona], owner: `uid:${OWNER}` } })
        expect(uidOf(page.login().token)).toBe(UID[persona])
        expect(page.login().user).toEqual({ id: UID[persona], email: UID[persona], role: "", profileImage: null })
        expect(browser.shared()).toBe(saved)
    })

    it.each(["MEMBER_0", "MEMBER_11", "MEMBER_01", "MEMBER", "member_3", "OWNER", "ADMIN", "", "toString"])("asks for no role called %j", async (name) => {
        expect(await reasonOf(page.enterPersona(name as Persona))).toBe("notReady")
        expect([browser.server.controls, browser.went, browser.record()]).toEqual([[], [], null])
    })

    it("opens only what the server has, from the owner's page and from a role", async () => {
        expect(await reasonOf(page.enterPersona("MEMBER_3", FIRST))).toBe("notReady")
        await enter("MEMBER_2", FIRST)
        // The page of a role goes by its own record, whatever it is told.
        expect(await reasonOf(page.enterPersona("MEMBER_3", PERSONAS))).toBe("notReady")
        expect(page.getPersonaPage()).toMatchObject({ mode: "active", entry: { persona: "MEMBER_2", offered: FIRST } })
        await enter("TRAINER")
        expect(page.getPersonaPage()).toMatchObject({ entry: { persona: "TRAINER", offered: FIRST } })
        expect(browser.server.entered().map(({ body }) => body)).toEqual([{ persona: "MEMBER_2" }, { persona: "TRAINER" }])
    })

    it("goes on with a role that was opened before there were more than three, which offers those three", async () => {
        await enter("MEMBER_1")
        const { offered, ...older } = browser.record()!
        expect(offered).toEqual(PERSONAS)
        browser.tab().setItem("fitcore_persona", JSON.stringify(older))
        page = await browser.load("/")
        expect(page.offeredWith(page.activePersona()!)).toEqual(FIRST)
    })

    it.each<[string, unknown]>([
        ["part of the roles", ["TRAINER", "MEMBER_1"]],
        ["a role nobody knows", [...PERSONAS, "MEMBER_11"]],
        ["roles without its own", FIRST],
        ["text", "MEMBER_3"],
        ["nothing", null],
    ])("ends a role whose record offers %s", async (_name, offered) => {
        await enter("MEMBER_3")
        browser.tab().setItem("fitcore_persona", JSON.stringify({ ...browser.record(), offered }))
        page = await browser.load("/")
        expect(page.getPersonaPage()).toEqual({ mode: "ended", reason: "broken" })
    })

    it("keeps the owner's page while the server gives no usable login", async () => {
        const token = page.login().token!
        const cases: [string, () => void][] = [
            ["notReady", () => browser.server.on(ENTER, { status: 409, data: { code: "SANDBOX_NOT_READY" } })],
            ["refused", () => browser.server.on(ENTER, { status: 403 })],
            ["busy", () => browser.server.on(ENTER, { status: 409, data: { code: "SANDBOX_BUSY" } })],
            ["unavailable", () => browser.server.on(ENTER, { status: 503 })],
            ["unavailable", () => browser.server.on(ENTER, () => Promise.reject(new TypeError("network")))],
        ]
        for (const [reason, prepare] of cases) {
            prepare()
            expect(await reasonOf(page.enterPersona("MEMBER_1"))).toBe(reason)
        }
        expect([browser.went, browser.record(), page.login().token]).toEqual([[], null, token])
    })

    it.each<[string, (answer: { accessToken: string; persona: string; userId: string; expiresAt: string }) => unknown]>([
        ["is for another role", (answer) => ({ ...answer, persona: "MEMBER_2" })],
        ["names another account", (answer) => ({ ...answer, userId: UID.MEMBER_2 })],
        ["has the token of another role", (answer) => ({ ...answer, accessToken: roleToken("MEMBER_2", { uid: UID.MEMBER_1 }) })],
        ["has a token without a role", (answer) => ({ ...answer, accessToken: roleToken("MEMBER_1", { sandbox: null }) })],
        ["has an ordinary token", (answer) => ({ ...answer, accessToken: tokenFor(UID.MEMBER_1) })],
        ["is the owner's own account", (answer) => ({ ...answer, userId: OWNER, accessToken: roleToken("MEMBER_1", { uid: OWNER }) })],
        ["has already ended", (answer) => ({ ...answer, expiresAt: "2026-12-28T00:00:00Z" })],
        ["has a token that has ended", (answer) => ({ ...answer, accessToken: roleToken("MEMBER_1", { lifetime: -MINUTE }) })],
        ["has no end", (answer) => ({ ...answer, expiresAt: undefined })],
        ["has an unreadable end", (answer) => ({ ...answer, expiresAt: "in 15 minutes" })],
        ["has no token", (answer) => ({ ...answer, accessToken: "" })],
        ["is empty", () => null],
        ["is text", () => "<html></html>"],
    ])("opens nothing when the answer %s", async (_name, tamper) => {
        browser.server.onEnter = tamper
        expect(await reasonOf(page.enterPersona("MEMBER_1"))).toBe("mismatch")
        expect([browser.went, browser.record(), uidOf(page.login().token)]).toEqual([[], null, OWNER])
    })

    it("opens nothing when the owner signed out, changed, or reset the data while the answer was on its way", async () => {
        const during = async (change: () => void) => {
            browser.server.onEnter = (answer) => {
                change()
                return answer
            }
            return reasonOf(page.enterPersona("TRAINER"))
        }
        expect(await during(() => browser.local.setItem("fitcore_persona_reset", "new"))).toBe("busy")
        expect(await during(() => browser.signInOwner({ uid: B }))).toBe("signedOut")
        browser.signInOwner()
        expect(await during(() => browser.local.removeItem(AUTH_KEY))).toBe("signedOut")
        expect([browser.went, browser.record()]).toEqual([[], null])
    })

    it("opens nothing when the browser keeps nothing for the tab", async () => {
        browser.tab().setItem = () => {
            throw new DOMException("denied", "SecurityError")
        }
        expect(await reasonOf(page.enterPersona("TRAINER"))).toBe("blocked")
        expect(browser.went).toEqual([])
    })

    it("asks the server nothing without a login", async () => {
        browser.local.removeItem(AUTH_KEY)
        page = await browser.load("/admin/sandbox")
        expect(await reasonOf(page.enterPersona("TRAINER"))).toBe("signedOut")
        expect(browser.server.controls).toEqual([])
    })
})

describe("the owner's login behind a role", () => {
    it("is renewed first when it would cut the role's time short", async () => {
        const short = browser.signInOwner({ lifetime: 10 * MINUTE })
        page = await browser.load("/admin/sandbox")
        await enter("TRAINER")
        expect(browser.server.session.actions()).toEqual(["refresh"])
        const [sent] = browser.server.entered()
        expect([sent.as, sent.token === short]).toEqual(["OWNER", false])
        // Kept for the owner's other tabs, as a renewal of theirs would be.
        expect(JSON.parse(browser.local.getItem(AUTH_KEY)!).state).toEqual({ token: sent.token, user: null, renewable: true })
    })

    it("is renewed once when the server turns it down", async () => {
        browser.server.refusedOwner.add(page.login().token!)
        await enter("MEMBER_1")
        expect(browser.server.session.actions()).toEqual(["refresh"])
        expect(browser.server.entered()).toHaveLength(2)
        expect(page.getPersonaPage().mode).toBe("active")
    })

    it("opens nothing when it cannot be renewed, or when the cookie is somebody else's", async () => {
        browser.signInOwner({ lifetime: 10 * MINUTE })
        page = await browser.load("/admin/sandbox")
        browser.server.session.plantCookie(B)
        expect(await reasonOf(page.enterPersona("TRAINER"))).toBe("signedOut")
        expect([browser.server.entered(), browser.went, browser.record()]).toEqual([[], [], null])
        // Whoever that is, nobody signs in or out from here.
        expect([uidOf(JSON.parse(browser.local.getItem(AUTH_KEY)!).state.token), browser.server.session.owner()]).toEqual([OWNER, B])
    })
})

describe("the token of a role", () => {
    const requests = () => browser.server.sent
    const inTime = () => sleep(14 * MINUTE + 30_000)

    it("is replaced before it ends, once for everything that waits, by asking as the owner again", async () => {
        await enter("MEMBER_1")
        const { token: first, loginId } = page.login()
        const saved = browser.shared()
        inTime()
        await finish(Promise.all([page.api.get("/api/workouts"), page.api.get("/api/routines/finals"), page.api.post("/api/diet-logs", [{}])]))
        expect(browser.server.entered().map(({ as, body }) => [as, body])).toEqual([
            ["OWNER", { persona: "MEMBER_1" }],
            ["OWNER", { persona: "MEMBER_1" }],
        ])
        expect(new Set(requests().map(({ as, token }) => [as, token === first].join()))).toEqual(new Set(["MEMBER_1,false"]))
        // The same login goes on: nothing on screen loads again, and the owner's saved login is what it was.
        expect([page.login().loginId, page.login().token === first, browser.shared()]).toEqual([loginId, false, saved])
        expect(browser.server.session.calls).toEqual([])
        // A reload goes on with the new one.
        const { token } = page.login()
        page = await browser.load("/my")
        expect(page.login().token).toBe(token)
    })

    it("keeps the role for as long as the owner stays signed in", async () => {
        await enter("TRAINER")
        for (let hour = 0; hour < 3; hour++) {
            sleep(HOUR)
            expect(await finish(page.api.get("/api/workouts"))).toBe("TRAINER data")
        }
        expect(browser.server.session.times("logout")).toBe(0)
        expect([page.getPersonaPage().mode, browser.went]).toEqual(["active", []])
    })

    it("goes on with a role whose new token could not be had, and sends nothing with the old one", async () => {
        await enter("MEMBER_1")
        browser.server.on(ENTER, { status: 503 })
        sleep(20 * MINUTE)
        await expect(finish(page.api.post("/api/diet-logs", [{}]))).rejects.toMatchObject({ code: "ERR_NETWORK" })
        expect([requests(), page.getPersonaPage().mode, browser.went]).toEqual([[], "active", []])
    })

    it.each<[string, string, () => void]>([
        ["identity", "belongs to another test account", () => (browser.server.uids.MEMBER_1 = UID.MEMBER_2)],
        ["identity", "is another role's", () => (browser.server.onEnter = (answer) => ({ ...answer, persona: "TRAINER" }))],
        ["reset", "has no account behind it any more", () => browser.server.on(ENTER, { status: 409, data: { code: "SANDBOX_NOT_READY" } })],
        ["refused", "is refused to this owner", () => browser.server.on(ENTER, { status: 403 })],
        ["owner", "is refused because the owner's session ended", () => (browser.server.on(ENTER, { status: 401 }), browser.server.session.revoke(OWNER))],
    ])("ends the role (%s) when the new one %s", async (reason, _name, prepare) => {
        await enter("MEMBER_1")
        page.accountStorage().setItem("draft", "of the role")
        prepare()
        inTime()
        await expect(finish(page.api.get("/api/workouts"))).rejects.toMatchObject({ code: "ERR_NETWORK" })
        expect([page.getPersonaPage(), browser.went, browser.record()]).toEqual([{ mode: "ended", reason }, ["/admin/sandbox"], { ended: reason }])
        expect([requests(), browser.roleData()]).toEqual([[], []])
    })
})
