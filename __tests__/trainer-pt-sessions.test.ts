import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import * as publicApi from "@/app/pt-sessions"
import { PtSessionHelpCardView } from "@/app/pt-sessions/PtSessionHelpCard"
import { PtSessionPanelView } from "@/app/pt-sessions/PtSessionPanel"
import { parseHistory, parseSummary, type Appointment, type SessionEvent, type Summary } from "@/app/pt-sessions/ptSessionContract"
import { createPtSessionStore, type PtRole, type PtSessionStore } from "@/app/pt-sessions/ptSessionStore"
import { confirmCopy, eventDetail, parseQuantity, sessionAlerts } from "@/app/pt-sessions/ptSessionText"
import { isDemoMode } from "@/utils/demoMode"

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: vi.fn(() => false) }))
// The sanitized copy has no UI kit, no @/utils and no jwt-decode. These stand-ins render the props the panel passes, nothing more.
vi.mock("jwt-decode", () => ({ jwtDecode: (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) }))
vi.mock("@/utils/activeWorkout",() => ({ httpStatusOf: (error: { response?: { status?: number } } | null) => error?.response?.status }))
vi.mock("@/utils/accountScopedStorage", () => ({ normalizeAccountId: (id?: string) => id?.trim().toLowerCase() || null }))
vi.mock("@/utils/routeLine", () => ({ lineForRoutine: () => null }))
vi.mock("@/utils/displayLabels", () => ({ setTypeLabel: (type: string) => type }))
vi.mock("@/components/ui", async () => {
    const { createElement: h } = await import("react")
    type Props = Record<string, unknown> & { children?: ReactNode }
    const block = ({ title, description, action, children, footer }: Props) =>
        h("section", null, title as string, description as string, action as ReactNode, children, footer as ReactNode)
    const button = ({ children, disabled, loading, "aria-label": label }: Props) =>
        h("button", { disabled: Boolean(disabled || loading), "aria-label": label as string | undefined }, children)
    return {
        Button: button,
        ToggleChip: button,
        Section: block,
        Surface: block,
        Notice: block,
        Tag: block,
        Route: () => null,
        Skeleton: () => null,
        Sheet: (props: Props) => (props.open ? h(block, props) : null),
        TextField: ({ label, hint, error }: Props) => h("label", null, label as string, h("input"), hint as string, error as string),
    }
})

const get = vi.mocked(AxiosController.get)
const post = vi.mocked(AxiosController.post)

const LINK = "link/1"
const BASE = "/api/trainer/pt/links/link%2F1/sessions"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const lesson = (over: Partial<Appointment> = {}): Appointment => ({
    id: "appt-1",
    linkId: LINK,
    date: "2026-12-28",
    startTime: "10:00",
    endTime: "11:00",
    status: "CONFIRMED",
    version: 3,
    ...over,
})
const summary = (over: Partial<Summary> = {}): Summary => ({
    version: 1,
    registered: 10,
    completed: 0,
    deducted: 0,
    remaining: 10,
    futureConfirmed: 1,
    weekConfirmed: 2,
    weekPending: 1,
    nextAppointment: lesson({ id: "appt-9", date: "2026-12-31" }),
    unprocessed: [lesson()],
    unprocessedCount: 1,
    ...over,
})
const event = (over: Partial<SessionEvent> = {}): SessionEvent => ({
    id: "ev-1",
    kind: "COMPLETED",
    appointmentId: "appt-1",
    reversesId: null,
    quantity: 1,
    deducted: 1,
    reason: null,
    createdAt: "2026-12-28T15:30:00+00:00",
    ...over,
})
const http = (status: number) => ({ response: { status, data: { message: "서버 내부 내용" } } })
const deferred = <T,>() => {
    let resolve!: (value: T) => void
    let reject!: (cause: unknown) => void
    const promise = new Promise<T>((ok, fail) => {
        resolve = ok
        reject = fail
    })
    return { promise, resolve, reject }
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
let storage: Map<string, string>
const login = (sub: string) => storage.set("auth-storage", JSON.stringify({ state: { token: `${encode({ alg: "none" })}.${encode({ sub })}.sig` } }))
const page = { visibilityState: "visible" }
let stops: (() => void)[]

/** A mounted store, as the component's effect would mount it. */
async function open(role: PtRole = "TRAINER", first: unknown = summary(), onLost = () => {}): Promise<PtSessionStore> {
    get.mockResolvedValueOnce(first)
    const store = createPtSessionStore(LINK, role)
    stops.push(store.start(onLost))
    await flush()
    return store
}
const panel = (store: PtSessionStore, role: PtRole = "TRAINER") =>
    renderToStaticMarkup(createElement(PtSessionPanelView, { role, state: store.getState(), store }))

beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(isDemoMode).mockReturnValue(false)
    for (const flag of ["TRAINER", "TRAINER_PT", "TRAINER_PT_SESSIONS"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    storage = new Map()
    stops = []
    page.visibilityState = "visible"
    const localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: vi.fn(), removeItem: vi.fn() }
    vi.stubGlobal("localStorage", localStorage)
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }))
    vi.stubGlobal("document", Object.defineProperty(new EventTarget(), "visibilityState", { get: () => page.visibilityState }))
    login("trainer@example.invalid")
})
afterEach(() => {
    stops.forEach((stop) => stop())
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

describe("gates", () => {
    const render = (props: Partial<publicApi.PtSessionProps> = {}) =>
        [publicApi.PtSessionPanel, publicApi.PtSessionHelpCard].map((component) =>
            renderToStaticMarkup(createElement(component, { linkId: LINK, actorKey: "actor", role: "TRAINER", ...props })),
        )

    it("exports exactly the two agreed components", () => {
        expect(Object.keys(publicApi).sort()).toEqual(["PtSessionHelpCard", "PtSessionPanel"])
        for (const html of render()) expect(html).toContain("불러오는 중")
    })

    it.each(["TRAINER", "TRAINER_PT", "TRAINER_PT_SESSIONS"])("is off unless %s is exactly true", async (flag) => {
        for (const value of ["", "false", "1", "TRUE"]) {
            vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, value)
            expect(render()).toEqual(["", ""])
        }
        await open()
        expect(get).not.toHaveBeenCalled()
    })

    it("renders and requests nothing in demo mode, without a link or without an actor", async () => {
        expect(render({ linkId: "" })).toEqual(["", ""])
        expect(render({ actorKey: "" })).toEqual(["", ""])
        vi.mocked(isDemoMode).mockReturnValue(true)
        expect(render()).toEqual(["", ""])
        await open()
        expect(get).not.toHaveBeenCalled()
    })

    it("lets a member read but never write, in the view and in the store", async () => {
        const store = await open("MEMBER")
        store.ask({ kind: "GRANT", quantity: 10 })
        store.ask({ kind: "OUTCOME", appointment: lesson(), outcome: "COMPLETED" })
        await store.confirm()
        expect(store.getState().confirm).toBeNull()
        expect(post).not.toHaveBeenCalled()
        const html = panel(store, "MEMBER")
        expect(html).toContain("12월 28일 (월) 10:00~11:00")
        expect(html).not.toMatch(/완료로 기록|불참으로 기록|횟수 연장|횟수 등록|<input/)
    })

    it("keeps the help card free of any write control", async () => {
        const store = await open("TRAINER")
        const html = renderToStaticMarkup(createElement(PtSessionHelpCardView, { state: store.getState(), reload: () => {} }))
        for (const text of ["10회", "2건", "1건", "12월 31일 (목) 10:00~11:00", "미처리"]) expect(html).toContain(text)
        expect(html).not.toMatch(/기록하기|완료로 기록|불참으로 기록|횟수 연장|정정|<input|<a /)
    })
})

describe("contract", () => {
    it("keeps unregistered apart from zero and copies only the agreed fields", () => {
        const parsed = parseSummary({ ...summary({ registered: null, remaining: null }), memo: "원문 메모" }, LINK)
        expect(parsed.remaining).toBeNull()
        expect(parsed).not.toHaveProperty("memo")
    })

    it.each<[string, unknown]>([
        ["another link's lesson", summary({ unprocessed: [lesson({ linkId: "link-2" })] })],
        ["another link's next lesson", summary({ nextAppointment: lesson({ linkId: "link-2" }) })],
        ["an unconfirmed lesson to settle", summary({ unprocessed: [lesson({ status: "PENDING" })] })],
        ["a cancelled next lesson", summary({ nextAppointment: lesson({ status: "CANCELLED" }) })],
        ["a negative remainder", summary({ remaining: -1 })],
        ["a remainder without a registration", summary({ registered: null })],
        ["fewer lessons counted than listed", summary({ unprocessedCount: 0 })],
        ["a missing count", { ...summary(), completed: undefined }],
        ["a date that does not exist", summary({ nextAppointment: lesson({ date: "2026-02-30" }) })],
        ["an empty time range", summary({ nextAppointment: lesson({ endTime: "10:00" }) })],
        ["an HTML page", "<html></html>"],
    ])("rejects %s instead of showing a guess", (_, data) => {
        expect(() => parseSummary(data, LINK)).toThrow()
    })

    it("needs a time zone on history timestamps, or KST would be off by nine hours", () => {
        expect(parseHistory({ items: [event()], hasNext: false }).items[0].createdAt).toBe("2026-12-28T15:30:00.000Z")
        expect(eventDetail(event()).when).toContain("2026년 12월 29일")
        expect(() => parseHistory({ items: [event({ createdAt: "2026-12-28T15:30:00" })], hasNext: false })).toThrow()
    })

    it("never shows an unknown reason text", () => {
        const detail = eventDetail(event({ kind: "REVERSAL", reversesId: "ev-0", quantity: -1, deducted: -1, reason: "허리 통증 메모" }))
        expect(JSON.stringify(detail)).not.toContain("허리")
    })
})

describe("alerts", () => {
    const texts = (over: Partial<Summary>) => sessionAlerts(summary({ unprocessed: [], unprocessedCount: 0, ...over }))

    it("puts lessons to settle first, then the remainder, then a missing next lesson", () => {
        expect(texts({})).toEqual([])
        expect(texts({ unprocessedCount: 23, remaining: 0, nextAppointment: null })).toEqual(["미처리 수업 23건", "잔여 횟수 소진", "다음 예약 없음"])
    })

    it.each([[3, []], [2, ["잔여 2회 남음"]], [1, ["잔여 1회 남음"]], [0, ["잔여 횟수 소진"]]])("remaining %s", (remaining, expected) => {
        expect(texts({ remaining })).toEqual(expected)
    })

    it("says unregistered, never zero or used up", async () => {
        expect(texts({ registered: null, remaining: null })).toEqual(["횟수 미등록"])
        const html = panel(await open("TRAINER", summary({ registered: null, remaining: null })))
        const figure = (label: string) => new RegExp(`>${label}</dt><dd[^>]*>([^<]*)`).exec(html)?.[1]
        expect(["잔여", "등록", "완료", "차감"].map(figure)).toEqual(["미등록", "미등록", "0회", "0회"])
        expect(html).not.toContain("소진")
    })

    it("shows the settle list before the week, and says when it is cut to the latest ones", async () => {
        const html = panel(await open("TRAINER", summary({ unprocessedCount: 23 })))
        expect(html.indexOf("완료로 기록")).toBeGreaterThan(-1)
        expect(html.indexOf("완료로 기록")).toBeLessThan(html.indexOf("이번 주 확정"))
        expect(html).toContain("전체 23건")
    })
})

describe("writes", () => {
    it("sends nothing before confirmation, then exactly the agreed body once", async () => {
        const store = await open()
        store.ask({ kind: "OUTCOME", appointment: lesson(), outcome: "COMPLETED" })
        expect(post).not.toHaveBeenCalled()
        const answer = deferred<unknown>()
        post.mockReturnValueOnce(answer.promise)
        const first = store.confirm()
        void store.confirm()
        expect(post).toHaveBeenCalledTimes(1)
        expect(post).toHaveBeenCalledWith(`${BASE}/appointments/appt-1/outcome`, {
            version: 1,
            requestId: expect.stringMatching(UUID),
            appointmentVersion: 3,
            outcome: "COMPLETED",
        })
        answer.resolve(summary({ version: 2, completed: 1, deducted: 1, remaining: 9, unprocessed: [], unprocessedCount: 0 }))
        await first
        expect(store.getState()).toMatchObject({ busy: false, confirm: null, unresolved: null, summary: { remaining: 9 } })
    })

    it("does not send a cancelled confirmation", async () => {
        const store = await open()
        store.ask({ kind: "GRANT", quantity: 10 })
        store.cancel()
        await store.confirm()
        expect(post).not.toHaveBeenCalled()
    })

    it("offers an outcome only for a lesson the server lists as ended and unsettled", async () => {
        const store = await open()
        for (const appointment of [lesson({ id: "appt-9" }), lesson({ version: 2 })]) {
            store.ask({ kind: "OUTCOME", appointment, outcome: "COMPLETED" })
            expect(store.getState().confirm).toBeNull()
        }
    })

    it("says what is deducted before it happens", () => {
        const copy = (outcome: "COMPLETED" | "NO_SHOW", remaining: number | null) =>
            confirmCopy({ intent: { kind: "OUTCOME", appointment: lesson(), outcome }, version: 1, remaining, error: null }).notes.join(" ")
        expect(copy("COMPLETED", 3)).toContain("1회 차감")
        expect(copy("COMPLETED", null)).toContain("차감 없이")
        expect(copy("COMPLETED", 0)).toContain("먼저 횟수를 연장")
        expect(copy("NO_SHOW", 3)).toContain("차감하지 않아요")

        const undo = (over: Partial<SessionEvent>) =>
            confirmCopy({ intent: { kind: "REVERSAL", event: event(over), reason: null }, version: 1, remaining: 10, error: null }).notes[0]
        expect(undo({})).toContain("1회가 잔여로 돌아가요")
        expect(undo({ kind: "NO_SHOW", deducted: 0 })).toContain("그대로")
        expect(undo({ kind: "GRANT", quantity: 10, deducted: 0 })).toContain("10회가 잔여에서 빠져요")
    })

    it.each(["", "0", "-1", "1.5", "1e2", "1000", "십", " "])("refuses the quantity %j", (text) => expect(parseQuantity(text)).toBeNull())
    it("accepts a plain quantity", () => expect(parseQuantity(" 10 ")).toBe(10))

    it.each([["a timeout", new Error("timeout")], ["a 502", http(502)], ["an unreadable answer", "<html>"]])(
        "after %s keeps the same request, blocks others and never resends by itself",
        async (_, failure) => {
            const store = await open("TRAINER", summary({ version: 0, registered: null, remaining: null }))
            store.ask({ kind: "GRANT", quantity: 10 })
            if (typeof failure === "string") post.mockResolvedValueOnce(failure)
            else post.mockRejectedValueOnce(failure)
            // The request did reach the server, so the reload already shows it and a new version.
            get.mockResolvedValueOnce(summary({ version: 1 }))
            await store.confirm()
            await flush()
            expect(post).toHaveBeenCalledTimes(1)
            expect(store.getState().summary?.version).toBe(1)
            expect(panel(store)).toContain("같은 요청으로 결과 확인")

            store.ask({ kind: "GRANT", quantity: 10 })
            expect(store.getState().confirm).toBeNull()

            post.mockResolvedValueOnce(summary({ version: 1 }))
            await store.resolve()
            expect(post).toHaveBeenCalledTimes(2)
            expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
            expect(store.getState()).toMatchObject({ unresolved: null, summary: { registered: 10 } })
        },
    )

    it("keeps an unanswered request visible when the reload fails too", async () => {
        const store = await open()
        store.ask({ kind: "GRANT", quantity: 10 })
        post.mockRejectedValueOnce(new Error("offline"))
        get.mockRejectedValueOnce(new Error("offline"))
        await store.confirm()
        await flush()
        expect(store.getState()).toMatchObject({ status: "error", summary: null })
        expect(panel(store)).toContain("같은 요청으로 결과 확인")
    })

    it("still cannot tell what happened when the check itself is refused with 429", async () => {
        const store = await open()
        store.ask({ kind: "GRANT", quantity: 10 })
        post.mockRejectedValueOnce(new Error("timeout"))
        get.mockResolvedValueOnce(summary())
        await store.confirm()
        await flush()
        post.mockRejectedValueOnce(http(429))
        await store.resolve()
        expect(store.getState().unresolved).not.toBeNull()
        // An answer did come, and pressing again right away would only get the same one.
        expect(store.getState().notice?.text).toContain("요청이 너무 많아요")
        expect(store.getState().notice?.text).not.toContain("응답을 받지 못했어요")
    })

    it.each([["failed", new Error("offline")], ["succeeded", null]])(
        "restarts the read that a rate-limited check cancelled, after an earlier read %s",
        async (_, earlier) => {
            const store = await open()
            store.ask({ kind: "GRANT", quantity: 10 })
            post.mockRejectedValueOnce(new Error("timeout"))
            if (earlier) get.mockRejectedValueOnce(earlier)
            else get.mockResolvedValueOnce(summary())
            await store.confirm()
            await flush()
            get.mockReturnValueOnce(deferred<unknown>().promise)
            store.reload()
            post.mockRejectedValueOnce(http(429))
            get.mockResolvedValueOnce(summary({ version: 2, registered: 20, remaining: 20 }))
            await store.resolve()
            await flush()
            expect(post).toHaveBeenCalledTimes(2)
            expect(store.getState().unresolved).not.toBeNull()
            expect(store.getState()).toMatchObject({ status: "ready", refreshing: false, summary: { remaining: 20 } })
        },
    )

    it("does not claim that nothing happened when the check is answered with 409", async () => {
        const store = await open()
        store.ask({ kind: "GRANT", quantity: 10 })
        post.mockRejectedValueOnce(new Error("timeout"))
        get.mockResolvedValue(summary())
        await store.confirm()
        await flush()
        post.mockRejectedValueOnce(http(409))
        await store.resolve()
        expect(store.getState().unresolved).toBeNull()
        expect(store.getState().notice?.text).toContain("이미 처리됐는지")
        expect(store.getState().notice?.text).not.toContain("처리하지 않았어요")
    })

    it("drops a conflicting request, reloads, and uses a new id for the next one", async () => {
        const store = await open()
        store.ask({ kind: "GRANT", quantity: 5 })
        post.mockRejectedValueOnce(http(409))
        get.mockResolvedValueOnce(summary({ version: 2 }))
        await store.confirm()
        await flush()
        expect(store.getState()).toMatchObject({ unresolved: null, confirm: null, summary: { version: 2 }, notice: { tone: "danger" } })
        store.ask({ kind: "GRANT", quantity: 5 })
        post.mockResolvedValueOnce(summary({ version: 3 }))
        await store.confirm()
        const [first, second] = post.mock.calls.map((call) => call[1] as { requestId: string; version: number })
        expect(second.version).toBe(2)
        expect(second.requestId).not.toBe(first.requestId)
    })

    it("closes a confirmation whose numbers changed underneath it", async () => {
        const store = await open()
        store.ask({ kind: "GRANT", quantity: 5 })
        get.mockResolvedValueOnce(summary({ version: 2, remaining: 1 }))
        store.reload()
        await flush()
        await store.confirm()
        expect(post).not.toHaveBeenCalled()
        expect(store.getState().notice?.text).toContain("바뀌")
    })
})

describe("stale answers and lost access", () => {
    it("ignores a read that started before a write finished", async () => {
        const store = await open()
        const slow = deferred<unknown>()
        get.mockReturnValueOnce(slow.promise)
        store.reload()
        store.ask({ kind: "GRANT", quantity: 5 })
        post.mockResolvedValueOnce(summary({ version: 2, registered: 15, remaining: 15 }))
        await store.confirm()
        slow.resolve(summary())
        await flush()
        expect(store.getState()).toMatchObject({ refreshing: false, summary: { remaining: 15 } })
    })

    it.each([403, 404])("drops everything on %s, tells the host once and does not ask again", async (status) => {
        const onLost = vi.fn()
        const store = await open("TRAINER", summary(), onLost)
        get.mockRejectedValueOnce(http(status))
        store.reload()
        await flush()
        expect(store.getState()).toMatchObject({ status: "lost", summary: null, history: null })
        expect(onLost).toHaveBeenCalledTimes(1)
        document.dispatchEvent(new Event("visibilitychange"))
        await flush()
        expect(get).toHaveBeenCalledTimes(2)
        expect(panel(store)).not.toMatch(/10회|12월|서버 내부 내용/)
    })

    it("treats a refused write as lost access", async () => {
        const onLost = vi.fn()
        const store = await open("TRAINER", summary(), onLost)
        store.ask({ kind: "GRANT", quantity: 5 })
        post.mockRejectedValueOnce(http(403))
        await store.confirm()
        expect(store.getState()).toMatchObject({ status: "lost", summary: null, unresolved: null })
        expect(onLost).toHaveBeenCalledTimes(1)
    })

    it("shows no old numbers when a refresh fails", async () => {
        const store = await open()
        get.mockRejectedValueOnce(http(500))
        store.reload()
        await flush()
        expect(store.getState().summary).toBeNull()
        const html = panel(store)
        expect(html).toContain("다시 불러오기")
        expect(html).not.toMatch(/\d회|서버 내부 내용/)
    })

    it("asks again in the foreground only", async () => {
        const store = await open()
        page.visibilityState = "hidden"
        document.dispatchEvent(new Event("visibilitychange"))
        expect(get).toHaveBeenCalledTimes(1)
        page.visibilityState = "visible"
        get.mockResolvedValueOnce(summary({ version: 4, remaining: 7 }))
        document.dispatchEvent(new Event("visibilitychange"))
        await flush()
        expect(store.getState().summary?.remaining).toBe(7)
    })

    it("never writes as, or shows data to, an account that signed in from another tab", async () => {
        const store = await open()
        store.ask({ kind: "GRANT", quantity: 5 })
        login("other@example.invalid")
        await store.confirm()
        expect(post).not.toHaveBeenCalled()
        expect(store.getState()).toMatchObject({ status: "switched", summary: null })

        login("trainer@example.invalid")
        const second = await open()
        login("other@example.invalid")
        window.dispatchEvent(new Event("focus"))
        expect(second.getState()).toMatchObject({ status: "switched", summary: null })
    })

    it("ignores answers after unmount and stores nothing in the browser", async () => {
        const onLost = vi.fn()
        const store = await open("TRAINER", summary(), onLost)
        const slow = deferred<unknown>()
        get.mockReturnValueOnce(slow.promise)
        store.reload()
        stops.forEach((stop) => stop())
        slow.reject(http(403))
        await flush()
        expect(onLost).not.toHaveBeenCalled()
        document.dispatchEvent(new Event("visibilitychange"))
        expect(get).toHaveBeenCalledTimes(2)
        expect(window.localStorage.setItem).not.toHaveBeenCalled()
    })
})

describe("history", () => {
    const openHistory = async (items: SessionEvent[], hasNext = false, first = summary()) => {
        const store = await open("TRAINER", first)
        get.mockResolvedValueOnce({ items, hasNext })
        store.openHistory()
        await flush()
        return store
    }
    const ids = (store: PtSessionStore) => store.getState().history?.items.map((item) => item.id)

    it("pages on request only, one page at a time, without duplicate rows", async () => {
        const store = await openHistory([event({ id: "a" }), event({ id: "b" })], true)
        expect(get).toHaveBeenLastCalledWith(`${BASE}/history?page=0&size=20`, expect.anything())
        const next = deferred<unknown>()
        get.mockReturnValueOnce(next.promise)
        store.moreHistory()
        store.moreHistory()
        expect(get).toHaveBeenCalledTimes(3)
        expect(get).toHaveBeenLastCalledWith(`${BASE}/history?page=1&size=20`, expect.anything())
        next.resolve({ items: [event({ id: "b" }), event({ id: "c" })], hasNext: false })
        await flush()
        expect(ids(store)).toEqual(["a", "b", "c"])
        store.moreHistory()
        expect(get).toHaveBeenCalledTimes(3)
    })

    it("keeps loaded rows and retries the same page by hand after a failure", async () => {
        const store = await openHistory([event({ id: "a" })], true)
        get.mockRejectedValueOnce(http(500))
        store.moreHistory()
        await flush()
        expect(ids(store)).toEqual(["a"])
        expect(panel(store)).toContain("기록을 불러오지 못했어요")
        expect(get).toHaveBeenCalledTimes(3)
        get.mockResolvedValueOnce({ items: [event({ id: "b" })], hasNext: false })
        store.moreHistory()
        expect(get).toHaveBeenLastCalledWith(`${BASE}/history?page=1&size=20`, expect.anything())
        await flush()
        expect(ids(store)).toEqual(["a", "b"])
    })

    it("reverses with a reason code and reloads the first page", async () => {
        const store = await openHistory([event()])
        store.ask({ kind: "REVERSAL", event: event(), reason: null })
        await store.confirm()
        expect(post).not.toHaveBeenCalled()
        expect(store.getState().confirm?.error).toContain("사유")
        store.chooseReason("WRONG_OUTCOME")
        post.mockResolvedValueOnce(summary({ version: 2 }))
        get.mockResolvedValueOnce({ items: [event({ id: "ev-2", kind: "REVERSAL", reversesId: "ev-1", quantity: -1, deducted: -1 }), event()], hasNext: false })
        await store.confirm()
        await flush()
        expect(post).toHaveBeenCalledWith(`${BASE}/reversals`, {
            version: 1,
            requestId: expect.stringMatching(UUID),
            eventId: "ev-1",
            reason: "WRONG_OUTCOME",
        })
        expect(ids(store)).toEqual(["ev-2", "ev-1"])
        // Both rows are final now: the original is reversed and a reversal cannot be reversed.
        expect(panel(store)).not.toContain("기록 정정하기")
        for (const row of store.getState().history?.items ?? []) {
            store.ask({ kind: "REVERSAL", event: row, reason: "DUPLICATE" })
            expect(store.getState().confirm).toBeNull()
        }
    })

    it("tells two lessons settled in the same minute apart, in the row, the button and the confirmation", async () => {
        const rows = [event({ id: "a", createdAt: "2026-12-29T03:03:10Z" }), event({ id: "b", createdAt: "2026-12-29T03:03:40Z" })]
        const store = await openHistory(rows)
        const labels = [...panel(store).matchAll(/aria-label="([^"]*기록 정정하기)"/g)].map((match) => match[1])
        expect(labels).toHaveLength(2)
        expect(new Set(labels).size).toBe(2)
        const described = rows.map((row) => confirmCopy({ intent: { kind: "REVERSAL", event: row, reason: null }, version: 1, remaining: 9, error: null }).description)
        expect(described[0]).not.toBe(described[1])
    })

    it("does not offer to undo a registration that was partly used", async () => {
        const grant = event({ id: "g", kind: "GRANT", appointmentId: null, quantity: 10, deducted: 0 })
        const used = await openHistory([grant], false, summary({ deducted: 1, remaining: 9 }))
        used.ask({ kind: "REVERSAL", event: grant, reason: "ENTRY_ERROR" })
        expect(used.getState().confirm).toBeNull()
        const unused = await openHistory([grant])
        unused.ask({ kind: "REVERSAL", event: grant, reason: "ENTRY_ERROR" })
        expect(unused.getState().confirm).not.toBeNull()
    })
})
