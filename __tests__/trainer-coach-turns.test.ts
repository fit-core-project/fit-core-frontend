import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ContractError, type TrainerLink } from "@/app/trainer/contract"
import helpApi, { type CoachQuestion } from "@/app/trainer/help/helpApi"
import { contextOf, isCompound, MAX_QUESTION_LENGTH, parseCoachAnswer } from "@/app/trainer/help/helpContract"
import { createHelpSession, type HelpSession, POLL_MS } from "@/app/trainer/help/helpSession"
import AxiosController from "@/lib/axios/AxiosController"

/*
 * Several turns about one member, and answers in parts. An outside model may read what is sent, so this checks the whole
 * body: the question without what identifies somebody, the link, and two codes of the last answer. The session and the API
 * client are the real ones, only the HTTP client is a stand-in. All data is synthetic.
 */
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))

const http = AxiosController as unknown as Record<"get" | "post", ReturnType<typeof vi.fn>>

const ME = "me@example.invalid"
const OTHER = "other@example.invalid"
const ASK = "/api/trainer/help/ask"
const link = (linkId: string, partnerAlias: string, createdAt = "2026-12-01T01:00:00.000Z"): TrainerLink => ({ linkId, partnerAlias, createdAt })
const SKY = link("link-sky", "하늘")
const SEA = link("link-sea", "바다", "2026-12-20T01:00:00.000Z")

const answer = (over: object = {}) => ({
    answer: "이번 달에 6회 왔어요.",
    topic: "ATTENDANCE",
    period: "THIS_MONTH",
    mode: "LOCAL",
    sources: [{ title: "PT 캘린더", path: "/pt-calendar" }],
    rows: [{ label: "출석", value: "6회" }],
    suggestions: [],
    ...over,
})
const BENCH = answer({ answer: "80kg까지 늘었어요.", topic: "BENCH_TREND", period: "LAST_3_MONTHS", mode: "AI", rows: [{ label: "벤치", value: "80kg" }] })
const CLARIFY = answer({ answer: "어느 기간인지 알려 주세요.", mode: "CLARIFY", sources: [], rows: [] })
const OUTSIDE = answer({ answer: "그 내용은 답할 수 없어요.", topic: "UNKNOWN", mode: "AI", sources: [], rows: [] })
const GUIDE = answer({ answer: "회원 관리에서 해요.", topic: "GUIDE", period: "TODAY", mode: "GUIDE", sources: [], rows: [] })
const TIMEOUT = Object.assign(new Error("timeout"), { code: "ECONNABORTED" })

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
let server: { me: unknown; links: unknown; ask: unknown }
let account: string
let page: EventTarget & { visibilityState: string }
let stop: (() => void) | undefined

/** A value, an error to throw, or an HTTP status to fail with. */
async function reply(value: unknown): Promise<unknown> {
    if (typeof value === "number") throw Object.assign(new Error("http"), { response: { status: value } })
    if (value instanceof Error) throw value
    return value
}
const flush = () => vi.advanceTimersByTimeAsync(0)
const poll = () => vi.advanceTimersByTimeAsync(POLL_MS)
async function leaveTabAndReturn() {
    for (const visibilityState of ["hidden", "visible"]) {
        page.visibilityState = visibilityState
        page.dispatchEvent(new Event("visibilitychange"))
    }
    await flush()
}

beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 29, 1, 0) }) // Tuesday, 10:00 in Korea
    vi.resetAllMocks()
    for (const flag of ["TRAINER", "TRAINER_PT", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    account = ME
    const login = () => JSON.stringify({ state: { token: `${encode({ alg: "none" })}.${encode({ sub: account })}.sig` } })
    page = Object.assign(new EventTarget(), { visibilityState: "visible" })
    const localStorage = { getItem: (key: string) => (key === "auth-storage" ? login() : null) }
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage, location: { hash: "", search: "" } }))
    vi.stubGlobal("document", page)
    server = { me: { role: "TRAINER", applicationStatus: "APPROVED" }, links: [SKY, SEA], ask: answer() }
    http.get.mockImplementation((url: string) => reply(url === "/api/trainer/me" ? server.me : url === "/api/trainer/links" ? server.links : []))
    http.post.mockImplementation((url: string) => reply(url === ASK ? server.ask : 403))
})
afterEach(() => {
    stop?.()
    stop = undefined
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

async function open(opened: string | null = SKY.linkId): Promise<HelpSession> {
    const session = createHelpSession(ME, opened)
    stop = session.start()
    await flush()
    return session
}
async function ask(session: HelpSession, text: string, result: unknown = answer()) {
    server.ask = result
    session.ask(text)
    await flush()
}
const sent = () => http.post.mock.calls.filter(([url]) => url === ASK).map(([, body]) => body)
const kinds = (session: HelpSession) => session.getState().turns.map((turn) => turn.reply.kind)
const lastId = (session: HelpSession) => session.getState().turns.at(-1)!.id

describe("an answer in parts", () => {
    it("keeps each with its own topic, period, mode, figures and sources", () => {
        const parsed = parseCoachAnswer(answer({ parts: [answer({ suggestions: ["지난달은?"] }), BENCH, CLARIFY] }))
        expect(parsed.parts).toEqual([
            {
                text: "이번 달에 6회 왔어요.",
                topic: "ATTENDANCE",
                period: "THIS_MONTH",
                mode: "LOCAL",
                sources: [{ title: "PT 캘린더", path: "/pt-calendar" }],
                rows: [{ label: "출석", value: "6회" }],
                suggestions: ["지난달은?"],
            },
            expect.objectContaining({ text: "80kg까지 늘었어요.", topic: "BENCH_TREND", period: "LAST_3_MONTHS", mode: "AI", rows: [{ label: "벤치", value: "80kg" }] }),
            expect.objectContaining({ mode: "CLARIFY", rows: [], sources: [] }),
        ])
    })

    it("has no parts inside a part, and no field outside the contract", () => {
        const parsed = parseCoachAnswer(answer({ parts: [answer({ parts: [BENCH], memberName: "SECRET" })] }))
        expect(parsed.parts).toHaveLength(1)
        expect(parsed.parts![0]).not.toHaveProperty("parts")
        expect(JSON.stringify(parsed)).not.toMatch(/SECRET|80kg/)
    })

    it.each([undefined, null, []])("is the answer as before when the server sends %j", (parts) => {
        const parsed = parseCoachAnswer(answer({ parts }))
        expect(parsed).toStrictEqual(parseCoachAnswer(answer()))
        expect(parsed).not.toHaveProperty("parts")
    })

    it.each<[string, unknown]>([
        ["too many separate results", Array(4).fill(answer())],
        ["parts that are no list", { 0: answer() }],
        ["a part that is nothing", [answer(), null]],
        ["a part without text", [answer(), answer({ answer: " " })]],
        ["a topic outside the contract", [answer({ topic: "INJURY" })]],
        ["a mode outside the contract", [answer({ mode: "GUESS" })]],
        ["a value without its label", [answer({ rows: [{ value: "7회" }] })]],
    ])("is refused as a whole for %s", (_name, parts) => {
        expect(() => parseCoachAnswer(answer({ parts }))).toThrow(ContractError)
    })

    it("names no period for the one part whose period is unknown", () => {
        const parsed = parseCoachAnswer(answer({ parts: [answer({ period: "LAST_YEAR" }), BENCH] }))
        expect(parsed.parts!.map(({ period }) => period)).toEqual([null, "LAST_3_MONTHS"])
    })

    it("is about several things only with more than one part, or with paragraphs", () => {
        const compound = (over: object) => isCompound(parseCoachAnswer(answer(over)))
        expect([compound({ parts: [BENCH] }), compound({ parts: [answer(), BENCH] }), compound({ answer: "하나\n\n둘" })]).toEqual([false, true, true])
    })

    it.each<[string, object[], object | null]>([
        ["the last part", [answer(), BENCH], { topic: "BENCH_TREND", period: "LAST_3_MONTHS" }],
        ["the last one that found something", [answer(), CLARIFY, OUTSIDE], { topic: "ATTENDANCE", period: "THIS_MONTH" }],
        ["nothing, if none did", [CLARIFY, OUTSIDE], null],
    ])("is followed up on by %s", (_name, parts, context) => {
        expect(contextOf(parseCoachAnswer(answer({ parts })))).toEqual(context)
    })

    it("leaves with the tab when any part is about a member, also under a guide", async () => {
        const session = await open()
        await ask(session, "승인은 어디서 해?", { ...GUIDE, parts: [answer()] })
        expect(kinds(session)).toEqual(["coach"])
        await leaveTabAndReturn()
        expect(session.getState()).toMatchObject({ turns: [], cleared: true, followUp: null })
    })

    it("stays without the typed words when all of it is one guide", async () => {
        const session = await open(null)
        await ask(session, "승인은 어디서 해?", { ...GUIDE, parts: [GUIDE] })
        await leaveTabAndReturn()
        expect(session.getState().turns).toMatchObject([{ question: null, sent: null, reply: { kind: "coach" } }])
    })
})

describe("several turns about one member", () => {
    const BASE = { linkId: SKY.linkId }
    const CONTEXT = { topic: "ATTENDANCE", period: "THIS_MONTH" }
    const BENCH_CONTEXT = { topic: "BENCH_TREND", period: "LAST_3_MONTHS" }

    it("send two codes of each answer before, and nothing else that was said", async () => {
        const session = await open()
        await ask(session, "이번 달 출석은?")
        await ask(session, "그럼 지난달은?", answer({ period: "LAST_MONTH", parts: [answer({ period: "LAST_MONTH" }), BENCH] }))
        await ask(session, "지난달은?")
        expect(sent()).toEqual([
            { ...BASE, question: "이번 달 출석은?" },
            // One answer is the context alone. The history would only say it again.
            { ...BASE, question: "그럼 지난달은?", context: CONTEXT },
            { ...BASE, question: "지난달은?", context: BENCH_CONTEXT, history: [CONTEXT, BENCH_CONTEXT] },
        ])
        expect(JSON.stringify(sent())).not.toMatch(/6회|80kg|왔어요|캘린더|하늘|example/)
    })

    it("send the last three confirmed answers, oldest first", async () => {
        const session = await open()
        for (const period of ["TODAY", "THIS_WEEK", "THIS_MONTH", "LAST_MONTH"]) {
            await ask(session, "지난달은?", answer({ period }))
        }
        await ask(session, "지난달은?")
        const history = ["THIS_WEEK", "THIS_MONTH", "LAST_MONTH"].map((period) => ({ topic: "ATTENDANCE", period }))
        expect(sent().at(-1)).toEqual({ ...BASE, question: "지난달은?", context: history[2], history })
    })

    it("have no history while nobody is selected, and take none of it along to a member", async () => {
        const session = await open(null)
        await ask(session, "승인은 어디서 해?", GUIDE)
        await ask(session, "승인은 어디서 해?", GUIDE)
        await ask(session, "승인은 어디서 해?", GUIDE)
        expect(sent()[2]).toEqual({ question: "승인은 어디서 해?", linkId: null, context: { topic: "GUIDE", period: "TODAY" } })
        session.pickMember(SKY.linkId)
        await ask(session, "이번 달 출석은?")
        await ask(session, "지난달은?")
        expect(sent().slice(3)).toEqual([
            { ...BASE, question: "이번 달 출석은?" },
            { ...BASE, question: "지난달은?", context: CONTEXT },
        ])
    })

    it.each<[string, object]>([
        ["asked back", CLARIFY],
        ["had no answer to that", OUTSIDE],
        ["named no known period", answer({ period: "LAST_YEAR" })],
    ])("discard previous topic and history after an answer that %s", async (_name, between) => {
        const session = await open()
        await ask(session, "이번 달 출석은?")
        expect(session.getState().followUp).not.toBeNull()
        await ask(session, "음", between)
        expect(session.getState().followUp).toBeNull()
        await ask(session, "지난달은?")
        expect(sent()[2]).toEqual({ ...BASE, question: "지난달은?" })
    })

    it("do not go on with a topic that the trainer dropped", async () => {
        const session = await open()
        await ask(session, "이번 달 출석은?")
        await ask(session, "이번 달 출석은?", BENCH)
        session.dropFollowUp()
        await ask(session, "음", CLARIFY)
        await ask(session, "지난달은?")
        await ask(session, "지난달은?")
        // The answers from before are still on the screen, but they are not in the history either.
        expect(kinds(session)).toHaveLength(5)
        expect(sent().slice(2)).toEqual([
            { ...BASE, question: "음" },
            { ...BASE, question: "지난달은?" },
            { ...BASE, question: "지난달은?", context: CONTEXT },
        ])
    })

    it("ask the same again after a failure, with the same context", async () => {
        const session = await open()
        await ask(session, "이번 달 출석은?")
        await ask(session, "지난달은?", 503)
        server.ask = answer()
        session.retry(lastId(session))
        await flush()
        expect(sent()[1]).toHaveProperty("context", CONTEXT)
        expect(sent()[2]).toEqual(sent()[1])
    })

    it.each<[string, (session: HelpSession) => unknown]>([
        ["another member was picked", (session) => session.pickMember(SEA.linkId)],
        ["the member was let go", (session) => session.leaveMember()],
        ["the conversation was cleared", (session) => session.clear()],
        ["the tab was hidden", leaveTabAndReturn],
        ["another member was renamed", () => ((server.links = [SKY, { ...SEA, partnerAlias: "새벽" }]), poll())],
        ["the link began again under the same id", () => ((server.links = [{ ...SKY, createdAt: "2026-12-29T00:30:00.000Z" }, SEA]), poll())],
        ["the link had to be confirmed again", async (session) => (session.recheck(), await flush())],
        ["the check failed", async (session) => ((server.links = 503), await poll(), (server.links = [SKY, SEA]), session.recheck(), await flush())],
        ["the question was refused", (session) => ask(session, "지난달은?", 403)],
        ["the question timed out", (session) => ask(session, "지난달은?", TIMEOUT)],
    ])("clear confirmed history once %s", async (_name, change) => {
        const session = await open()
        await ask(session, "이번 달 출석은?")
        await ask(session, "이번 달 출석은?", BENCH)
        expect(session.getState().followUp).toMatchObject({ context: BENCH_CONTEXT, history: [CONTEXT, BENCH_CONTEXT] })
        await change(session)
        expect(session.getState().followUp).toBeNull()
        session.pickMember(SKY.linkId)
        await ask(session, "지난달은?")
        expect(sent().at(-1)).toEqual({ ...BASE, question: "지난달은?" })
    })

    it.each<[string, () => unknown]>([
        ["the trainer role ended", () => void (server.me = { role: "MEMBER", applicationStatus: "REVOKED" })],
        ["another account signed in", () => void (account = OTHER)],
    ])("are gone when %s", async (_name, change) => {
        const session = await open()
        await ask(session, "이번 달 출석은?")
        change()
        await poll()
        expect(session.getState()).toMatchObject({ links: null, member: null, turns: [], followUp: null })
        await ask(session, "지난달은?")
        expect(sent()).toHaveLength(1)
    })

    it("carry nothing over from a guide that stayed on the screen", async () => {
        const session = await open(null)
        await ask(session, "승인은 어디서 해?", GUIDE)
        expect(session.getState().followUp).not.toBeNull()
        await leaveTabAndReturn()
        expect(kinds(session)).toEqual(["coach"])
        await ask(session, "지난달은?")
        expect(sent()[1]).toEqual({ question: "지난달은?", linkId: null })
    })
})

describe("what leaves with a question", () => {
    const send = async (question: string): Promise<string> => {
        await helpApi.ask(ME, { question, linkId: null, context: null })
        return sent().at(-1).question
    }

    it("is written out field by field, whatever else comes with it", async () => {
        const context = { topic: "ATTENDANCE", period: "THIS_MONTH", text: "6회 왔어요.", rows: [{ label: "하늘", value: "6회" }] } as const
        await helpApi.ask(ME, { question: "지난달은?", linkId: SKY.linkId, context, history: Array(5).fill(context), alias: "하늘" } as CoachQuestion)
        const codes = { topic: "ATTENDANCE", period: "THIS_MONTH" }
        expect(sent()).toEqual([{ question: "지난달은?", linkId: SKY.linkId, context: codes, history: [codes, codes, codes] }])
    })

    it.each<[string, string]>([
        ["010-1234-5678로 연락한 회원 출석은?", "(번호)로 연락한 회원 출석은?"],
        ["01012345678 출석", "(번호) 출석"],
        ["(010) 1234 5678 출석", "(번호) 출석"],
        ["전화 010.1234.5678/010-8765-4321", "전화 (번호)/(번호)"],
        ["+82 10-1234-5678 출석", "(번호) 출석"],
        ["+82 (0)10-1234-5678 출석", "(번호) 출석"],
        ["02-123-4567 출석", "(번호) 출석"],
        ["０１０－１２３４－５６７８ 출석", "(번호) 출석"],
        ["900101-1234567 출석", "(번호) 출석"],
        ["900101 1234567 출석", "(번호) 출석"],
        ["900101-1****** 출석", "(번호) 출석"],
        ["900101-1 출석", "(번호) 출석"],
        ["1234-5678-9012-3456 결제", "(번호) 결제"],
        ["4111 1111 1111 1111 결제", "(번호) 결제"],
        ["110-123-456789 입금", "(번호) 입금"],
        ["123456-01-234567 입금", "(번호) 입금"],
        ["me.name+pt@example.invalid으로 보내도 돼?", "(메일)으로 보내도 돼?"],
        // What is left of an address after the name in it was taken out.
        ["회원@example.invalid 출석", "(메일) 출석"],
        ["https://example.invalid/u/1?key=2 이건 뭐야?", "(링크) 이건 뭐야?"],
        ["https://me@example.invalid/u 이건 뭐야?", "(링크) 이건 뭐야?"],
        ["open.example.com/o/abc 이건 뭐야?", "(링크) 이건 뭐야?"],
        ["인스타 @sky_fit 출석", "인스타 (계정) 출석"],
    ])("is not %s", async (typed, expected) => {
        expect(await send(typed)).toBe(expected)
        expect(expected.length).toBeLessThan(typed.length)
    })

    it.each([
        "2026-12-01부터 2026-12-29까지 출석은?",
        "2026-12-01~2026-12-29 출석은?",
        "20261201-20261229 운동한 날은?",
        "261201-261229 운동한 날은?",
        "12/01, 09:00~10:30 수업은?",
        "벤치 80-90-100-110-120 괜찮아?",
        "벤치 5x5@80kg, 스쿼트 @RPE8 어때?",
        "하루 1800 1900 2000 2100kcal면 적자야?",
        "체중 72.5kg에 단백질 1.6g/kg면 충분해?",
        "3대 500, 1,500kcal, 10000보는 어때?",
    ])("still has the figures of: %s", async (typed) => {
        expect(await send(typed)).toBe(typed)
    })

    it("holds no half of a number that was cut at the end", async () => {
        const start = "가".repeat(MAX_QUESTION_LENGTH - 8)
        expect(await send(`${start} 01012345678`)).toBe(`${start} (번호)`)
        expect((await send("가".repeat(MAX_QUESTION_LENGTH + 50))).length).toBe(MAX_QUESTION_LENGTH)
    })

    it("blocks contact details even before a name can be confirmed", async () => {
        const session = await open()
        await ask(session, "박영희 010-1234-5678 비율은 어때?")
        expect([kinds(session), sent()]).toEqual([["private"], []])
        session.askAsTyped(lastId(session))
        await flush()
        expect(sent()).toEqual([])
    })
})
