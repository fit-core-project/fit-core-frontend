import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TrainerLink } from "@/app/trainer/contract"
import { readNames } from "@/app/trainer/help/helpNames"
import { createHelpSession, type HelpSession, POLL_MS } from "@/app/trainer/help/helpSession"
import AxiosController from "@/lib/axios/AxiosController"

/*
 * Counters, nouns and verbs that have the shape of a name, the names that have the shape of those, and what a question
 * goes on with after it was stopped to ask who is meant. The session is the real one, only the HTTP client is a stand-in.
 * All data is synthetic.
 */
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: {} }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))

const http = AxiosController as unknown as Record<"get" | "post", ReturnType<typeof vi.fn>>

const ME = "me@example.invalid"
const OTHER = "other@example.invalid"
const ASK = "/api/trainer/help/ask"
const link = (linkId: string, partnerAlias: string, createdAt = "2026-12-01T01:00:00.000Z"): TrainerLink => ({ linkId, partnerAlias, createdAt })
const SKY = link("link-sky", "하늘")
const SEA = link("link-sea", "바다", "2026-12-20T01:00:00.000Z")

/** Typed by trainers, and stopped before to ask who is meant. */
const LESSON_LENGTH = "그날 수업 길이는 1시간 꽉 채우나?"
const NOT_CONFIRMED = "그럼 그 일정은 아직 컨펌 전인가"
const STOPPED = [
    "다음쥬 오전 PT 예약 한건만 시작이랑 종료 시간 부탁",
    "pt 잔여분 한장 이한가? 재등록 전화하기전에 확인해바",
    "담주 잡힌 피티는 몇시까지고 PT 잔여분이 몇 장인지도",
    LESSON_LENGTH,
    NOT_CONFIRMED,
]

describe("ordinary words in the shape of a name", () => {
    const roster = ["하늘", "바다", "김지수", "헬스왕"].map((alias, index) => link(`member-${index}`, alias))

    it.each([
        ...STOPPED,
        "승인 전인가 지금",
        "이건 확정 전인가 아직",
        "신청 전인가요 아직도?",
        // One of something.
        "오늘 예약 한건도 없어?",
        "한장만 남은 거야?",
        "수업 한건만 이번 주에 있어?",
        // A counter after its number.
        "PT 잔여가 몇 주인지 알려 줘",
        "수강권은 몇 장이나 남았어?",
        "남은 게 세 장정도야?",
        "이건 3회 이한가요?",
        // Before and next week.
        "내일 수업 전인가요?",
        "지금이 시작 1시간 전인가?",
        "수업 시작하기 전인지 알려 줘",
        "다음 주인지 확인해 줘",
        // Verbs at the end of a question.
        "이번 시간에 다 배우나요?",
        "내일은 몇 시에 오시나?",
        "목표 횟수를 다 채우나, 아니면 남나?",
    ])("%s goes out as it is", (text) => expect(readNames(text, roster)).toMatchObject({ text, named: false, guesses: [] }))

    it.each<[string, string]>([
        ["한건우 PT 몇 회야?", "회원 PT 몇 회야?"],
        ["한명은 이번 달 며칠 왔어?", "회원 이번 달 며칠 왔어?"],
        ["예약 한주은 확정이야?", "예약 회원 확정이야?"],
        ["한시은 출석은?", "회원 출석은?"],
        ["장인지 PT 몇 회야?", "회원 PT 몇 회야?"],
        ["PT 3 장인지 출석은?", "PT 3 회원 출석은?"],
        ["주인지 이번 달 출석은?", "회원 이번 달 출석은?"],
        ["다음 주인지 PT 몇 시야?", "다음 회원 PT 몇 시야?"],
        ["전인지 PT 몇 회야?", "회원 PT 몇 회야?"],
        ["오늘 수업 전인지 몇 시야?", "오늘 수업 회원 몇 시야?"],
        // Can be read both ways, so it stops.
        ["수업 전인지 확인해 줘", "수업 회원 확인해 줘"],
        ["예약하기 전인지 출석은?", "예약하기 회원 출석은?"],
        ["이한가 PT 몇 회야?", "회원 PT 몇 회야?"],
        ["오늘 온 사람 이한가?", "오늘 온 사람 회원?"],
        ["3회 이한지 맞아?", "3회 회원 맞아?"],
        ["10회 이윤지 맞아?", "10회 회원 맞아?"],
        ["오늘 유진가 맞아?", "오늘 회원 맞아?"],
        ["채우나 출석은?", "회원 출석은?"],
        ["채우나?", "회원?"],
        ["오늘 정하나 왔어?", "오늘 회원 왔어?"],
        ["오늘은 강하나?", "오늘은 회원?"],
        ["이한나 이번 달 출석은?", "회원 이번 달 출석은?"],
        ["다음 PT는 김유나?", "다음 PT는 회원?"],
        // A title makes a name of all of them.
        ["전인지 회원 출석은?", "회원 출석은?"],
        ["내일 수업 채우나님?", "내일 수업 회원님?"],
        ["몇 장인지 회원 맞아?", "몇 회원 맞아?"],
        // Only the name goes, not the counter next to it.
        ["박영희 PT 잔여분이 몇 장인지도", "회원 PT 잔여분이 몇 장인지도"],
    ])("but %s still names somebody and goes out as %s at most", (text, expected) =>
        expect(readNames(text, roster)).toMatchObject({ text: expected, named: true, several: false, same: [] }),
    )

    it.each<[string, string]>([
        ["김채우", "오늘은 한 시간 다 채우나?"],
        ["전인지", "수업 시작하기 전인지 알려 줘"],
        ["전인가", NOT_CONFIRMED],
        ["장인지", "PT 잔여분이 몇 장인지도"],
        ["한건만", STOPPED[0]],
    ])("never hides the linked member %s: %s", (alias, text) => {
        const member = link("link-named", alias)
        const names = readNames(text, [SEA, member])
        expect(names).toMatchObject({ named: true, same: [member], guesses: [] })
        expect(names.text).not.toContain(alias.slice(-2))
    })
})

const answer = (over: object = {}) => ({
    answer: "이번 달에 6회 왔어요.",
    topic: "ATTENDANCE",
    period: "THIS_MONTH",
    mode: "LOCAL",
    sources: [],
    rows: [],
    suggestions: [],
    ...over,
})
const CONTEXT = { topic: "ATTENDANCE", period: "THIS_MONTH" }

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
let server: { links: unknown; ask: unknown }
let account: string
let page: EventTarget & { visibilityState: string }
let stop: (() => void) | undefined

async function reply(value: unknown): Promise<unknown> {
    const result = await value
    if (typeof result === "number") throw Object.assign(new Error("http"), { response: { status: result } })
    return result
}
const flush = () => vi.advanceTimersByTimeAsync(0)
const poll = () => vi.advanceTimersByTimeAsync(POLL_MS)
const turnTab = (visibilityState: "visible" | "hidden") => {
    page.visibilityState = visibilityState
    page.dispatchEvent(new Event("visibilitychange"))
}
const sent = () => http.post.mock.calls.filter(([url]) => url === ASK).map(([, body]) => body)
const kinds = (session: HelpSession) => session.getState().turns.map((turn) => turn.reply.kind)
const lastId = (session: HelpSession) => session.getState().turns.at(-1)!.id

beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 29, 1, 0) }) // Tuesday, 10:00 in Korea
    vi.resetAllMocks()
    for (const flag of ["TRAINER", "TRAINER_PT", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    account = ME
    const token = () => JSON.stringify({ state: { token: `${encode({ alg: "none" })}.${encode({ sub: account })}.sig` } })
    page = Object.assign(new EventTarget(), { visibilityState: "visible" })
    const localStorage = { getItem: (key: string) => (key === "auth-storage" ? token() : null) }
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage, location: { hash: "", search: "" } }))
    vi.stubGlobal("document", page)
    server = { links: [SKY, SEA], ask: answer() }
    http.get.mockImplementation((url: string) =>
        reply(url === "/api/trainer/me" ? { role: "TRAINER", applicationStatus: "APPROVED" } : url === "/api/trainer/links" ? server.links : []),
    )
    http.post.mockImplementation((url: string) => reply(url === ASK ? server.ask : 403))
})
afterEach(() => {
    stop?.()
    stop = undefined
    // In every test: no name leaves, whoever is asked about.
    expect(JSON.stringify(sent().map(({ question }) => question))).not.toMatch(/하늘|바다|새벽|박영희|이도현/)
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

async function open(opened: string | null = null, accountId = ME): Promise<HelpSession> {
    const session = createHelpSession(accountId, opened)
    stop = session.start()
    await flush()
    return session
}
async function ask(session: HelpSession, text: string) {
    session.ask(text)
    await flush()
}
/** An answer about 하늘, and then a question that was stopped because of what looks like a name in it. */
async function stoppedAt(text: string): Promise<HelpSession> {
    const session = await open(SKY.linkId)
    await ask(session, "이번 달 출석은?")
    await ask(session, text)
    expect([kinds(session), session.getState().followUp]).toEqual([["coach", "who"], null])
    expect(sent()).toHaveLength(1)
    return session
}

describe("the questions that were stopped before", () => {
    it.each(STOPPED)("%s is sent once per press, about whoever is selected", async (question) => {
        const session = await open()
        await ask(session, question)
        session.pickMember(SKY.linkId)
        await ask(session, question)
        expect(sent()).toEqual([
            { question, linkId: null },
            { question, linkId: SKY.linkId },
        ])
        expect(kinds(session)).toEqual(["coach", "coach"])
    })

    it("follow up on the answer before them, about the same member", async () => {
        server.ask = answer({ topic: "AGENDA", period: "NEXT_WEEK" })
        const session = await open(SKY.linkId)
        for (const text of ["다음 주 PT 일정 알려 줘", LESSON_LENGTH, NOT_CONFIRMED]) await ask(session, text)
        const context = { topic: "AGENDA", period: "NEXT_WEEK" }
        expect(sent().slice(1)).toEqual([
            { question: LESSON_LENGTH, linkId: SKY.linkId, context },
            { question: NOT_CONFIRMED, linkId: SKY.linkId, context, history: [context, context] },
        ])
    })
})

describe("a stopped question goes on where it was stopped", () => {
    const DRAFT = "박영희 결석 횟수는?"
    const CORRECTED = "결석 횟수는?"

    it.each(["박영희 지난달은?", "김하늘 지난달은?", "박영희 회원 지난달은?"])("when the selected member is picked for %s", async (text) => {
        const session = await stoppedAt(text)
        const id = lastId(session)
        session.askAbout(SKY.linkId, id)
        session.askAbout(SKY.linkId, id)
        await flush()
        expect(sent().slice(1)).toEqual([{ question: "회원 지난달은?", linkId: SKY.linkId, context: CONTEXT }])
        expect(kinds(session)).toEqual(["coach", "coach"])
    })

    it("when it is typed again without the word, also after checks that changed nothing", async () => {
        const session = await stoppedAt(DRAFT)
        await poll()
        await poll()
        await ask(session, CORRECTED)
        expect(sent()[1]).toEqual({ question: CORRECTED, linkId: SKY.linkId, context: CONTEXT })
        expect(session.getState().member).toMatchObject({ linkId: SKY.linkId })
    })

    it("when it was stopped twice", async () => {
        const session = await stoppedAt(DRAFT)
        await ask(session, "박영희 결석 횟수는 같아?")
        expect(kinds(session)).toEqual(["coach", "who", "who"])
        await ask(session, "결석 횟수는 같아?")
        expect(sent()[1]).toEqual({ question: "결석 횟수는 같아?", linkId: SKY.linkId, context: CONTEXT })
    })

    it("and still does when it has to be asked again after a failure", async () => {
        const session = await stoppedAt(DRAFT)
        server.ask = 503
        session.askAbout(SKY.linkId, lastId(session))
        await flush()
        session.retry(lastId(session))
        await flush()
        expect(sent()).toHaveLength(3)
        expect(sent()[1]).toMatchObject({ context: CONTEXT })
        expect(sent()[2]).toEqual(sent()[1])
    })

    it.each<[string, string, string]>([
        ["another question", "박영희 출석은?", "그럼 지난달은?"],
        ["another question about the same time", "박영희 지난달은?", "그럼 지난달은?"],
        ["another topic", DRAFT, "PT 몇 회 남았어?"],
        ["one that named a linked member", "바다 결석 횟수는?", CORRECTED],
        ["one that named somebody with a title", "박영희 회원 결석 횟수는?", CORRECTED],
        ["one that named two", "박영희랑 이도현 결석 횟수는?", CORRECTED],
    ])("but not with %s: %s, then %s", async (_name, first, next) => {
        const session = await stoppedAt(first)
        await ask(session, next)
        expect(sent()[1]).toEqual({ question: next, linkId: SKY.linkId })
    })

    it.each<[string, string, string]>([
        ["another member is picked", "박영희 지난달은?", SEA.linkId],
        ["it named another linked member", "바다 지난달은?", SKY.linkId],
    ])("but not when %s", async (_name, text, linkId) => {
        const session = await stoppedAt(text)
        session.askAbout(linkId, lastId(session))
        await flush()
        expect(sent()[1]).toEqual({ question: "회원 지난달은?", linkId })
        expect(session.getState().member).toMatchObject({ linkId })
    })

    it("but not when it named two, also if the selected member is one of them", async () => {
        const session = await stoppedAt("하늘이랑 박영희 지난달은?")
        session.askAbout(SKY.linkId, lastId(session))
        await flush()
        expect(sent()[1]).toEqual({ question: "회원이랑 회원 지난달은?", linkId: SKY.linkId })
    })

    it("but not from an answer about nobody to the first member that is picked", async () => {
        const session = await open()
        await ask(session, "오늘 PT 일정 알려 줘")
        await ask(session, "박영희 내일은?")
        session.askAbout(SKY.linkId, lastId(session))
        await flush()
        expect(sent()[1]).toEqual({ question: "회원 내일은?", linkId: SKY.linkId })
    })

    it("but not once another question was answered after it", async () => {
        const session = await stoppedAt("박영희 지난달은?")
        const id = lastId(session)
        server.ask = answer({ mode: "CLARIFY", topic: "UNKNOWN" })
        await ask(session, "음")
        session.askAbout(SKY.linkId, id)
        await flush()
        expect(sent()[2]).toEqual({ question: "회원 지난달은?", linkId: SKY.linkId })
    })

    /** `linkId`: who is still selected after it. */
    it.each<[string, string | null, (session: HelpSession) => unknown]>([
        ["the answer had to leave during a new check", SKY.linkId, async (session) => (session.recheck(), await flush())],
        ["the trainer started a new topic", SKY.linkId, (session) => session.dropFollowUp()],
        ["another member left", SKY.linkId, async () => ((server.links = [SKY]), await poll())],
        ["somebody with that name joined", SKY.linkId, async () => ((server.links = [SKY, SEA, link("link-new", "박영희")]), await poll())],
        ["the link ended", null, async () => ((server.links = [SEA]), await poll())],
        ["the link began again under the same id", null, async () => ((server.links = [{ ...SKY, createdAt: "2026-12-29T00:30:00.000Z" }, SEA]), await poll())],
        ["the member was renamed", null, async () => ((server.links = [{ ...SKY, partnerAlias: "새벽" }, SEA]), await poll())],
        ["the tab was hidden", null, async () => (turnTab("hidden"), turnTab("visible"), await flush())],
        [
            "a check failed",
            null,
            async (session) => {
                server.links = 503
                await poll()
                await ask(session, CORRECTED)
                expect(sent()).toHaveLength(1)
                server.links = [SKY, SEA]
                session.recheck()
                await flush()
            },
        ],
        ["the member was let go", null, (session) => session.leaveMember()],
        ["the conversation was cleared", null, (session) => session.clear()],
        ["the screen was closed and opened again", null, async (session) => (stop?.(), (stop = session.start()), await flush())],
    ])("but not after %s", async (_name, linkId, change) => {
        const session = await stoppedAt(DRAFT)
        await change(session)
        expect(session.getState().member?.linkId ?? null).toBe(linkId)
        await ask(session, CORRECTED)
        expect(sent().slice(1)).toEqual([{ question: CORRECTED, linkId }])
    })

    it("and never for another account", async () => {
        const session = await stoppedAt(DRAFT)
        const id = lastId(session)
        account = OTHER
        window.dispatchEvent(Object.assign(new Event("storage"), { key: "auth-storage" }))
        expect(session.getState()).toMatchObject({ access: "failed", accessError: "session", links: null, member: null, turns: [], followUp: null })
        session.askAbout(SKY.linkId, id)
        await ask(session, CORRECTED)
        expect(sent()).toHaveLength(1)

        stop?.()
        server.links = [SEA]
        const next = await open(null, OTHER)
        await ask(next, CORRECTED)
        expect(sent().slice(1)).toEqual([{ question: CORRECTED, linkId: null }])
    })
})
