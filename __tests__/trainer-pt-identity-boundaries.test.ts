import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import { createPtCalendarStore } from "@/app/pt-calendar/calendarStore"
import type { Appointment } from "@/app/pt-calendar/contract"
import type { TrainerLink } from "@/app/trainer/contract"
import { createHelpSession, type HelpSession, POLL_MS } from "@/app/trainer/help/helpSession"

/*
 * Who a name on screen means, when names repeat, move from one member to another, or the account changes.
 * The stores are the real ones. Only the HTTP client and modules this copy does not contain are stand-ins.
 */
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: {} }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("@/utils/date", () => ({ getKstToday: () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10) }))
vi.mock("@/utils/accountScopedStorage", () => ({
    normalizeAccountId: (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null),
}))
vi.mock("@/utils/activeWorkout", () => ({
    httpStatusOf: (error: { response?: { status?: number } } | null) => error?.response?.status ?? null,
}))
vi.mock("@/utils/routeLine", () => ({ lineForRoutine: () => "" }))
vi.mock("@/utils/displayLabels", () => ({ setTypeLabel: (value: string) => value }))
vi.mock("jwt-decode", () => ({ jwtDecode: (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) }))

const http = AxiosController as unknown as Record<"get" | "post", ReturnType<typeof vi.fn>>

const ME = "me@example.invalid"
const OTHER = "other@example.invalid"
const QUESTION = "하늘 이번 달 운동 며칠 했어?"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const link = (linkId: string, partnerAlias: string, createdAt = "2026-12-01T01:00:00.000Z"): TrainerLink => ({ linkId, partnerAlias, createdAt })
const A = link("link-a", "하늘")
const B = link("link-b", "바다", "2026-12-20T01:00:00.000Z")
/** Both links go on. Only the names moved: "하늘" is another person now. */
const SWAPPED = [link("link-a", "바다"), link("link-b", "하늘", B.createdAt)]
const energy = (deficitKcal: number) => ({
    topic: "ENERGY_DEFICIT",
    from: "2026-12-28",
    to: "2026-12-29",
    source: "합성 근거",
    available: true,
    evidenceDays: 1,
    dates: ["2026-12-28"],
    confirmed: null,
    pending: null,
    deficitKcal,
    reason: null,
})

function deferred() {
    let resolve!: (value: unknown) => void
    const promise = new Promise<unknown>((onResolve) => {
        resolve = onResolve
    })
    return { promise, resolve }
}

let server: { links: () => unknown; insights: Record<string, unknown>; rows: Appointment[] }
let storage: Map<string, string>
let page: EventTarget & { visibilityState: string }
let stops: (() => void)[]

/** Changes the stored login without any event, as a frozen or throttled tab sees it. */
const login = (sub: string) => void storage.set("auth-storage", JSON.stringify({ state: { token: `${encode({ alg: "none" })}.${encode({ sub })}.sig` } }))
const flush = () => vi.advanceTimersByTimeAsync(0)
const tab = async (visibilityState: "visible" | "hidden") => {
    page.visibilityState = visibilityState
    page.dispatchEvent(new Event("visibilitychange"))
    await flush()
}
const insightsAsked = () => http.post.mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith("/insights"))
const typed = (session: HelpSession) => session.getState().turns.map((turn) => turn.question)

beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 29, 1, 0) }) // Tuesday, 10:00 in Korea
    vi.resetAllMocks()
    for (const flag of ["TRAINER", "TRAINER_PT", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    storage = new Map()
    stops = []
    page = Object.assign(new EventTarget(), { visibilityState: "visible" })
    const localStorage = { getItem: (key: string) => storage.get(key) ?? null }
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }))
    vi.stubGlobal("document", page)
    login(ME)
    server = { links: () => [A, B], insights: {}, rows: [] }
    http.get.mockImplementation(async (url: string) => {
        if (url === "/api/trainer/me") return { role: "TRAINER", applicationStatus: "APPROVED" }
        if (url === "/api/trainer/links") return server.links()
        if (url === "/api/trainer/help/guides") return []
        return server.rows
    })
    http.post.mockImplementation(async (url: string) => server.insights[String(url).split("/")[5]])
})
afterEach(() => {
    for (const stop of stops) stop()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

async function open(account = ME): Promise<HelpSession> {
    const session = createHelpSession(account)
    stops.push(session.start())
    await flush()
    expect(session.getState()).toMatchObject({ access: "ready" })
    return session
}

describe("typed words after a name moved to another member", () => {
    it("leave when two members swap names while the screen stays open", async () => {
        const session = await open()
        session.ask(QUESTION)
        expect(typed(session)).toEqual([QUESTION])
        server.links = () => SWAPPED
        await vi.advanceTimersByTimeAsync(POLL_MS)
        // The buttons below the question call the other member "하늘" now, so the question would point at them.
        expect(session.getState().links).toEqual(SWAPPED)
        // Nobody's link ended, but without its words there is no question left to choose a member for.
        expect(session.getState()).toMatchObject({ ended: false, cleared: true, turns: [] })
        expect(http.post).not.toHaveBeenCalled()
    })

    it("leave with the names when the tab is hidden, and do not return next to the new ones", async () => {
        const session = await open()
        session.ask(QUESTION)
        await tab("hidden")
        expect(JSON.stringify(session.getState())).not.toContain("하늘")
        server.links = () => SWAPPED
        await tab("visible")
        expect(session.getState().links).toEqual(SWAPPED)
        expect(typed(session)).toEqual([])
    })

    it("leave with the names when the check fails, also those typed before the names came back", async () => {
        const session = await open()
        session.ask(QUESTION)
        server.links = () => {
            throw new Error("offline")
        }
        await vi.advanceTimersByTimeAsync(POLL_MS)
        expect(session.getState()).toMatchObject({ links: null, accessError: "unavailable" })
        expect(JSON.stringify(session.getState())).not.toContain("하늘")

        // Without a list the names in it cannot be recognized, so the question is not sent at all.
        session.ask(QUESTION)
        expect(session.getState().turns).toMatchObject([{ question: QUESTION, reply: { kind: "offer", error: "unsent" } }])
        server.links = () => SWAPPED
        session.recheck()
        await flush()
        expect(session.getState().links).toEqual(SWAPPED)
        expect(typed(session)).toEqual([null])
        expect(http.post).not.toHaveBeenCalled()
    })

    it("stay while every member keeps their name, in any order and also when someone joins", async () => {
        const session = await open()
        session.ask(QUESTION)
        server.links = () => [link("link-c", "새벽", "2026-12-29T00:30:00.000Z"), B, A]
        await vi.advanceTimersByTimeAsync(POLL_MS)
        expect(session.getState().links).toHaveLength(3)
        expect(typed(session)).toEqual([QUESTION])
    })
})

describe("two members with the same name", () => {
    const TWIN = link("link-b", "하늘", B.createdAt)

    it("keeps the answer with the person when they are renamed and the other one is not", async () => {
        server.links = () => [A, TWIN]
        server.insights = { "link-a": energy(111), "link-b": energy(222) }
        const session = await open()
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        server.links = () => [TWIN, link("link-a", "바다")]
        await vi.advanceTimersByTimeAsync(POLL_MS)
        // The same link under another name: nobody is picked and nobody is asked about until the trainer picks again.
        expect(session.getState()).toMatchObject({ member: null, ended: false, turns: [] })
        expect(insightsAsked()).toEqual(["/api/trainer/help/links/link-a/insights"])
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        expect(session.getState()).toMatchObject({
            member: { linkId: "link-a" },
            ended: false,
            turns: [{ reply: { kind: "insight", insight: { deficitKcal: 111 }, error: null } }],
        })
        expect(new Set(insightsAsked())).toEqual(new Set(["/api/trainer/help/links/link-a/insights"]))
    })

    it("selects nobody when the picked one is revoked while their answer is on its way", async () => {
        const late = deferred()
        server.links = () => [A, TWIN]
        server.insights = { "link-a": late.promise, "link-b": energy(222) }
        const session = await open()
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        server.links = () => [TWIN]
        await vi.advanceTimersByTimeAsync(POLL_MS)
        late.resolve(energy(111))
        await flush()
        // The remaining member has the very same name, and still must not take the place of the first.
        expect(session.getState()).toMatchObject({ member: null, ended: true, turns: [], links: [TWIN] })
        expect(insightsAsked()).toEqual(["/api/trainer/help/links/link-a/insights"])
    })
})

describe("an account change that no event announced", () => {
    it("closes the helper with the first late answer and gives the next account none of it", async () => {
        const late = deferred()
        server.insights = { "link-a": late.promise }
        const session = await open()
        session.ask(QUESTION)
        session.askMember("ENERGY_DEFICIT", "link-a")
        await flush()
        login(OTHER)
        // The other trainer has a member of the same name under the same id.
        const theirs = await open(OTHER)
        late.resolve(energy(111))
        await flush()
        expect(session.getState()).toMatchObject({ access: "failed", accessError: "session", links: null, member: null, turns: [] })
        expect(theirs.getState()).toMatchObject({ access: "ready", member: null, turns: [], ended: false })
        const sent = http.get.mock.calls.length
        await vi.advanceTimersByTimeAsync(POLL_MS)
        // Only the new session goes on checking: who, and their links.
        expect(http.get).toHaveBeenCalledTimes(sent + 2)
    })

    it("tells nobody the result of a calendar write that was answered in a hidden tab after the switch", async () => {
        const row: Appointment = { id: "apt-1", linkId: "link-a", date: "2027-01-05", startTime: "10:00", endTime: "11:00", status: "CONFIRMED", version: 3 }
        server.rows = [row]
        const onLost = vi.fn()
        const store = createPtCalendarStore({ accountId: ME, linkId: "link-a", role: "TRAINER", onLost })
        stops.push(store.stop)
        store.start()
        await flush()
        expect(store.getState().appointments).toEqual([row])
        store.openDraft(row)
        store.ask({ kind: "cancel", target: row })
        const late = deferred()
        http.post.mockReturnValueOnce(late.promise)
        const written = store.confirm()
        expect(store.getState().busy).toBe(true)
        store.hide()
        login(OTHER)
        late.resolve({ ...row, status: "CANCELLED", version: 4 })
        await written
        // Here the screen unmounts the calendar. What follows holds even if the tab is shown before that.
        expect(onLost).toHaveBeenCalledTimes(1)
        expect(onLost.mock.calls[0][0]).not.toMatch(/취소|10:00|1월 5일/)
        const reads = http.get.mock.calls.length
        store.show()
        await flush()
        expect(store.getState()).toMatchObject({ appointments: [], command: null, draft: null, outcome: null, busy: false })
        expect(JSON.stringify(store.getState())).not.toMatch(/apt-1|2027-01-05/)
        // Nothing is asked for in the name of the account that signed in since.
        expect(http.get).toHaveBeenCalledTimes(reads)
        expect(http.post).toHaveBeenCalledTimes(1)
    })
})
