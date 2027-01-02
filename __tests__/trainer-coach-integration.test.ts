import { act, createElement, type ReactElement, type ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import { actionsFor, slotProblem } from "@/app/pt-calendar/calendar"
import { createPtCalendarStore } from "@/app/pt-calendar/calendarStore"
import type { Appointment } from "@/app/pt-calendar/contract"
import PtCalendarClient from "@/app/pt-calendar/PtCalendarClient"
import type { Summary } from "@/app/pt-sessions/ptSessionContract"
import HelpClient from "@/app/trainer/help/HelpClient"
import { POLL_MS } from "@/app/trainer/help/helpSession"
import MembersClient from "@/app/trainer/members/MembersClient"
import TrainerClient from "@/app/trainer/TrainerClient"

/*
 * PT session panel and helper card inside their real host screens, on the real React DOM. Everything is driven through
 * the hosts, so a test fails when the wiring does. Stand-ins replace only modules this copy does not contain, and the
 * small DOM at the bottom follows trainer-pt-calendar.test.ts, because the offline runner has none.
 */
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false }))
const demo = vi.hoisted(() => ({ on: false }))

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: {} }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => demo.on }))
vi.mock("@/utils/date", () => ({ getKstToday: () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10) }))
vi.mock("@/lib/axios/authRedirect", () => ({ buildLoginUrl: (path: string) => `/login?next=${encodeURIComponent(path)}` }))
vi.mock("@/utils/accountScopedStorage", () => ({
    normalizeAccountId: (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null),
}))
vi.mock("@/utils/activeWorkout", () => ({
    httpStatusOf: (error: { response?: { status?: number } } | null) => error?.response?.status ?? null,
}))
vi.mock("@/utils/routeLine", () => ({ lineForRoutine: () => "" }))
vi.mock("@/utils/displayLabels", () => ({ setTypeLabel: (value: string) => value }))
vi.mock("jwt-decode", () => ({ jwtDecode: (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) }))
vi.mock("next/link", () => ({
    default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}))
vi.mock("next/navigation", () => ({ notFound: () => null, useRouter: () => ({ push: () => {} }) }))
vi.mock("lucide-react", () => {
    const Icon = () => null
    return { ArrowLeft: Icon, BookOpen: Icon, CalendarDays: Icon, Check: Icon, ChevronDown: Icon, ChevronLeft: Icon, ChevronRight: Icon, Copy: Icon, Send: Icon, X: Icon }
})
vi.mock("@/app/admin/ai-budget/AiBudgetAdminEntry", () => ({ AiBudgetAdminEntry: () => null }))
vi.mock("@/app/trainer/MemberPanel", () => ({ MemberPanel: () => null }))
vi.mock("@/app/trainer/TrainerPanel", () => ({ TrainerPanel: () => null }))
vi.mock("@/components/ui", async () => {
    const react = await import("react")
    const h = react.createElement as unknown as (tag: string, props: object | null, ...children: unknown[]) => ReactElement
    type Props = { children?: ReactNode } & Record<string, unknown>
    const STYLE = ["variant", "size", "block", "icon", "loading", "tone", "prefetch"]
    const plain = (props: Props) => Object.fromEntries(Object.entries(props).filter(([key]) => !STYLE.includes(key)))
    const box = (tag: string) =>
        function Box(props: Props) {
            return h(tag, plain(props))
        }
    return {
        cx: (...values: unknown[]) => values.filter(Boolean).join(" "),
        Surface: box("div"),
        Skeleton: box("div"),
        Tag: box("span"),
        ButtonLink: box("a"),
        Button: (props: Props) => h("button", { type: "button", ...plain(props), disabled: Boolean(props.disabled || props.loading) }),
        ToggleChip: ({ pressed, ...props }: Props) => h("button", { type: "button", "aria-pressed": pressed as boolean, ...props }),
        Notice: ({ title, children }: Props) => h("div", null, title as string, children),
        EmptyState: ({ title, body, action }: Props) => h("div", null, h("p", null, title as string), h("p", null, body as string), action as ReactNode),
        Section: ({ title, action, children, ...rest }: Props) => h("section", rest, h("h2", null, title as string), action as ReactNode, children),
        TextField: ({ label, hint, error, ...input }: Props) =>
            h("label", null, label as string, h("input", { "aria-label": label as string, ...input }), hint as string, error as string),
        Sheet: ({ open, title, description, footer, children }: Props) =>
            open ? h("div", { role: "dialog" }, h("p", null, title as string), h("p", null, description as string), children, footer as ReactNode) : null,
    }
})

const h = createElement
const http = AxiosController as unknown as Record<"get" | "post" | "put" | "patch" | "delete", ReturnType<typeof vi.fn>>

const NOW = Date.UTC(2026, 11, 29, 1, 0) // Tuesday 2026-12-29, 10:00 in Korea
const TODAY = "2026-12-29"
const ME = "me@example.invalid"
const OTHER = "other@example.invalid"
const LINK = "link-a"
const TWIN = "link-b"
const FLAGS = ["TRAINER", "TRAINER_PT", "TRAINER_PT_SESSIONS", "TRAINER_HELP"] as const
const summaryUrl = (linkId: string) => `/api/trainer/pt/links/${linkId}/sessions/summary`
/** Controls of the panel that write. */
const WRITES = /완료로 기록|불참으로 기록|횟수 등록|횟수 연장|기록 정정/

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (sub: string) => `${encode({ alg: "none" })}.${encode({ sub })}.sig`
const httpError = (status: number) => Object.assign(new Error("http"), { response: { status, data: { message: "RAW-SERVER-TEXT" } } })
const timeout = () => Object.assign(new Error("timeout of 30000ms exceeded"), { code: "ECONNABORTED" })
const link = (linkId: string, partnerAlias = "튼튼", createdAt = "2026-12-01T03:00:00Z") => ({ linkId, partnerAlias, createdAt })
const membership = (applicationId: string, status: string, linkId: string | null, partnerAlias = "튼튼") => ({
    applicationId,
    status,
    partnerAlias,
    linkId,
    createdAt: "2026-12-01T03:00:00Z",
})
const row = (over: Partial<Appointment> = {}): Appointment => ({
    id: "apt-1",
    linkId: LINK,
    date: "2027-01-05",
    startTime: "10:00",
    endTime: "11:00",
    status: "PENDING",
    version: 3,
    ...over,
})
const ENDED = row({ id: "apt-old", date: TODAY, startTime: "08:00", endTime: "09:00", status: "CONFIRMED", version: 2 })
const summary = (remaining: number, over: Partial<Summary> = {}): Summary => ({
    version: 1,
    registered: remaining,
    completed: 0,
    deducted: 0,
    remaining,
    futureConfirmed: 1,
    weekConfirmed: 2,
    weekPending: 1,
    nextAppointment: null,
    unprocessed: [],
    unprocessedCount: 0,
    ...over,
})

function deferred<T = unknown>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((onResolve) => {
        resolve = onResolve
    })
    return { promise, resolve }
}

let server: {
    me: { role: string; applicationStatus: string }
    links: unknown[]
    members: unknown[]
    rows: Appointment[] | number
    /** Per link: the summary, a promise of one, or an HTTP status to fail with. */
    sessions: Record<string, unknown>
}
let storage: Map<string, string>
let logs: { mock: { calls: unknown[][] } }[]

const login = (account: string) => void storage.set("auth-storage", JSON.stringify({ state: { token: tokenFor(account) } }))

async function answer(url: string): Promise<unknown> {
    if (url === "/api/trainer/me") return server.me
    if (url === "/api/trainer/links") return server.links
    if (url === "/api/trainer/members") return server.members
    if (url === "/api/trainer/members/capacity") return { maxMembers: 10, activeCount: 1, remaining: 9 }
    if (url === "/api/trainer/help/guides") return []
    const { pathname, searchParams } = new URL(url, "https://example.invalid")
    const linkId = pathname.split("/")[5]
    const reply = url === summaryUrl(linkId) ? await server.sessions[linkId] : server.rows
    if (typeof reply === "number") throw httpError(reply)
    if (!Array.isArray(reply)) return reply
    return reply.filter((item) => item.linkId === linkId && item.date >= searchParams.get("from")! && item.date <= searchParams.get("to")!)
}

const reads = (part: string) => http.get.mock.calls.map(([url]) => String(url)).filter((url) => url.includes(part))
const sessionReads = () => reads("/sessions")

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: NOW })
    for (const flag of FLAGS) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    vi.resetAllMocks()
    storage = new Map()
    login(ME)
    auth.token = tokenFor(ME)
    demo.on = false
    page.visibilityState = "visible"
    server = {
        me: { role: "TRAINER", applicationStatus: "APPROVED" },
        links: [link(LINK)],
        members: [],
        rows: [],
        sessions: { [LINK]: summary(10), [TWIN]: summary(8) },
    }
    http.get.mockImplementation(answer)
    logs = (["log", "info", "warn", "error"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
})
afterEach(async () => {
    await unmount()
    for (const log of logs) expect(log.mock.calls).toEqual([])
    // Only opaque ids travel: no name, account or role, in any request of any test. Nothing is kept in the browser.
    for (const { mock } of Object.values(http)) {
        for (const [url, body] of mock.calls) expect(JSON.stringify([url, body ?? null])).not.toMatch(/튼튼|example\.invalid|TRAINER"|MEMBER"/)
    }
    expect([...storage.keys()]).toEqual(["auth-storage"])
    vi.useRealTimers()
    vi.unstubAllEnvs()
})

describe("off by default", () => {
    const screens: [string, () => ReactElement][] = [
        ["the calendar", () => h(PtCalendarClient)],
        ["the member list", () => h(MembersClient)],
        ["the helper", () => h(HelpClient)],
    ]

    it.each(screens)("%s neither shows nor asks for PT sessions unless its own flag is exactly true", async (_name, screen) => {
        server.members = [membership("app-1", "ACTIVE", LINK)]
        for (const value of [undefined, "", "TRUE", "1"]) {
            vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", value as string)
            await mount(screen())
            const everyone = names().find((name) => /^(전체 1|튼튼 · .*연결)$/.test(name))
            if (everyone) await press(everyone)
            expect(names().length).toBeGreaterThan(0)
            expect(text()).not.toMatch(/PT 수업/)
            await unmount()
        }
        expect(sessionReads()).toEqual([])
    })

    it.each<[string, string, string[], string[]]>([
        ["TRAINER", "APPROVED", ["TRAINER_PT", "TRAINER_HELP"], ["/pt-calendar", "/trainer/help"]],
        ["TRAINER", "APPROVED", ["TRAINER_PT"], ["/pt-calendar"]],
        ["TRAINER", "APPROVED", ["TRAINER_HELP"], ["/trainer/help"]],
        ["TRAINER", "APPROVED", [], []],
        ["TRAINER", "NONE", ["TRAINER_PT", "TRAINER_HELP"], ["/pt-calendar", "/trainer/help"]],
        ["MEMBER", "NONE", ["TRAINER_PT", "TRAINER_HELP"], ["/pt-calendar"]],
        ["ADMIN", "NONE", ["TRAINER_PT", "TRAINER_HELP"], []],
    ])("links %s/%s with %j to %j", async (role, applicationStatus, flags, expected) => {
        for (const flag of ["TRAINER_PT", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, flags.includes(flag) ? "true" : "")
        server.me = { role, applicationStatus }
        await mount(h(TrainerClient))
        expect(hrefs().filter((href) => /pt-calendar|trainer\/help/.test(href))).toEqual(expected)
    })
})

describe("ended appointments", () => {
    const clock = { date: TODAY, time: "10:00" }
    const endingAt = (endTime: string, status: Appointment["status"]) => row({ date: TODAY, startTime: "09:00", endTime, status })

    it.each([
        ["TRAINER", "PENDING", ["reschedule", "cancel"]],
        ["TRAINER", "CONFIRMED", ["reschedule", "cancel"]],
        ["MEMBER", "PENDING", ["decline"]],
        ["MEMBER", "CONFIRMED", ["cancel"]],
    ] as const)("offers %s nothing on %s from the minute it ends", (role, status, before) => {
        expect(actionsFor(role, endingAt("10:01", status), clock)).toEqual(before)
        expect(actionsFor(role, endingAt("10:00", status), clock)).toEqual([])
        expect(actionsFor(role, { ...ENDED, date: "2026-12-28", endTime: "23:00", status }, clock)).toEqual([])
    })

    it("refuses to move or cancel one that ended after the screen was drawn, and says so", async () => {
        const target = endingAt("10:01", "CONFIRMED")
        server.rows = [target]
        const store = createPtCalendarStore({ accountId: ME, linkId: LINK, role: "TRAINER", onLost: () => {} })
        store.start()
        await settle()
        store.ask({ kind: "cancel", target })
        expect(store.getState().command).not.toBeNull()
        vi.setSystemTime(NOW + 60_000)
        await store.confirm()
        await settle()
        // The start had passed long before, so that would be the wrong reason.
        const refused = { command: null, draft: null, clock: { time: "10:01" }, outcome: { tone: "danger", text: expect.stringContaining("이미 끝난 일정") } }
        expect(store.getState()).toMatchObject(refused)
        store.openDraft(target)
        expect(store.getState()).toMatchObject(refused)
        store.ask({ kind: "cancel", target })
        expect(store.getState()).toMatchObject(refused)
        // A form that was already open explains itself, also when the new time would be fine.
        expect(slotProblem({ date: "2027-01-06", startTime: "10:00", endTime: "11:00" }, { date: TODAY, time: "10:01" }, target)).toBe("ended")
        expect(http.post).not.toHaveBeenCalled()
        store.stop()
    })

    it("settles one only as an explicit, confirmed outcome", async () => {
        server.rows = [ENDED]
        server.sessions[LINK] = summary(10, { unprocessed: [ENDED], unprocessedCount: 1 })
        await mount(h(PtCalendarClient))
        expect(names().filter((name) => /^08:00~09:00/.test(name))).toEqual([])
        expect(text()).toContain("끝난 일정")

        await press("12월 29일 (화) 08:00~09:00 완료로 기록")
        expect(dialog()).toContain("완료로 기록할까요")
        expect(http.post).not.toHaveBeenCalled()
        http.post.mockResolvedValueOnce(summary(9, { version: 2, registered: 10, completed: 1, deducted: 1 }))
        await press("완료로 기록하기")
        expect(http.post.mock.calls).toEqual([
            [
                `/api/trainer/pt/links/${LINK}/sessions/appointments/apt-old/outcome`,
                { version: 1, requestId: expect.any(String), appointmentVersion: 2, outcome: "COMPLETED" },
            ],
        ])
        expect(text()).toContain("잔여9회")
    })

    it("turns a lesson that ends while the screen stays open into one to settle", async () => {
        const target = endingAt("10:01", "CONFIRMED")
        server.rows = [target]
        await mount(h(PtCalendarClient))
        expect(names()).toContain("09:00~10:01 일정 취소")
        server.sessions[LINK] = summary(10, { unprocessed: [target], unprocessedCount: 1 })
        await wait(90_000)
        expect(names().filter((name) => /^09:00~10:01/.test(name))).toEqual([])
        expect(names()).toContain("12월 29일 (화) 09:00~10:01 완료로 기록")
    })
})

describe("PT calendar", () => {
    const grant = async () => {
        await type("연장할 횟수", "5")
        await press("횟수 연장")
        await press("5회 연장하기")
    }

    it("lets a member read their own count without any write control", async () => {
        server.me = { role: "MEMBER", applicationStatus: "NONE" }
        server.sessions[LINK] = summary(10, { unprocessed: [ENDED], unprocessedCount: 1 })
        await mount(h(PtCalendarClient))
        expect(sessionReads()).toEqual([summaryUrl(LINK)])
        expect(text()).toContain("잔여10회")
        expect(text()).toContain("트레이너가 결과를 기록할 수업")
        expect(names().filter((name) => WRITES.test(name))).toEqual([])
    })

    it("asks only for the chosen one of two people with the same name, and drops a late answer about the other", async () => {
        server.links = [link(LINK), link(TWIN, "튼튼", "2026-12-20T03:00:00Z")]
        const late = deferred()
        server.sessions[LINK] = late.promise
        await mount(h(PtCalendarClient))
        expect(sessionReads()).toEqual([])
        const [first, second] = names().filter((name) => name.startsWith("튼튼"))
        await press(first)
        await press(second)
        late.resolve(summary(3))
        await settle()
        expect(sessionReads()).toEqual([summaryUrl(LINK), summaryUrl(TWIN)])
        expect(text()).toContain("잔여8회")
        expect(text()).not.toContain("잔여3회")
    })

    it("reads the count again after an appointment changed", async () => {
        server.me = { role: "MEMBER", applicationStatus: "NONE" }
        server.rows = [row({ date: TODAY, startTime: "19:00", endTime: "20:00" })]
        await mount(h(PtCalendarClient))
        await press("19:00~20:00 수락")
        const accepted = row({ date: TODAY, startTime: "19:00", endTime: "20:00", status: "CONFIRMED", version: 4 })
        server.sessions[LINK] = summary(10, { futureConfirmed: 7 })
        http.post.mockImplementationOnce(async () => {
            server.rows = [accepted]
            return accepted
        })
        await press("일정 수락하기")
        expect(text()).toContain("앞으로 확정7건")
        expect(sessionReads()).toHaveLength(2)
    })

    it("checks the calendar once when sessions are refused, and keeps it when only sessions are unavailable", async () => {
        server.sessions[LINK] = 404
        await mount(h(PtCalendarClient))
        expect(text()).toContain("수업 내역을 볼 수 없어요")
        expect(text()).toContain("예정된 일정")
        expect(reads("/appointments")).toHaveLength(2)
        await tab("hidden")
        await tab("visible")
        expect(sessionReads()).toHaveLength(1)
        expect(text()).not.toContain("RAW-SERVER-TEXT")
    })

    it("closes everything when the refusal means that the link ended", async () => {
        server.rows = [ENDED]
        await mount(h(PtCalendarClient))
        server.rows = 403
        server.sessions[LINK] = 404
        await press("PT 수업 횟수 새로고침")
        expect(text()).toContain("PT 캘린더를 닫았어요")
        expect(text()).not.toMatch(/튼튼|08:00|잔여/)
    })

    it("shows no figure in a hidden tab, asks nothing there, and reads again on return", async () => {
        await mount(h(PtCalendarClient))
        expect(text()).toContain("잔여10회")
        await tab("hidden")
        expect(text()).not.toMatch(/\d회/)
        await wait(120_000)
        expect(sessionReads()).toHaveLength(1)
        server.sessions[LINK] = summary(7)
        await tab("visible")
        expect(text()).toContain("잔여7회")
    })

    it("still knows an unanswered write after the tab was hidden, and sends the very same request", async () => {
        await mount(h(PtCalendarClient))
        http.post.mockRejectedValueOnce(timeout())
        await grant()
        await tab("hidden")
        await tab("visible")
        expect(button("횟수 연장").disabled).toBe(true)
        http.post.mockResolvedValueOnce(summary(15, { version: 2 }))
        await press("같은 요청으로 결과 확인")
        expect(http.post).toHaveBeenCalledTimes(2)
        expect(http.post.mock.calls[1]).toEqual(http.post.mock.calls[0])
        expect(text()).toContain("잔여15회")
    })

    it.each<[string, unknown, string]>([
        ["succeeds", summary(15, { version: 2 }), "마쳤어요"],
        ["is refused with 429", httpError(429), "요청이 너무 많아요"],
    ])("keeps the result but no figure of a write that %s while the tab is hidden", async (_name, result, notice) => {
        await mount(h(PtCalendarClient))
        const response = deferred()
        http.post.mockReturnValueOnce(response.promise.then((value) => (value instanceof Error ? Promise.reject(value) : value)))
        await grant()
        await tab("hidden")
        server.sessions[LINK] = summary(15, { version: 2 })
        await act(async () => response.resolve(result))
        await settle()
        expect(text()).not.toContain("잔여15회")
        await tab("visible")
        expect(text()).toContain("잔여15회")
        expect(text()).toContain(notice)
        expect(http.post).toHaveBeenCalledTimes(1)
    })

    it.each<[string, unknown]>([
        ["succeeds with a count from before", summary(15, { version: 2 })],
        ["is refused with 429", httpError(429)],
    ])("still reads what changed during a write that %s", async (_name, result) => {
        const target = row({ date: TODAY, startTime: "09:00", endTime: "10:01", status: "CONFIRMED" })
        server.rows = [target]
        await mount(h(PtCalendarClient))
        const response = deferred()
        http.post.mockReturnValueOnce(response.promise.then((value) => (value instanceof Error ? Promise.reject(value) : value)))
        await grant()
        server.sessions[LINK] = summary(15, { version: 2, unprocessed: [target], unprocessedCount: 1 })
        await wait(60_000)
        expect(sessionReads()).toHaveLength(1)
        await act(async () => response.resolve(result))
        await settle()
        expect(names()).toContain("12월 29일 (화) 09:00~10:01 완료로 기록")
    })

    it("reads the count again when the calendar recovers from a failed first load", async () => {
        server.rows = 500
        await mount(h(PtCalendarClient))
        expect(text()).toContain("일정을 불러오지 못했어요")
        expect(text()).toContain("앞으로 확정1건")
        server.rows = [row({ status: "CONFIRMED" })]
        server.sessions[LINK] = summary(10, { futureConfirmed: 7 })
        await press("다시 불러오기")
        expect(text()).toContain("앞으로 확정7건")
    })

    it("follows a new week and an ended link while the screen just stays open", async () => {
        vi.setSystemTime(Date.UTC(2027, 0, 3, 14, 59, 50)) // Sunday, ten seconds before Monday in Korea
        await mount(h(PtCalendarClient))
        expect(text()).toContain("이번 주 확정2건")
        server.sessions[LINK] = summary(10, { weekConfirmed: 0 })
        await wait(30_000)
        expect(text()).toContain("이번 주 확정0건")

        server.rows = 403
        server.sessions[LINK] = 404
        await wait(30_000)
        expect(text()).toContain("PT 캘린더를 닫았어요")
        expect(text()).not.toMatch(/튼튼|잔여/)
        const asked = http.get.mock.calls.length
        await wait(120_000)
        expect(http.get).toHaveBeenCalledTimes(asked)
    })

    it("does not carry an unanswered write over to a link that was approved again", async () => {
        await mount(h(PtCalendarClient))
        http.post.mockRejectedValueOnce(timeout())
        await grant()
        expect(names()).toContain("같은 요청으로 결과 확인")
        server.links = [link(LINK, "튼튼", "2026-12-29T00:30:00Z")]
        await tab("visible")
        expect(names()).not.toContain("같은 요청으로 결과 확인")
        expect(text()).toContain("잔여10회")
    })

    it("forgets everything when another tab signs in as someone else, also a late answer", async () => {
        await mount(h(PtCalendarClient))
        const late = deferred()
        server.sessions[LINK] = late.promise
        await press("PT 수업 횟수 새로고침")
        login(OTHER)
        await act(async () => fakeWindow.emit("storage", { key: "auth-storage" }))
        late.resolve(summary(3))
        await settle()
        expect(text()).toContain("로그인한 계정이 바뀌었어요")
        expect(text()).not.toMatch(/튼튼|잔여/)
    })

    it("shows no figure once the login expired", async () => {
        await mount(h(PtCalendarClient))
        server.sessions[LINK] = 401
        await press("PT 수업 횟수 새로고침")
        expect(text()).toContain("로그인이 만료됐어요")
        expect(text()).not.toMatch(/잔여\d/)
    })
})

describe("member list", () => {
    const toggles = () => names().filter((name) => /PT 수업/.test(name))

    beforeEach(() => {
        server.members = [membership("app-1", "ACTIVE", LINK), membership("app-2", "PENDING", null), membership("app-3", "RELEASED", null)]
    })
    const openList = async () => {
        await mount(h(MembersClient))
        await press("전체 3")
    }

    it("reads nobody's lessons until the trainer opens one active member", async () => {
        server.members.push(membership("app-4", "ACTIVE", TWIN, "새벽"))
        await mount(h(MembersClient))
        await press("전체 4")
        expect(toggles()).toHaveLength(2)
        expect(sessionReads()).toEqual([])
        const mine = toggles().find((name) => name.startsWith("튼튼"))!
        await press(mine)
        expect(sessionReads()).toEqual([summaryUrl(LINK)])
        expect(text()).toContain("잔여10회")
        expect(names()).toContain("횟수 연장")
        await press(toggles().find((name) => name.startsWith("튼튼"))!)
        expect(text()).not.toContain("잔여")
    })

    it("closes with the link when the trainer ends it", async () => {
        await openList()
        await press(toggles()[0])
        await press(names().find((name) => name.endsWith(", 연결 끊기"))!)
        http.delete.mockResolvedValueOnce(undefined)
        server.members = [membership("app-1", "RELEASED", null)]
        await press("연결 끊기")
        expect(text()).toContain("연결을 끊었어요")
        expect(text()).not.toMatch(/잔여|PT 수업/)
    })

    it("reads the list again when the member ended the link, and closes", async () => {
        await openList()
        server.sessions[LINK] = 404
        server.members = [membership("app-1", "RELEASED", null)]
        await press(toggles()[0])
        expect(reads("/api/trainer/members").filter((url) => !url.includes("capacity"))).toHaveLength(2)
        expect(toggles()).toEqual([])
        expect(sessionReads()).toHaveLength(1)
    })

    it("notices while a panel is open that the member ended the link", async () => {
        await openList()
        await press(toggles()[0])
        expect(text()).toContain("잔여10회")
        server.sessions[LINK] = 404
        server.members = [membership("app-1", "RELEASED", null)]
        await wait(30_000)
        expect(text()).not.toContain("잔여")
        expect(toggles()).toEqual([])
    })

    it("asks nothing as an account that signed in before this tab noticed", async () => {
        await openList()
        const [toggle] = toggles()
        login(OTHER)
        await press(toggle)
        expect(sessionReads()).toEqual([])
        expect(text()).not.toContain("잔여")
    })
})

describe("trainer helper", () => {
    const people = () => names().filter((name) => /^튼튼 · .*연결$/.test(name))

    beforeEach(() => {
        server.links = [link(LINK), link(TWIN, "튼튼", "2026-12-20T03:00:00Z")]
        server.sessions[TWIN] = summary(8, { unprocessed: [{ ...ENDED, linkId: TWIN }], unprocessedCount: 1 })
    })
    const pickTwin = async () => {
        await mount(h(HelpClient))
        expect(sessionReads()).toEqual([])
        expect(text()).not.toContain("PT 수업 요약")
        await press(people()[1])
    }

    it("shows the figures of the member the trainer picked, read-only and with the original screen", async () => {
        await pickTwin()
        expect(sessionReads()).toEqual([summaryUrl(TWIN)])
        expect(text()).toContain("PT 수업 요약")
        expect(text()).toContain("잔여8회")
        expect(hrefs()).toContain("/pt-calendar")
        expect(names().filter((name) => WRITES.test(name))).toEqual([])
        await press(people()[0])
        expect(text()).toContain("잔여10회")
        expect(text()).not.toContain("잔여8회")
        expect(http.post).not.toHaveBeenCalled()
    })

    it("is checked again with the link, and a refusal is not repeated by itself", async () => {
        await pickTwin()
        server.sessions[TWIN] = summary(5)
        await wait(POLL_MS)
        expect(text()).toContain("잔여5회")
        server.sessions[TWIN] = 404
        await wait(POLL_MS)
        expect(text()).toContain("수업 내역을 볼 수 없어요")
        expect(text()).not.toMatch(/잔여\d/)
        const asked = sessionReads().length
        expect(asked).toBe(3)
        await wait(POLL_MS * 3)
        expect(sessionReads()).toHaveLength(asked)
    })

    it("leaves with the link", async () => {
        await pickTwin()
        server.links = [link(LINK)]
        await wait(POLL_MS)
        expect(text()).toContain("연결이 끝났어요")
        expect(text()).not.toMatch(/PT 수업 요약|잔여/)
        expect(sessionReads()).toHaveLength(1)
    })

    it("requires a fresh selection after a hidden tab returns and links are confirmed", async () => {
        await pickTwin()
        await tab("hidden")
        expect(text()).not.toMatch(/튼튼|잔여/)
        await wait(POLL_MS * 3)
        expect(sessionReads()).toHaveLength(1)
        const links = deferred()
        http.get.mockImplementation((url: string) => (url === "/api/trainer/links" ? links.promise : answer(url)))
        await tab("visible")
        expect(sessionReads()).toHaveLength(1)
        links.resolve(server.links)
        await settle()
        expect(sessionReads()).toEqual([summaryUrl(TWIN)])
        expect(text()).not.toContain("PT 수업 요약")
        expect(text()).not.toContain("잔여8회")
        await press(people()[1])
        expect(sessionReads()).toEqual([summaryUrl(TWIN), summaryUrl(TWIN)])
        expect(text()).toContain("잔여8회")
    })

    it.each([
        [1, 1, "날짜에는 확정과 대기가 함께"],
        [0, 2, "날짜는 모두 대기"],
        [2, 0, null],
    ])("says what the PT dates of next week are with %i confirmed and %i pending", async (confirmed, pending, note) => {
        await pickTwin()
        http.post.mockResolvedValue({
            topic: "PT_NEXT_WEEK",
            from: "2027-01-04",
            to: "2027-01-10",
            source: "/pt-calendar",
            available: true,
            evidenceDays: 2,
            dates: ["2027-01-05", "2027-01-07"],
            confirmed,
            pending,
            deficitKcal: null,
            reason: null,
        })
        await press("다음 주 PT 일정")
        expect(text()).toContain("1월 5일 (화)")
        if (note) expect(text()).toContain(note)
        else expect(text()).not.toMatch(/날짜에는|날짜는/)
    })
})

/* ---------- a DOM just large enough for React, as in trainer-pt-calendar.test.ts ---------- */

type FakeEvent = Record<string, unknown> & { type: string }
type Listener = { type: string; run: (event: FakeEvent) => void; capture: boolean }

class FakeTarget {
    listeners: Listener[] = []
    addEventListener(type: string, run: Listener["run"], options?: boolean | { capture?: boolean }) {
        this.listeners.push({ type, run, capture: typeof options === "object" ? options.capture === true : options === true })
    }
    removeEventListener(type: string, run: Listener["run"]) {
        this.listeners = this.listeners.filter((item) => item.type !== type || item.run !== run)
    }
    emit(type: string, init: Record<string, unknown> = {}) {
        for (const item of [...this.listeners]) if (item.type === type) item.run({ type, target: this, ...init })
    }
}

class FakeNode extends FakeTarget {
    childNodes: FakeNode[] = []
    parentNode: FakeNode | null = null
    nodeValue: string | null = null
    constructor(
        readonly nodeType: number,
        readonly nodeName: string,
        readonly ownerDocument: FakeDocument | null,
    ) {
        super()
    }
    get firstChild(): FakeNode | null {
        return this.childNodes[0] ?? null
    }
    get lastChild(): FakeNode | null {
        return this.childNodes[this.childNodes.length - 1] ?? null
    }
    get textContent(): string {
        return this.nodeValue ?? this.childNodes.map((child) => child.textContent).join("")
    }
    set textContent(value: string) {
        for (const child of [...this.childNodes]) this.removeChild(child)
        if (value !== "") this.appendChild(this.ownerDocument!.createTextNode(value))
    }
    appendChild(child: FakeNode) {
        return this.insertBefore(child, null)
    }
    insertBefore(child: FakeNode, before: FakeNode | null) {
        child.parentNode?.removeChild(child)
        this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child)
        child.parentNode = this
        return child
    }
    removeChild(child: FakeNode) {
        const index = this.childNodes.indexOf(child)
        if (index < 0) throw new Error("not a child")
        this.childNodes.splice(index, 1)
        child.parentNode = null
        return child
    }
    contains(node: FakeNode | null): boolean {
        for (let current = node; current; current = current.parentNode) if (current === this) return true
        return false
    }
}

class FakeElement extends FakeNode {
    namespaceURI = "http://www.w3.org/1999/xhtml"
    /** The default of an input without a type. React only listens to typing in types it knows. */
    type = "text"
    value = ""
    style = {}
    private attributes = new Map<string, string>()
    get tagName() {
        return this.nodeName
    }
    get disabled() {
        return this.attributes.has("disabled")
    }
    setAttribute(name: string, value: unknown) {
        this.attributes.set(name.toLowerCase(), String(value))
    }
    removeAttribute(name: string) {
        this.attributes.delete(name.toLowerCase())
    }
    getAttribute(name: string) {
        return this.attributes.get(name.toLowerCase()) ?? null
    }
    focus() {
        this.ownerDocument!.focused = this
    }
    scrollIntoView() {}
}

class FakeDocument extends FakeNode {
    oninput = null
    visibilityState = "visible"
    focused: FakeElement | null = null
    defaultView: unknown = null
    readonly documentElement: FakeElement
    readonly body: FakeElement
    constructor() {
        super(9, "#document", null)
        this.documentElement = this.createElement("html")
        this.body = this.createElement("body")
        this.appendChild(this.documentElement)
        this.documentElement.appendChild(this.body)
    }
    get activeElement(): FakeElement {
        return this.focused && this.contains(this.focused) ? this.focused : this.body
    }
    createElement(tag: string) {
        return new FakeElement(1, tag.toUpperCase(), this)
    }
    createTextNode(value: string) {
        const node = new FakeNode(3, "#text", this)
        node.nodeValue = value
        return node
    }
}

const page = new FakeDocument()
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location: { protocol: "http:", hash: "", reload: () => {} },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) },
    HTMLIFrameElement: class {},
})
page.defaultView = fakeWindow

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null

beforeAll(async () => {
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", fakeWindow.localStorage)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    // React DOM looks for a document while it loads, so it must come after the globals.
    const client = await import("react-dom/client")
    createRoot = client.createRoot as unknown as typeof createRoot
})
afterAll(() => vi.unstubAllGlobals())

const settle = () =>
    act(async () => {
        for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve))
    })

/** Lets the clock and every timer of the screen run. */
async function wait(ms: number) {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
    })
    await settle()
}

async function mount(element: ReactElement) {
    const container = page.createElement("div")
    page.body.appendChild(container)
    root = createRoot(container as unknown as Element)
    await act(async () => root!.render(element))
    await settle()
}

async function unmount() {
    if (!root) return
    await act(async () => root!.unmount())
    root = null
    page.body.textContent = ""
}

const walk = (node: FakeNode): FakeElement[] => node.childNodes.flatMap((child) => (child instanceof FakeElement ? [child, ...walk(child)] : []))
const text = () => page.body.textContent
const dialog = () => walk(page.body).find((el) => el.getAttribute("role") === "dialog")?.textContent ?? null
const nameOf = (el: FakeElement) => el.getAttribute("aria-label") ?? el.textContent
const names = () => walk(page.body).filter((el) => el.tagName === "BUTTON").map(nameOf)
const hrefs = () => walk(page.body).flatMap((el) => (el.tagName === "A" ? [el.getAttribute("href") ?? ""] : []))

function named(tag: string, name: string): FakeElement {
    const found = walk(page.body).filter((el) => el.tagName === tag && nameOf(el) === name)
    if (found.length !== 1) throw new Error(`${found.length} ${tag} named "${name}" among: ${names().join(" | ")}`)
    return found[0]
}
const button = (name: string) => named("BUTTON", name)

function dispatch(target: FakeNode, type: string) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    let stopped = false
    const event: FakeEvent = {
        type,
        target,
        bubbles: true,
        button: 0,
        timeStamp: 0,
        defaultPrevented: false,
        preventDefault: () => void (event.defaultPrevented = true),
        stopPropagation: () => void (stopped = true),
    }
    const visit = (nodes: FakeNode[], capture: boolean) => {
        for (const node of nodes) for (const item of [...node.listeners]) if (!stopped && item.type === type && item.capture === capture) item.run(event)
    }
    visit([...path].reverse(), true)
    visit(path, false)
}

async function press(name: string) {
    const el = button(name)
    if (el.disabled) throw new Error(`"${name}" is disabled`)
    await act(async () => {
        dispatch(el, "click")
        if (el.getAttribute("type") !== "submit") return
        let form: FakeNode | null = el
        while (form && form.nodeName !== "FORM") form = form.parentNode
        if (form) dispatch(form, "submit")
    })
    await settle()
}

async function type(label: string, value: string) {
    const el = named("INPUT", label)
    await act(async () => {
        el.value = value
        dispatch(el, "input")
    })
}

async function tab(visibilityState: "visible" | "hidden") {
    page.visibilityState = visibilityState
    await act(async () => page.emit("visibilitychange"))
    await settle()
}
