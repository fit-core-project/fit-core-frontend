import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { deferred } from "../admin-sandbox-server"
import { AUTH_KEY, B, finish, HOUR, pass, sleep, uidOf } from "../auth/sessionHarness"
import { openPersonaBrowser, OWNER, RESET, UID, type LoadedPage, type PersonaBrowser, type Reply } from "./personaBrowser"

/* What the owner, the roles and the tabs of one browser may know of each other: nothing. */

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

let browser: PersonaBrowser
let page: LoadedPage

/** What the owner has on this device, in the app's own keys. */
const OWNERS: Record<string, string> = {
    fitcore_active_workout: JSON.stringify({ title: "OWNER WORKOUT" }),
    fitcore_program_id: "OWNER PROGRAM",
    fitcore_split_label: "OWNER SPLIT",
    "fitcore-settings": JSON.stringify({ state: { weightUnit: "lb" }, version: 0 }),
}

beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-29T00:00:00Z"))
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://backend.example.invalid")
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    browser = openPersonaBrowser()
    browser.signInOwner()
    page = await browser.load("/admin/sandbox")
    for (const [key, value] of Object.entries(OWNERS)) browser.local.setItem(key, value)
    browser.tab().setItem("OWNER TAB", "of the owner")
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

const enter = async (persona: "TRAINER" | "MEMBER_1" | "MEMBER_2") => {
    await finish(page.enterPersona(persona))
    page = await browser.follow()
}
const ownerIsIn = () => expect([page.getPersonaPage().mode, uidOf(page.login().token)]).toEqual(["owner", OWNER])

describe("what the app keeps on the device", () => {
    it("is separate for the owner and each role, in both directions", async () => {
        const saved = browser.shared()
        await enter("MEMBER_1")
        for (const key of Object.keys(OWNERS)) expect([key, page.accountStorage().getItem(key)]).toEqual([key, null])
        expect(page.tabStorage().getItem("OWNER TAB")).toBeNull()
        page.accountStorage().setItem("fitcore_active_workout", "of member 1")
        page.tabStorage().setItem("chat", "of member 1")
        expect(page.accountStorage().getItem("fitcore_active_workout")).toBe("of member 1")

        await enter("MEMBER_2")
        expect(page.accountStorage().getItem("fitcore_active_workout")).toBeNull()
        expect(browser.roleData().filter((key) => key.includes(UID.MEMBER_1))).toEqual([])
        expect(JSON.stringify([...browser.tab().data.values()])).not.toContain("of member 1")

        page.leavePersona()
        page = await browser.follow()
        ownerIsIn()
        expect([browser.shared(), browser.roleData(), browser.record()]).toEqual([saved, [], null])
        expect(page.accountStorage().getItem("fitcore_program_id")).toBe("OWNER PROGRAM")
        expect(browser.tab().getItem("OWNER TAB")).toBe("of the owner")
    })

    /** The app's own helpers for everything it keeps, imported by the page in front. */
    const helpers = async () => ({
        ...(await import("@/utils/activeWorkout")),
        ...(await import("@/utils/programContext")),
        ...(await import("@/utils/supplementChatStorage")),
        ...(await import("@/lib/api/profile/onboardingFlag")),
        ...(await import("@/store/signupState")),
        ...(await import("@/store/settingsStore")),
    })
    const routine = (title: string) => ({ routineDraftId: title, summaryTitle: title, routineBlocks: [] }) as never
    const chat = (content: string) => [{ role: "user", content }] as never

    it("holds for the app's own helpers: workout, failed save, program, chat, onboarding, settings", async () => {
        const app = await helpers()
        app.writeActiveRoutine(routine("OWNER ROUTINE"), { finalId: "owner-final" })
        app.writeFailedSave({ payload: { title: "OWNER SAVE" }, savedAt: Date.now() } as never)
        app.setProgramContext({ programId: "OWNER PROGRAM", programDayId: "1" } as never)
        app.saveSupplementChat(chat("OWNER CHAT"))
        app.markOnboardingDone(OWNER)
        app.rememberJoinedHere()
        const saved = browser.shared()
        const ownersTab = [...browser.tab().data.entries()].sort()
        expect(saved).toContain("OWNER ROUTINE")

        await enter("MEMBER_1")
        const role = await helpers()
        expect([role.readActiveRoutine(), role.readFailedSave(), role.readProgramContext(), role.loadSupplementChat(), role.hasJoinedHere()]).toEqual([null, null, null, null, false])
        role.writeActiveRoutine(routine("ROLE ROUTINE"), { finalId: "role-final" })
        role.saveSupplementChat(chat("ROLE CHAT"))
        role.markOnboardingDone(UID.MEMBER_1)
        role.rememberJoinedHere()
        role.useSettingsStore.setState({ ...role.useSettingsStore.getState() })
        expect(role.readActiveRoutine()).toMatchObject({ summaryTitle: "ROLE ROUTINE" })
        // Removing works on the role's things as well, and on nothing else.
        role.clearWorkoutStorage()
        role.clearFailedSave()
        role.clearSupplementChat()
        role.clearOnboardingFlags()
        role.forgetJoinedHere()
        expect([role.readActiveRoutine(), browser.shared()]).toEqual([null, saved])

        page.leavePersona()
        page = await browser.follow()
        expect([browser.shared(), [...browser.tab().data.entries()].sort()]).toEqual([saved, ownersTab])
        expect((await helpers()).readActiveRoutine()).toMatchObject({ summaryTitle: "OWNER ROUTINE" })
    })

    it("takes nothing any more once the role is over", async () => {
        await enter("MEMBER_1")
        const storage = page.accountStorage()
        storage.setItem("draft", "1")
        page.leavePersona()
        storage.setItem("draft", "late")
        page.accountStorage().setItem("draft", "later")
        page.tabStorage().setItem("draft", "later")
        expect([storage.getItem("draft"), storage.length, browser.roleData()]).toEqual([null, 0, []])
        expect(browser.local.getItem("draft")).toBeNull()
    })
})

describe("a page load", () => {
    it("goes on with the role on every path, and a new tab is the owner's", async () => {
        await enter("TRAINER")
        const { id } = page.activePersona()!
        for (const path of ["/trainer/help", "/my?tab=1", "/"]) {
            page = await browser.load(path)
            expect([path, page.activePersona()?.id, uidOf(page.login().token)]).toEqual([path, id, UID.TRAINER])
        }
        const roleTab = browser.tab()
        browser.showTab()
        page = await browser.load("/trainer")
        ownerIsIn()
        expect(browser.record()).toBeNull()
        // And the first tab still has its role.
        browser.showTab(roleTab)
        page = await browser.load("/trainer")
        expect(page.activePersona()?.id).toBe(id)
    })

    it("lets two tabs have two roles at the same time", async () => {
        await enter("MEMBER_1")
        page.accountStorage().setItem("draft", "1")
        const first = browser.tab()
        browser.showTab()
        page = await browser.load("/admin/sandbox")
        await enter("MEMBER_2")
        expect([uidOf(page.login().token), page.accountStorage().getItem("draft")]).toEqual([UID.MEMBER_2, null])
        await finish(page.api.post("/api/workouts", {}))
        page.leavePersona()
        browser.showTab(first)
        page = await browser.load("/")
        await finish(page.api.post("/api/workouts", {}))
        expect([page.accountStorage().getItem("draft"), browser.server.sent.map(({ as }) => as)]).toEqual(["1", ["MEMBER_2", "MEMBER_1"]])
    })

    it.each(["/", "/my", "/trainer", "/trainer/help", "/admin/accounts", "/admin/sandboxx"])(
        "after the end of a role never shows the owner on %s, however often it is loaded",
        async (path) => {
            await enter("MEMBER_1")
            page.endPersona("reset")
            for (let round = 0; round < 2; round++) {
                page = await browser.load(path)
                expect([page.getPersonaPage(), page.login().token]).toEqual([{ mode: "ended", reason: "reset" }, null])
                await expect(finish(page.api.post("/api/workouts", {}))).rejects.toMatchObject({ code: "ERR_NETWORK" })
                await expect(finish(page.tokenForRequest())).rejects.toBeDefined()
            }
            expect(browser.server.sent).toEqual([])
            // The way back, once, with the reason.
            page.returnToOwner()
            page = await browser.follow()
            ownerIsIn()
        },
    )

    it("of the owner's start page takes over and says why, once", async () => {
        await enter("MEMBER_1")
        page.endPersona("identity")
        page = await browser.follow()
        expect(page.getPersonaPage()).toEqual({ mode: "owner", ended: "identity" })
        page = await browser.load("/admin/sandbox")
        expect(page.getPersonaPage()).toEqual({ mode: "owner", ended: null })
    })

    it.each([
        ["cut off", '{"persona":"MEMBER_1"'],
        ["with another account in it", null],
        ["empty", "{}"],
    ])("with a record that is %s never becomes the owner's", async (_name, text) => {
        await enter("MEMBER_1")
        const entry = browser.record()!
        browser.tab().setItem("fitcore_persona", text ?? JSON.stringify({ ...entry, userId: UID.MEMBER_2 }))
        page = await browser.load("/my")
        expect([page.getPersonaPage(), page.login().token]).toEqual([{ mode: "ended", reason: "broken" }, null])
    })

    it("does not bring a role back after the owner's login changed in the meantime", async () => {
        await enter("MEMBER_1")
        browser.signInOwner({ uid: B })
        page = await browser.load("/")
        expect(page.getPersonaPage()).toEqual({ mode: "ended", reason: "owner" })
    })
})

describe("signing out", () => {
    it("on the page of a role only closes the role: session, cookies and saved login stay the owner's", async () => {
        const saved = browser.shared()
        for (const [signOut, reason] of [
            [() => page.login().logout(), "left"],
            [() => page.login().logout({ withdrawn: true }), "left"],
            [() => page.login().logout({ expired: true }), "refused"],
            [() => page.login().clearToken(), "refused"],
        ] as const) {
            await enter("MEMBER_1")
            const cookie = browser.document.cookie
            page.requestLogout()
            signOut()
            await pass(1_000)
            expect([page.getPersonaPage(), browser.document.cookie]).toEqual([{ mode: "ended", reason }, cookie])
            page = await browser.follow()
            ownerIsIn()
        }
        expect([browser.shared(), browser.server.session.calls, browser.server.session.owner()]).toEqual([saved, [], OWNER])
    })

    it("nobody signs in on the page of a role", async () => {
        await enter("MEMBER_1")
        const saved = browser.shared()
        expect(() => page.login().setToken(browser.local.getItem(AUTH_KEY)!)).toThrow()
        expect(await finish(page.signInWithCode(browser.server.session.code(B), () => true))).toBe("failed")
        expect([page.login().continueLogin("x", true), browser.shared(), browser.server.session.calls]).toEqual([false, saved, []])
    })

    it.each<[string, () => void, string | null]>([
        ["signs out", () => browser.local.setItem(AUTH_KEY, JSON.stringify({ state: { token: null } })), AUTH_KEY],
        ["signs in as somebody else", () => void browser.signInOwner({ uid: B }), AUTH_KEY],
        ["has a logout under way", () => browser.local.setItem("fitcore_session_logout", "1"), "fitcore_session_logout"],
        ["clears the storage", () => browser.local.data.clear(), null],
    ])("in another tab, which %s, ends the role at once", async (_name, change, key) => {
        await enter("MEMBER_1")
        const stop = page.watchPersona()
        page.accountStorage().setItem("draft", "1")
        change()
        browser.tell(key)
        expect([page.getPersonaPage(), browser.went, browser.roleData()]).toEqual([{ mode: "ended", reason: "owner" }, ["/admin/sandbox"], []])
        stop()
    })

    it("in another tab is noticed without any event: no request goes out", async () => {
        await enter("MEMBER_1")
        browser.local.setItem(AUTH_KEY, JSON.stringify({ state: { token: null } }))
        await expect(finish(page.api.post("/api/workouts", { sets: 1 }))).rejects.toMatchObject({ code: "ERR_NETWORK" })
        expect([browser.server.sent, page.getPersonaPage()]).toEqual([[], { mode: "ended", reason: "owner" }])
    })

    it("does not happen when the owner's login is only renewed in another tab", async () => {
        await enter("MEMBER_1")
        const stop = page.watchPersona()
        const { token } = page.login()
        sleep(1_000)
        browser.signInOwner()
        browser.tell(AUTH_KEY)
        browser.emit("focus")
        expect([page.getPersonaPage().mode, page.login().token, browser.went]).toEqual(["active", token, []])
        stop()
    })

    it("is not needed when the owner was away for a day: the role goes on with a new token", async () => {
        await enter("MEMBER_1")
        sleep(24 * HOUR)
        expect(await finish(page.api.get("/api/workouts"))).toBe("MEMBER_1 data")
        expect(browser.server.session.actions()).toEqual(["refresh"])
    })
})

describe("a page that the browser brings back", () => {
    it("goes back to the owner's start page when its role had ended", async () => {
        await enter("MEMBER_1")
        const stop = page.watchPersona()
        page.leavePersona()
        browser.went.length = 0
        browser.emit("pageshow", { persisted: true })
        expect(browser.went).toEqual(["/admin/sandbox"])
        stop()
    })

    it("loads again when the tab went on as somebody else, an owner's page as well as a role's", async () => {
        const owners = page
        const stopOwner = owners.watchPersona()
        await finish(owners.enterPersona("MEMBER_1"))
        browser.went.length = 0
        // The owner's page from before is shown while the tab belongs to the role.
        browser.emit("pageshow", { persisted: true })
        expect(browser.went).toEqual(["reload"])
        stopOwner()

        page = await browser.load("/")
        const stop = page.watchPersona()
        browser.tab().setItem("fitcore_persona", JSON.stringify({ ...browser.record(), id: "another entry" }))
        browser.went.length = 0
        browser.emit("pageshow", { persisted: true })
        expect(browser.went).toEqual(["reload"])
        stop()
    })
})

describe("a save on its way", () => {
    let answer: ReturnType<typeof deferred<Reply>>
    let save: Promise<unknown>
    beforeEach(async () => {
        await enter("MEMBER_1")
        answer = deferred<Reply>()
        browser.server.on("POST /api/workouts", () => answer.promise)
        save = page.api.post("/api/workouts", { sets: 1 })
        await pass(0)
        expect(page.getPersonaPage()).toMatchObject({ mode: "active", writes: 1, leaving: false })
    })

    it("counts from the press on, and holds back switching, leaving and closing the tab", async () => {
        expect(browser.emit("beforeunload").defaultPrevented).toBe(true)
        await expect(finish(page.enterPersona("MEMBER_2"))).rejects.toMatchObject({ reason: "saving" })
        page.leavePersona()
        page.login().logout()
        expect([page.getPersonaPage(), browser.went]).toEqual([expect.objectContaining({ mode: "active", leaving: true }), []])

        answer.resolve({ data: "saved" })
        expect(await finish(save)).toBe("saved")
        expect([page.getPersonaPage(), browser.went]).toEqual([{ mode: "ended", reason: "left" }, ["/admin/sandbox"]])
        expect(browser.emit("beforeunload").defaultPrevented).toBe(false)
    })

    it("frees the role again when it fails, and is never sent a second time", async () => {
        answer.resolve({ status: 500 })
        await expect(finish(save)).rejects.toMatchObject({ response: { status: 500 } })
        expect(page.getPersonaPage()).toMatchObject({ mode: "active", writes: 0 })
        expect(browser.server.calls()).toEqual(["POST /api/workouts"])
        expect(browser.emit("beforeunload").defaultPrevented).toBe(false)
        await finish(page.enterPersona("MEMBER_2"))
        expect(browser.went).toEqual(["/"])
    })

    it("frees the role when it is cancelled, or refused before it left", async () => {
        const controller = new AbortController()
        const canceled = page.api.post("/api/diet-logs", [{}], { signal: controller.signal }).catch((cause: { code?: string }) => cause.code)
        controller.abort()
        await finish(canceled)
        await page.api.post("/api/v1/auth/agreements", {}).catch(() => {})
        expect(page.getPersonaPage()).toMatchObject({ writes: 1 })
    })

    it("holds back a reset from the owner's page in another tab, which changes nothing", async () => {
        const mark = page.readResetMark()
        const reset = vi.fn(async () => "done")
        expect(await finish(page.closePersonasFor(reset))).toBe("busy")
        expect([reset.mock.calls.length, page.readResetMark(), page.getPersonaPage().mode]).toEqual([0, mark, "active"])
        answer.resolve({ data: "saved" })
        await finish(save)
        expect(await finish(page.closePersonasFor(reset))).toBe("done")
    })
})

describe("a reset", () => {
    it("closes the roles of the other tabs before it is sent, also when its answer is lost", async () => {
        await enter("MEMBER_1")
        const stop = page.watchPersona()
        page.accountStorage().setItem("draft", "1")
        const seen: unknown[] = []
        browser.server.on(RESET, () => Promise.reject(new TypeError("network")))
        await expect(
            finish(
                page.closePersonasFor(async () => {
                    browser.tell("fitcore_persona_reset")
                    seen.push(page.getPersonaPage(), browser.roleData())
                    throw new TypeError("network")
                }),
            ),
        ).rejects.toThrow("network")
        expect(seen).toEqual([{ mode: "ended", reason: "reset" }, []])
        stop()
        // Nor does a role from before come back with a page load.
        page = await browser.load("/")
        expect(page.getPersonaPage()).toEqual({ mode: "ended", reason: "reset" })
    })
})
