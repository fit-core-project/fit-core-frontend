import { act, type ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import PtCalendarClient from "@/app/pt-calendar/PtCalendarClient"
import { planProblem, SeriesBooking } from "@/app/pt-calendar/SeriesBooking"
import { ContractError } from "@/app/trainer/contract"
import { parseOverview } from "@/app/trainer/desk/deskApi"
import { MemberNotes } from "@/app/trainer/desk/MemberNotes"
import { RoutineInbox } from "@/app/trainer/desk/RoutineInbox"
import { SendRoutine } from "@/app/trainer/desk/SendRoutine"
import { forgetRoster } from "@/app/trainer/members/rosterMemory"
import TrainerClient from "@/app/trainer/TrainerClient"
import { TrainerTabs } from "@/app/trainer/TrainerTabs"
import { bodiesOf, button, buttons, countOf, inTurn, installDom, local, ME, mount, press, resetServer, sent, server, session, settle, showTab, status, text, timeout, TOKEN, typeInto, unmount } from "./flow-harness"

/* The timetable of all members, open results, weekly lessons, routines sent straight to a member, and private notes. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, loginId: 1, user: { email: "me@example.invalid" }, logout: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }), notFound: () => {} }))
vi.mock("next/link", () => ({
    default: ({ children, href, "aria-label": label, "aria-current": current }: { children: ReactNode; href: string; "aria-label"?: string; "aria-current"?: "page" }) => (
        <a href={href} aria-label={label} aria-current={current}>
            {children}
        </a>
    ),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

/* ---------- what the shared harness has no word for ---------- */

type FakeNode = {
    nodeName: string
    textContent: string
    value: string
    childNodes: FakeNode[]
    listeners: { type: string; capture: boolean; run: (event: object) => void }[]
    parentNode: FakeNode | null
    getAttribute: (name: string) => string | null
}
const page = () => document as unknown as FakeNode & { body: FakeNode; visibilityState: string }
const all = (node: FakeNode): FakeNode[] => node.childNodes.flatMap((child) => [child, ...all(child)])
const every = (tag: string) => all(page().body).filter((node) => node.nodeName === tag)
async function fire(target: FakeNode, type: string, value?: string) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    const event = { type, target, bubbles: true, button: 0, timeStamp: 0, defaultPrevented: false, preventDefault: () => {}, stopPropagation: () => {} }
    await act(async () => {
        if (value !== undefined) target.value = value
        for (const node of path) for (const item of [...node.listeners]) if (item.type === type && !item.capture) item.run(event)
    })
    await settle()
}
/** A press on a submit button sends its form in a browser. */
const submit = (name: string) => {
    expect(button(name).disabled).toBe(false)
    return fire(every("FORM")[0], "submit")
}
const day = (words: string) => every("LABEL").find((node) => node.textContent.startsWith(words))!.childNodes[0]

/* ---------- answers ---------- */

const DESK = "get /api/trainer/desk"
const link = (linkId: string, partnerAlias: string) => ({ linkId, partnerAlias, createdAt: "2026-12-01T03:00:00Z" })
const person = (linkId: string, name: string, over: object = {}) => ({ linkId, name, appliedOn: "2026-11-02", sameName: false, ledgerVersion: 1, ...over })
const lesson = (id: string, linkId: string, date: string, startTime: string, over: object = {}) => ({
    id,
    linkId,
    date,
    startTime,
    endTime: `${String(Number(startTime.slice(0, 2)) + 1).padStart(2, "0")}:00`,
    status: "CONFIRMED",
    version: 2,
    expired: false,
    outcome: null,
    seriesId: null,
    ...over,
})
const PAST = lesson("les-1", "link-a", "2026-12-28", "10:00")
const LESSONS = [PAST, lesson("les-2", "link-b", "2026-12-31", "19:00", { status: "PENDING" })]
const MEMBERS = [person("link-a", "하늘"), person("link-b", "바다")]
/** For whatever days were asked for, as the server does. */
const overview =
    (over: object = {}) =>
    ({ url }: { url?: string }) => {
        const asked = new URLSearchParams(url?.split("?")[1])
        const [from, to] = [asked.get("from")!, asked.get("to")!]
        return {
            today: "2026-12-29",
            from,
            to,
            ptEnabled: true,
            outcomesEnabled: true,
            members: MEMBERS,
            lessons: LESSONS.filter(({ date }) => date >= from && date <= to),
            pendingProposals: { count: 1, items: [LESSONS[1]] },
            missingOutcomes: { count: 1, items: [PAST] },
            ...over,
        }
    }

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: Date.UTC(2026, 11, 29, 1, 0) })
    resetServer()
    forgetRoster()
    for (const flag of ["PT", "PT_SESSIONS"]) vi.stubEnv(`NEXT_PUBLIC_TRAINER_${flag}_ENABLED`, "true")
    Object.assign(auth, { token: TOKEN, loginId: 1 })
    page().visibilityState = "visible"
    server["get /api/trainer/me"] = () => ({ role: "TRAINER", applicationStatus: "APPROVED" })
    server["get /api/trainer/links"] = () => [link("link-a", "하늘"), link("link-b", "바다")]
    server[DESK] = overview()
})
afterEach(async () => {
    await unmount()
    // Names and notes stay on screen: not in the browser's storage and not in a URL.
    expect([[...local.keys()], [...session.keys()]]).toEqual([["auth-storage"], []])
    for (const { url } of sent) expect(decodeURIComponent(url ?? "")).not.toMatch(/하늘|바다|무릎/)
    expect(vi.mocked(console.error).mock.calls).toEqual([])
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

describe("the week of all members", () => {
    const CARD = "바다, 2026년 12월 31일 (목) 19:00~20:00, 수락 대기, 회원 일정 열기"

    it("refuses a lesson of somebody who is not named, and keeps an unknown group unknown", () => {
        const answer = overview()({ url: "?from=2026-12-28&to=2027-01-03" })
        expect(() => parseOverview({ ...answer, lessons: [lesson("x", "link-z", "2026-12-28", "10:00")] })).toThrow(ContractError)
        expect(() => parseOverview({ ...answer, pendingProposals: { count: -1, items: [] } })).toThrow(ContractError)
        expect(parseOverview({ ...answer, missingOutcomes: null }).missingOutcomes).toBeNull()
    })

    it("shows Monday to Sunday, turns the week and opens the calendar of one member", async () => {
        server["get /api/trainer/pt/links/link-b/appointments"] = () => []
        await mount(<PtCalendarClient />)
        expect(sent.filter(({ url }) => url?.startsWith("/api/trainer/desk")).map(({ url }) => url)).toEqual(["/api/trainer/desk?from=2026-12-28&to=2027-01-03"])
        expect(text()).toContain("수락 대기 1건 · 결과 미입력 1건")
        expect(text()).toContain("수업 2건")
        expect(buttons(CARD)).toHaveLength(1)
        await press("다음 주")
        expect(sent.at(-1)?.url).toBe("/api/trainer/desk?from=2027-01-04&to=2027-01-10")
        expect(text()).toContain("이 주에는 잡힌 수업이 없어요")
        await press("이번 주")
        await press(CARD)
        expect(sent.some(({ url }) => url?.startsWith("/api/trainer/pt/links/link-b/"))).toBe(true)
        expect(sent.some(({ url }) => url?.startsWith("/api/trainer/pt/links/link-a/"))).toBe(false)
    })

    it("does not call an unknown number zero", async () => {
        server[DESK] = overview({ missingOutcomes: null })
        await mount(<PtCalendarClient />)
        expect(text()).toContain("결과 미입력 확인 안 됨")
        expect(text()).not.toContain("결과 미입력 0건")
    })

    it("tells two members of one name apart, and finds a member by name", async () => {
        const many = Array.from({ length: 4 }, (_, index) => person(`link-${index}`, `회원${index}`))
        server[DESK] = overview({ members: [person("link-a", "하늘", { sameName: true }), person("link-b", "하늘", { sameName: true, appliedOn: "2026-12-20" }), ...many] })
        await mount(<PtCalendarClient />)
        expect(text()).toContain("하늘 (11월 2일 신청)")
        expect(text()).toContain("하늘 (12월 20일 신청)")
        await typeInto("일정에서 회원 찾기", "12월 20")
        expect(text()).toContain("수업 1건")
        await typeInto("일정에서 회원 찾기", "없는 사람")
        expect(text()).toContain("이 주에는 찾는 회원의 수업이 없어요")
    })

    it.each([
        ["an older server", () => { throw status(404) }],
        ["lessons switched off", () => { throw status(503, { code: "DESK_PT_UNAVAILABLE" }) }],
        ["lessons off in the answer", overview({ ptEnabled: false, lessons: [], pendingProposals: null, missingOutcomes: null })],
    ])("leaves only the calendars of each member on %s", async (_name, answer) => {
        server[DESK] = answer
        await mount(<PtCalendarClient />)
        expect(text()).not.toContain("전체 일정")
        expect(buttons("하늘")).toHaveLength(1)
        expect(buttons("바다")).toHaveLength(1)
    })

    it("fails only in its own section, and shows no name while the tab is hidden", async () => {
        server[DESK] = inTurn(status(500), overview()({ url: "?from=2026-12-28&to=2027-01-03" }))
        await mount(<PtCalendarClient />)
        expect(text()).toContain("전체 일정을 불러오지 못했어요")
        expect(buttons("하늘")).toHaveLength(1)
        await press("전체 일정 다시 불러오기")
        expect(buttons(CARD)).toHaveLength(1)
        page().visibilityState = "hidden"
        await showTab()
        expect(text()).not.toMatch(/하늘|바다/)
        page().visibilityState = "visible"
        await showTab()
        expect(buttons(CARD)).toHaveLength(1)
    })
})

describe("a lesson without a result", () => {
    const SUMMARY = "get /api/trainer/pt/links/link-a/sessions/summary"
    const OUTCOME = "post /api/trainer/pt/links/link-a/sessions/appointments/les-1/outcome"
    const LABEL = "하늘, 2026년 12월 28일 (월) 10:00~11:00"
    const appointment = { id: "les-1", linkId: "link-a", date: "2026-12-28", startTime: "10:00", endTime: "11:00", status: "CONFIRMED", version: 2 }
    const summary = (over: object = {}) => ({
        version: 5,
        registered: 10,
        completed: 6,
        deducted: 6,
        remaining: 4,
        futureConfirmed: 0,
        weekConfirmed: 1,
        weekPending: 0,
        nextAppointment: null,
        unprocessed: [appointment],
        unprocessedCount: 1,
        ...over,
    })
    const done = () => summary({ version: 6, completed: 7, deducted: 7, remaining: 3, unprocessed: [], unprocessedCount: 0 })

    it("is settled one at a time after a question, and the week is read again", async () => {
        server[SUMMARY] = () => summary()
        server[OUTCOME] = done
        await mount(<PtCalendarClient />)
        expect(text()).toContain("결과 미입력 1건")
        await press(`${LABEL} 완료로 기록`)
        expect(countOf(OUTCOME)).toBe(0)
        const asked = countOf(DESK)
        server[DESK] = overview({ missingOutcomes: { count: 0, items: [] } })
        await press("완료로 기록하기", 2)
        expect(bodiesOf(OUTCOME)).toEqual([{ version: 5, requestId: expect.any(String), appointmentVersion: 2, outcome: "COMPLETED" }])
        expect(countOf(DESK)).toBeGreaterThan(asked)
        expect(text()).toContain("결과 미입력 0건")
        expect(buttons(`${LABEL} 완료로 기록`)).toHaveLength(0)
    })

    it("asks about a lost answer with the same request", async () => {
        server[SUMMARY] = () => summary()
        server[OUTCOME] = inTurn(timeout(), done())
        await mount(<PtCalendarClient />)
        await press(`${LABEL} 불참으로 기록`)
        await press("불참으로 기록하기")
        expect(text()).toContain("두 번 처리되지 않아요")
        await press("같은 요청으로 결과 확인")
        const bodies = bodiesOf(OUTCOME) as { requestId: string; outcome: string }[]
        expect(bodies).toHaveLength(2)
        expect(bodies[1]).toEqual(bodies[0])
        expect(bodies[0].outcome).toBe("NO_SHOW")
    })

    it("waits on the first screen of a trainer as well, and only with lessons switched on", async () => {
        const refuse = () => {
            throw status(404)
        }
        Object.assign(server, { "get /api/trainer/care": refuse, "get /api/trainer/invites": () => [], "get /api/routines/finals": () => ({ content: [], last: true }) })
        await mount(<TrainerClient />)
        expect(buttons(`${LABEL} 완료로 기록`)).toHaveLength(1)
        await unmount()
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "false")
        await mount(<TrainerClient />)
        expect(text()).not.toContain("결과 미입력")
    })
})

describe("weekly lessons", () => {
    const PREVIEW = "post /api/trainer/desk/links/link-a/series/preview"
    const BOOK = "post /api/trainer/desk/links/link-a/series"
    const plan = { startDate: "2026-12-29", weeks: 2, daysOfWeek: ["TUE"], startTime: "19:00", endTime: "20:00" }
    const free = { occurrences: [{ date: "2026-12-29", conflict: null }, { date: "2027-01-05", conflict: null }], conflictCount: 0 }
    const taken = { occurrences: [{ date: "2026-12-29", conflict: null }, { date: "2027-01-05", conflict: "OVERLAP" }], conflictCount: 1 }
    const booked = (...dates: string[]) => ({ seriesId: "ser-1", linkId: "link-a", lessons: dates.map((date, index) => ({ ...PAST, id: `new-${index}`, date, status: "PENDING" })) })
    const onBooked = vi.fn()

    async function open() {
        onBooked.mockReset()
        await mount(<SeriesBooking accountId={ME} linkId="link-a" name="하늘 회원" onBooked={onBooked} />)
        await press("반복 수업 잡기")
        await typeInto("기간", "2")
        await typeInto("시작 시각", "19:00")
    }

    it("says what is wrong with a plan before it is asked about", () => {
        const form = { startDate: "2026-12-29", weeks: "4", daysOfWeek: ["TUE" as const], startTime: "19:00", endTime: "20:00" }
        const why = (over: object) => planProblem({ ...form, ...over }, "2026-12-29")
        expect(why({})).toBeNull()
        expect(why({ startDate: "2026-12-28" })).toContain("오늘부터")
        expect(why({ startDate: "2027-07-01" })).toContain("180일")
        expect(why({ weeks: "13" })).toContain("12주까지")
        expect(why({ weeks: "0" })).toContain("1주부터")
        expect(why({ daysOfWeek: [] })).toContain("요일")
        expect(why({ weeks: "12", daysOfWeek: ["MON", "TUE", "WED", "THU"] })).toContain("36회까지")
        expect(why({ startTime: "" })).toContain("시각을 넣어")
        expect(why({ endTime: "19:00" })).toContain("늦어야")
    })

    it("shows the dates first, and proposes them all at once", async () => {
        server[PREVIEW] = () => free
        server[BOOK] = () => booked("2026-12-29", "2027-01-05")
        await open()
        await submit("날짜 확인하기")
        expect(bodiesOf(PREVIEW)).toEqual([{ requestId: expect.any(String), ...plan, skipDates: [] }])
        expect(countOf(BOOK)).toBe(0)
        await press("하늘 회원에게 2회 제안하기", 2)
        expect(bodiesOf(BOOK)).toEqual([{ requestId: expect.any(String), ...plan, skipDates: [] }])
        expect(text()).toContain("수업 2회를 제안했어요. 회원이 하나씩 수락해야 확정돼요")
        expect(onBooked).toHaveBeenCalledTimes(1)
    })

    it("lets the trainer leave out what is taken, and never drops a date by itself", async () => {
        server[PREVIEW] = () => taken
        server[BOOK] = () => booked("2026-12-29")
        await open()
        await submit("날짜 확인하기")
        expect(text()).toContain("2회 제안 · 잡을 수 없는 날 1일")
        expect(text()).toContain("이미 일정이 있음")
        expect(button("하늘 회원에게 2회 제안하기").disabled).toBe(true)
        await press("잡을 수 없는 날 빼기")
        await press("하늘 회원에게 1회 제안하기")
        expect(bodiesOf(BOOK)).toEqual([expect.objectContaining({ skipDates: ["2027-01-05"] })])
    })

    it("looks again when a date was taken in the meantime, and keeps what was left out", async () => {
        server[PREVIEW] = inTurn(free, taken)
        server[BOOK] = inTurn(status(409, { code: "DESK_SERIES_CONFLICT" }), booked("2027-01-05"))
        await open()
        await submit("날짜 확인하기")
        await fire(day("2026년 12월 29일"), "click")
        await press("하늘 회원에게 1회 제안하기")
        expect(countOf(PREVIEW)).toBe(2)
        expect(text()).toContain("그 사이 겹치는 일정이 생겨 하나도 잡지 않았어요")
        expect(text()).toContain("1회 제안 · 잡을 수 없는 날 1일")
        expect(onBooked).not.toHaveBeenCalled()
        expect(button("하늘 회원에게 1회 제안하기").disabled).toBe(true)
    })

    it("allows nothing but the same booking after a lost answer", async () => {
        server[PREVIEW] = () => free
        server[BOOK] = inTurn(timeout(), status(409, { code: "DESK_BUSY" }), booked("2026-12-29", "2027-01-05"))
        await open()
        await submit("날짜 확인하기")
        await press("하늘 회원에게 2회 제안하기")
        expect(text()).toContain("이미 제안됐을 수 있으니")
        expect(button("접기").disabled).toBe(true)
        await press("같은 요청으로 결과 확인")
        await press("같은 요청으로 결과 확인")
        const bodies = bodiesOf(BOOK)
        expect(bodies).toHaveLength(3)
        expect(bodies[1]).toEqual(bodies[0])
        expect(bodies[2]).toEqual(bodies[0])
        expect(text()).toContain("수업 2회를 제안했어요")
        expect(button("접기").disabled).toBe(false)
    })
})

describe("a routine sent straight to a member", () => {
    const SENT = "get /api/trainer/desk/links/link-a/deliveries"
    const SEND = "post /api/trainer/desk/links/link-a/deliveries"
    const delivery = (state = "PENDING", version = 1) => ({
        id: "del-1",
        linkId: "link-a",
        routineFinalId: "fin-1",
        status: state,
        version,
        exerciseCount: 5,
        totalEstimatedTime: 55,
        sentAt: "2026-12-29T00:30:00Z",
        decidedAt: null,
    })

    async function choose() {
        await mount(<SendRoutine accountId={ME} routineFinalId="fin-1" />)
        await fire(every("SELECT")[0], "change", "link-a")
    }

    it("goes to the chosen member once, waits for them, and can be taken back", async () => {
        server[SENT] = () => ({ deliveries: [] })
        server[SEND] = () => delivery()
        server["post /api/trainer/desk/links/link-a/deliveries/del-1/withdraw"] = () => delivery("WITHDRAWN", 2)
        await choose()
        expect(countOf(SEND)).toBe(0)
        await press("하늘 님에게 보내기", 2)
        expect(bodiesOf(SEND)).toEqual([{ requestId: expect.any(String), routineFinalId: "fin-1" }])
        expect(text()).toContain("회원이 확인하고 저장하면 회원 루틴에 들어가요")
        expect(text()).toContain("회원 확인 전")
        expect(button("하늘 님에게 보내기").disabled).toBe(true)
        await press("12월 29일 오전 9:30에 보낸 루틴 보내기 취소")
        expect(bodiesOf("post /api/trainer/desk/links/link-a/deliveries/del-1/withdraw")).toEqual([{ version: 1 }])
        expect(text()).toContain("보내기 취소함")
        expect(button("하늘 님에게 보내기").disabled).toBe(false)
    })

    it("repeats a lost sending under the same id", async () => {
        server[SENT] = () => ({ deliveries: [] })
        server[SEND] = inTurn(timeout(), delivery())
        await choose()
        await press("하늘 님에게 보내기")
        expect(text()).toContain("다시 눌러도 두 번 처리되지 않아요")
        await press("하늘 님에게 보내기")
        const bodies = bodiesOf(SEND)
        expect(bodies).toHaveLength(2)
        expect(bodies[1]).toEqual(bodies[0])
    })

    it("points to the invite code on a server without it", async () => {
        server[SENT] = () => {
            throw status(404)
        }
        await choose()
        expect(buttons("하늘 님에게 보내기")).toHaveLength(0)
        expect(sent.every(({ method }) => method === "get")).toBe(true)
    })
})

describe("a routine that a trainer sent", () => {
    const INBOX = "get /api/trainer/desk/links/link-t/deliveries/inbox"
    const ACCEPT = "post /api/trainer/desk/links/link-t/deliveries/del-1/accept"
    const NAME = "코치A 트레이너가 12월 29일 오전 9:30에 보낸 루틴"
    const block = { order: 1, exerciseId: "30", exerciseName: "벤치 프레스", primaryMuscles: ["chest"], prescription: [{ setIndex: 1, setType: "working", targetReps: 8, targetRestSec: 90 }] }
    const received = { deliveries: [{ id: "del-1", linkId: "link-t", version: 1, sentAt: "2026-12-29T00:30:00Z", totalEstimatedTime: 55, routineBlocks: [block] }] }

    beforeEach(() => {
        server["get /api/trainer/links"] = () => [link("link-t", "코치A")]
        server[INBOX] = () => received
    })

    it("is saved only after the member pressed save, and once", async () => {
        server[ACCEPT] = () => ({ deliveryId: "del-1", routine: { routineFinalId: "mine-1", finalRoutinePayload: { summaryTitle: "상체", routineBlocks: [block] } } })
        await mount(<RoutineInbox accountId={ME} />)
        expect(text()).toContain("벤치 프레스")
        await press(`${NAME} 저장하기`)
        expect(countOf(ACCEPT)).toBe(0)
        expect(text()).toContain("무게는 들어 있지 않아요")
        await press("루틴 저장하기", 2)
        expect(bodiesOf(ACCEPT)).toEqual([{ version: 1 }])
        expect(text()).toContain("내 루틴에 저장했어요. 무게는 비어 있으니")
        expect(buttons(`${NAME} 저장하기`)).toHaveLength(0)
    })

    it("can be refused, and says when the trainer took it back", async () => {
        const DECLINE = "post /api/trainer/desk/links/link-t/deliveries/del-1/decline"
        server[DECLINE] = inTurn(status(404, { code: "DESK_NOT_FOUND" }), "")
        await mount(<RoutineInbox accountId={ME} />)
        await press(`${NAME} 받지 않기`)
        expect(text()).toContain("트레이너가 보내기를 취소했거나 연결이 끝난 루틴이에요")
        expect(countOf(INBOX)).toBe(2)
        await press(`${NAME} 받지 않기`)
        expect(text()).toContain("이 루틴을 받지 않았어요")
    })

    it("takes no room while there is none, and says so when it cannot know", async () => {
        server[INBOX] = () => ({ deliveries: [] })
        await mount(<RoutineInbox accountId={ME} />)
        expect(text()).toBe("")
        await unmount()
        server[INBOX] = () => {
            throw status(404)
        }
        await mount(<RoutineInbox accountId={ME} />)
        expect(text()).toBe("")
        await unmount()
        server[INBOX] = () => {
            throw status(500)
        }
        await mount(<RoutineInbox accountId={ME} />)
        expect(text()).toContain("트레이너가 보낸 루틴이 있는지 확인하지 못했어요")
    })
})

describe("private notes", () => {
    const NOTES = "get /api/trainer/desk/links/link-a/notes"
    const ADD = "post /api/trainer/desk/links/link-a/notes"
    const note = (over: object = {}) => ({ id: "note-1", body: "무릎 각도 확인", version: 1, createdAt: "2026-12-29T00:30:00Z", updatedAt: "2026-12-29T00:30:00Z", ...over })
    const WHEN = "12월 29일 오전 9:30"

    beforeEach(() => {
        server[NOTES] = () => ({ notes: [note()] })
    })
    const open = async () => {
        await mount(<MemberNotes accountId={ME} linkId="link-a" name="하늘" />)
        expect(sent).toHaveLength(0)
        await press("하늘, 메모 보기")
    }

    it("are read only when opened, and a lost note is not written twice", async () => {
        server[ADD] = inTurn(timeout(), note({ id: "note-2", body: "무릎 보호대" }))
        await open()
        expect(text()).toContain("무릎 각도 확인")
        expect(text()).toContain("나만 볼 수 있어요")
        await typeInto("새 메모", "  무릎 보호대  ")
        await submit("메모 저장")
        expect(text()).toContain("다시 눌러도 두 번 처리되지 않아요")
        await submit("메모 저장")
        const bodies = bodiesOf(ADD) as { requestId: string; body: string }[]
        expect(bodies).toHaveLength(2)
        expect(bodies[1]).toEqual(bodies[0])
        expect(bodies[0].body).toBe("무릎 보호대")
        expect(text()).toContain("무릎 보호대")
        await press("하늘, 메모 닫기")
        expect(text()).not.toContain("무릎")
    })

    it("are changed on the version that was read, and deleted only after a second press", async () => {
        const EDIT = "put /api/trainer/desk/links/link-a/notes/note-1"
        const DELETE = "delete /api/trainer/desk/links/link-a/notes/note-1"
        server[EDIT] = inTurn(status(409, { code: "DESK_CONFLICT" }), note({ body: "무릎 괜찮음", version: 3 }))
        server[DELETE] = () => ""
        await open()
        await press(`${WHEN} 메모 고치기`)
        await typeInto("메모 고치기", "무릎 괜찮음")
        server[NOTES] = () => ({ notes: [note({ version: 2 })] })
        await submit("메모 저장")
        expect(text()).toContain("그 사이 내용이 바뀌었어요")
        await submit("메모 저장")
        expect(bodiesOf(EDIT)).toEqual([{ version: 1, body: "무릎 괜찮음" }, { version: 2, body: "무릎 괜찮음" }])

        await press(`${WHEN} 메모 지우기`)
        expect(countOf(DELETE)).toBe(0)
        await press("메모 지우기")
        expect(sent.at(-1)?.url).toBe("/api/trainer/desk/links/link-a/notes/note-1?version=3")
        expect(text()).not.toContain("무릎 괜찮음")
    })
})

describe("the tabs of a trainer", () => {
    const tabs = () => every("A").map((node) => [node.textContent, node.getAttribute("href"), node.getAttribute("aria-current")])

    it("name the three daily screens and mark the one that is open", async () => {
        await mount(<TrainerTabs current="members" />)
        expect(tabs().slice(0, 3)).toEqual([
            ["오늘", "/trainer", null],
            ["회원", "/trainer/members", "page"],
            ["일정", "/pt-calendar", null],
        ])
        expect(button("더보기").getAttribute("aria-expanded")).toBe("false")
        await press("더보기")
        // The name stays, because the state is already said by aria-expanded.
        expect(button("더보기").getAttribute("aria-expanded")).toBe("true")
        // Nothing is offered twice.
        const hrefs = tabs().map(([, href]) => href)
        expect(new Set(hrefs).size).toBe(hrefs.length)
        expect(hrefs).not.toContain("#send-routine")
    })

    it.each([
        ["weight", "무게 처방", "/trainer/weight"],
        ["shares", "기록 공유", "/trainer/shares"],
    ] as const)("mark %s under 더보기 as the open screen, and nothing else", async (current, label, href) => {
        await mount(<TrainerTabs current={current} />)
        expect(tabs().filter(([, , page]) => page === "page")).toEqual([[label, href, "page"]])
    })

    it("leave the schedule out without lessons, and lead to sending a routine from the first screen", async () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "false")
        await mount(<TrainerTabs current="today" />)
        expect(tabs().map(([label]) => label)).not.toContain("일정")
        expect(tabs().map(([, href]) => href)).toContain("#send-routine")
    })
})
