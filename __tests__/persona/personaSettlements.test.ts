import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Persona } from "@/lib/persona/persona"
import { finish } from "../auth/sessionHarness"
import { afterLesson1, APP_A, LESSON_1, LINK_A, linkA, name, page as pageOf, past } from "../settlement-fixtures"
import { openPersonaBrowser, UID, type LoadedPage, type PersonaBrowser } from "./personaBrowser"

/* PT settlement in the page of a test role: the role's own login or none, never the owner's, and nothing left behind. */

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

const LIST = "GET /api/trainer/links/pt-settlements"
const ONE = `GET /api/trainer/links/${LINK_A}/pt-settlement`
const RECORD = `POST /api/trainer/links/${LINK_A}/pt-settlement/lessons/${LESSON_1}/outcome`

let browser: PersonaBrowser
let page: LoadedPage
let owner: string

beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-12-29T00:00:00Z"))
    for (const flag of ["ENABLED", "PT_ENABLED", "PT_SESSIONS_ENABLED"]) vi.stubEnv(`NEXT_PUBLIC_TRAINER_${flag}`, "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://backend.example.invalid")
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    browser = openPersonaBrowser()
    owner = browser.signInOwner()
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

async function enter(persona: Persona) {
    page = await browser.load("/admin/sandbox")
    await finish(page.enterPersona(persona))
    page = await browser.follow()
    const { on } = browser.server
    on(LIST, { data: pageOf(linkA()) })
    on(ONE, { data: linkA() })
    on(`${ONE}/lessons`, { data: past(null, null) })
    on("GET /api/trainer/members", { data: [name(APP_A, "하늘")] })
    on("GET /api/trainer/members/applications", { data: [name(APP_A, "하늘")] })
    on(RECORD, { data: afterLesson1() })
    // The module of this page load, so that it sees the role.
    const { createSettlementStore } = await import("@/app/trainer/settlements/settlementStore")
    return createSettlementStore(UID[persona], persona === "TRAINER" ? "TRAINER" : "MEMBER")
}
const idle = () => finish(vi.advanceTimersByTimeAsync(10))

describe("PT settlement of a test role", () => {
    it("records as the trainer of the role alone", async () => {
        const store = await enter("TRAINER")
        const kept = [browser.shared(), browser.roleData()]
        const stop = store.start()
        store.open(LINK_A)
        await idle()
        store.ask(LESSON_1, "COMPLETED")
        await finish(store.confirm())
        await idle()
        expect(store.getState().notice).toMatchObject({ tone: "info" })
        expect(store.getState().detail?.settlement?.remaining).toBe(6)
        expect(browser.server.calls().filter((call) => call === RECORD)).toHaveLength(1)
        for (const { as, token, header, cookies } of browser.server.sent) {
            expect([as, token === owner, header, cookies]).toEqual(["TRAINER", false, null, false])
        }
        expect([browser.shared(), browser.roleData()]).toEqual(kept)
        stop()
    })

    it("lets a member read and not record", async () => {
        const store = await enter("MEMBER_1")
        const stop = store.start()
        store.open(LINK_A)
        await idle()
        expect(store.getState().detail?.settlement?.remaining).toBe(7)
        store.ask(LESSON_1, "NO_SHOW")
        await finish(store.confirm())
        expect(browser.server.sent.every(({ call, as }) => call.startsWith("GET ") && as === "MEMBER_1")).toBe(true)
        stop()
    })

    it("does not go on as the owner once the role is over", async () => {
        const store = await enter("TRAINER")
        const stop = store.start()
        await idle()
        const before = browser.server.sent.length
        page.leavePersona()
        store.open(LINK_A)
        await idle()
        expect(store.getState()).toMatchObject({ closed: { reason: "switched" }, detail: null, links: { items: [] } })
        expect(browser.server.sent).toHaveLength(before)
        stop()
    })
})
