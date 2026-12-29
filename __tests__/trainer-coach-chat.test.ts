import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TrainerLink } from "@/app/trainer/contract"
import { HelpContent } from "@/app/trainer/help/HelpClient"
import { isCompound, parseCoachAnswer } from "@/app/trainer/help/helpContract"
import { readNames } from "@/app/trainer/help/helpNames"
import { createHelpSession, type HelpSession, POLL_MS } from "@/app/trainer/help/helpSession"
import { memberLabels } from "@/app/trainer/help/helpText"
import AxiosController from "@/lib/axios/AxiosController"

/*
 * What the chat adds to the assistant: opening it for one member, saying that a word is no name, giving up on an answer,
 * the visible follow-up, and answers to several things at once (contract v2). Session and screen are the real ones, only
 * the HTTP client is a stand-in. All data is synthetic.
 */
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: {} }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("next/link", async () => {
    const react = await import("react")
    return { default: ({ href, children }: { href: string; children?: React.ReactNode }) => react.createElement("a", { href }, children) }
})

const http = AxiosController as unknown as Record<"get" | "post", ReturnType<typeof vi.fn>>

const ME = "me@example.invalid"
const ASK = "/api/trainer/help/ask"
const link = (linkId: string, partnerAlias: string, createdAt = "2026-12-01T01:00:00.000Z"): TrainerLink => ({ linkId, partnerAlias, createdAt })
const SKY = link("link-sky", "하늘")
const SEA = link("link-sea", "바다", "2026-12-20T01:00:00.000Z")
const keyOf = ({ linkId, createdAt }: TrainerLink) => ({ linkId, createdAt })
const GUIDE = {
    id: "approve",
    title: "회원 신청 승인하기",
    role: "TRAINER",
    version: "2026.12",
    path: "/trainer/members",
    conditions: "합성 조건",
    steps: ["합성 단계"],
    limitations: "합성 제한",
    source: "/trainer/help#guide-approve",
}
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

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
let server: { me: unknown; links: unknown; ask: unknown }
let page: EventTarget & { visibilityState: string }
let stop: (() => void) | undefined

async function reply(value: unknown): Promise<unknown> {
    const result = await value
    if (typeof result === "number") throw Object.assign(new Error("http"), { response: { status: result } })
    return result
}
function deferred() {
    let resolve!: (value: unknown) => void
    const promise = new Promise<unknown>((onResolve) => {
        resolve = onResolve
    })
    return { promise, resolve }
}
const flush = () => vi.advanceTimersByTimeAsync(0)
const poll = () => vi.advanceTimersByTimeAsync(POLL_MS)
const turnTab = (visibilityState: "visible" | "hidden") => {
    page.visibilityState = visibilityState
    page.dispatchEvent(new Event("visibilitychange"))
}

beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 29, 1, 0) }) // Tuesday, 10:00 in Korea
    vi.resetAllMocks()
    for (const flag of ["TRAINER", "TRAINER_PT", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "")
    const login = JSON.stringify({ state: { token: `${encode({ alg: "none" })}.${encode({ sub: ME })}.sig` } })
    page = Object.assign(new EventTarget(), { visibilityState: "visible" })
    const localStorage = { getItem: (key: string) => (key === "auth-storage" ? login : null) }
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage, location: { hash: "", search: "" } }))
    vi.stubGlobal("document", page)
    server = { me: { role: "TRAINER", applicationStatus: "APPROVED" }, links: [SKY, SEA], ask: answer() }
    http.get.mockImplementation((url: string) => reply(url === "/api/trainer/me" ? server.me : url === "/api/trainer/links" ? server.links : [GUIDE]))
    http.post.mockImplementation((url: string) => reply(url === ASK ? server.ask : 403))
})
afterEach(() => {
    stop?.()
    stop = undefined
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

async function open(opened: string | null = null): Promise<HelpSession> {
    const session = createHelpSession(ME, opened)
    stop = session.start()
    await flush()
    return session
}
const sent = () => http.post.mock.calls.filter(([url]) => url === ASK).map(([, body]) => body)
const kinds = (session: HelpSession) => session.getState().turns.map((turn) => turn.reply.kind)
const lastId = (session: HelpSession) => session.getState().turns.at(-1)!.id
const html = (session: HelpSession) => renderToStaticMarkup(createElement(HelpContent, { state: session.getState(), session }))
const chat = (session: HelpSession) => html(session).split('role="log"')[1].split("</ol></div>")[0]
async function ask(session: HelpSession, text: string, reply = server.ask) {
    server.ask = reply
    session.ask(text)
    await flush()
}

describe("opened for one member", () => {
    it("selects them once the confirmed list has the link, and asks nothing about them", async () => {
        const late = deferred()
        server.links = late.promise
        const session = await open(SEA.linkId)
        expect(session.getState()).toMatchObject({ access: "checking", member: null })
        late.resolve([SKY, SEA])
        await flush()
        expect(session.getState()).toMatchObject({ access: "ready", member: keyOf(SEA), unlisted: false, turns: [] })
        expect(http.post).not.toHaveBeenCalled()
        expect(html(session)).toMatch(/질문 대상 <\/span><strong>바다 · /)
    })

    it.each(["link-other", "LINK-SEA", "link-sea ", "바다", "<img src=x>"])("selects nobody for %s, says so, and does not repeat it", async (opened) => {
        const session = await open(opened)
        expect(session.getState()).toMatchObject({ access: "ready", member: null, unlisted: true })
        expect(html(session)).toContain("열려던 회원을 목록에서 찾지 못했어요")
        expect(html(session)).not.toMatch(/link-other|LINK-SEA|&lt;img/)
        // Also not once they are linked after all: by then it is no longer what the trainer just pressed.
        server.links = [SKY, SEA, link("link-other", "새벽")]
        await poll()
        expect(session.getState().member).toBeNull()
        session.pickMember(SKY.linkId)
        expect(session.getState()).toMatchObject({ member: keyOf(SKY), unlisted: false })
        expect(http.post).not.toHaveBeenCalled()
    })

    it("still counts when the first check failed, or was cut off by a remount", async () => {
        server.links = 503
        const session = await open(SEA.linkId)
        expect(session.getState()).toMatchObject({ access: "failed", member: null })
        server.links = [SKY, SEA]
        session.recheck()
        await flush()
        expect(session.getState().member).toEqual(keyOf(SEA))

        stop?.()
        const again = createHelpSession(ME, SEA.linkId)
        again.start()()
        stop = again.start()
        await flush()
        expect(again.getState().member).toEqual(keyOf(SEA))
    })

    it.each<[string, (session: HelpSession) => unknown]>([
        ["the trainer let them go", (session) => session.leaveMember()],
        ["the conversation was cleared", (session) => session.clear()],
        ["another member was picked", (session) => session.pickMember(SKY.linkId)],
        [
            "the tab was hidden",
            async () => {
                turnTab("hidden")
                turnTab("visible")
                await flush()
            },
        ],
        [
            "a check failed",
            async (session) => {
                server.links = 503
                await poll()
                server.links = [SKY, SEA]
                session.recheck()
                await flush()
            },
        ],
        [
            "the link ended and came back",
            async () => {
                server.links = [SKY]
                await poll()
                server.links = [SKY, SEA]
            },
        ],
    ])("counts once: not again after %s", async (_name, change) => {
        const session = await open(SEA.linkId)
        await change(session)
        await poll()
        await poll()
        expect(session.getState()).toMatchObject({ access: "ready", links: [SKY, SEA], unlisted: false })
        expect(session.getState().member?.linkId).not.toBe(SEA.linkId)
    })

    it("is nothing for an account without the trainer role", async () => {
        server.me = { role: "MEMBER", applicationStatus: "NONE" }
        const session = await open(SEA.linkId)
        expect(session.getState()).toMatchObject({ access: "denied", links: null, member: null, unlisted: false })
        expect(http.get.mock.calls.map(([url]) => url)).toEqual(["/api/trainer/me"])
    })
})

describe("words that are no names", () => {
    const roster = ["회원 1", "헬스왕", "득근이", "김지수"].map((alias, index) => link(`member-${index}`, alias))

    it.each([
        "운동 강도를 조정해도 될까?",
        "정상적으로 진행 중이야?",
        "최근 유지비율이 어떻게 돼?",
        "전체적인 변화를 알려 줘",
        "하체운동 며칠 했어?",
        "성장세가 꺾인 회원은 누구야?",
        "이상적인 단백질 섭취량은?",
        "주말반 회원 출석은?",
        "우수회원은 누구야?",
        "장기 회원 목록 보여 줘",
        "고정석 있는 수업은?",
        "전주 대비 어때?",
        "이두운동 며칠 했어?",
        "주기적으로 하고 있어?",
        "성실한 회원은 누구야?",
        "고령 회원은 몇 명이야?",
        "전년 대비 출석률은?",
        "주기화 프로그램은 어때?",
        "성실도가 높은 회원은?",
        "신체 나이는 어떻게 봐?",
    ])("%s goes out as it is", (text) => expect(readNames(text, roster)).toMatchObject({ text, named: false, guesses: [] }))

    it.each<[string, string]>([
        ["박영희 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
        ["정하윤은 이번 달 며칠 왔어?", "회원은 이번 달 며칠 왔어?"],
        ["임도현의 체중 변화", "회원의 체중 변화"],
        ["유지은 PT", "회원 PT"],
        ["한정은 출석은?", "회원 출석은?"],
        ["주민성 벤치 추이", "회원 벤치 추이"],
        ["지수님 PT 몇 회야?", "회원님 PT 몇 회야?"],
        // An ordinary word is a name when it is addressed as one.
        ["조정은 회원 PT 몇 회야?", "회원 PT 몇 회야?"],
    ])("but %s still names somebody", (text, expected) => expect(readNames(text, roster)).toMatchObject({ text: expected, named: true }))

    it("lets the trainer say so, for a word without a title and without a linked member near it only", () => {
        const guesses = (text: string) => readNames(text, roster).guesses
        expect(guesses("박영희 PT 몇 회 남았어?")).toEqual(["박영희"])
        expect(guesses("박영희 회원 PT 몇 회 남았어?")).toEqual([])
        expect(guesses("박영희님 PT 몇 회 남았어?")).toEqual([])
        expect(guesses("김지수 PT 몇 회 남았어?")).toEqual([])
        // One syllable away from somebody who is linked.
        expect(guesses("김지우 PT 몇 회 남았어?")).toEqual([])
        expect(guesses("박영희랑 헬스왕 PT")).toEqual([])
        expect(guesses("이번 달 출석은?")).toEqual([])
    })

    it("sends the question as it was typed only after that press, once, and about whoever is selected", async () => {
        const session = await open()
        session.pickMember(SKY.linkId)
        await ask(session, "이번 달 출석은?")
        await ask(session, "박영희 비율은 어때?")
        expect(kinds(session)).toEqual(["coach", "who"])
        expect(chat(session)).toContain("이름처럼 보이는 말이 있어요: ‘박영희’")
        expect(chat(session)).toContain("이름이 아니에요. 적은 그대로 물어보기")
        expect(sent()).toHaveLength(1)

        const id = lastId(session)
        session.askAsTyped(id)
        session.askAsTyped(id)
        await flush()
        // It waited for who is meant, so it follows up on nothing.
        expect(sent().slice(1)).toEqual([{ question: "박영희 비율은 어때?", linkId: SKY.linkId }])
        expect(session.getState().member).toEqual(keyOf(SKY))
        expect(kinds(session)).toEqual(["coach", "coach"])
    })

    it.each(["하늘 이번 달 출석은?", "박영희 회원 출석은?", "박영희님 출석은?", "하늘이랑 박영희 출석은?"])("never offers or does that for %s", async (text) => {
        const session = await open()
        await ask(session, text)
        expect(kinds(session)).toEqual(["who"])
        expect(chat(session)).not.toContain("적은 그대로 물어보기")
        session.askAsTyped(lastId(session))
        await flush()
        expect(sent()).toEqual([])
    })
})

describe("giving up on an answer", () => {
    it("cancels the request, ignores a late answer, and asks again only when pressed", async () => {
        const late = deferred()
        const session = await open(SKY.linkId)
        await ask(session, "이번 달 출석은?", late.promise)
        expect(chat(session)).toContain("그만 받기")
        session.stopAsking()
        expect(http.post.mock.calls[0][2].signal.aborted).toBe(true)
        late.resolve(answer())
        await flush()
        await poll()
        expect(kinds(session)).toEqual(["stopped"])
        expect(chat(session)).toContain("답변을 그만 받았어요")
        expect(chat(session)).not.toContain("연결을 다시 확인하느라")
        expect(sent()).toHaveLength(1)

        server.ask = answer()
        session.retry(lastId(session))
        await flush()
        expect(kinds(session)).toEqual(["coach"])
        expect(sent()[1]).toEqual(sent()[0])
    })

    it("changes nothing when no question is open", async () => {
        const session = await open(SKY.linkId)
        await ask(session, "이번 달 출석은?")
        const before = session.getState()
        session.stopAsking()
        expect(session.getState()).toBe(before)
    })
})

describe("what the next question follows up on", () => {
    it("stands above the box, and is not sent any more once it was dropped", async () => {
        const session = await open(SKY.linkId)
        expect(html(session)).not.toContain("이어서 묻는 주제")
        await ask(session, "이번 달 출석은?")
        expect(session.getState().followUp).toEqual({ turnId: lastId(session), context: { topic: "ATTENDANCE", period: "THIS_MONTH" } })
        expect(html(session)).toMatch(/이어서 묻는 주제 <b[^>]*>출석 · 이번 달<\/b>/)

        session.dropFollowUp()
        expect(html(session)).not.toContain("이어서 묻는 주제")
        expect(kinds(session)).toEqual(["coach"])
        await ask(session, "지난달은?")
        expect(sent()[1]).toEqual({ question: "지난달은?", linkId: SKY.linkId })
    })

    it.each<[string, (session: HelpSession) => unknown]>([
        ["another member is picked", (session) => session.pickMember(SEA.linkId)],
        ["nobody is selected", (session) => session.leaveMember()],
        ["the tab is hidden", () => turnTab("hidden")],
        ["the conversation is cleared", (session) => session.clear()],
        ["the role ends", async () => ((server.me = { role: "MEMBER", applicationStatus: "REVOKED" }), poll())],
        ["the question before it is about somebody else", (session) => session.ask("바다 출석은?")],
    ])("is gone when %s", async (_name, change) => {
        const session = await open(SKY.linkId)
        await ask(session, "이번 달 출석은?")
        expect(session.getState().followUp).not.toBeNull()
        await change(session)
        expect(session.getState().followUp).toBeNull()
        expect(html(session)).not.toContain("이어서 묻는 주제")
    })

    it("shows none for an answer without a topic", async () => {
        const session = await open()
        await ask(session, "음", answer({ topic: "UNKNOWN", mode: "AI", rows: [], sources: [] }))
        expect(html(session)).not.toContain("이어서 묻는 주제")
    })
})

describe("an answer to several things at once", () => {
    const COMPOUND = answer({
        answer: "하늘 회원은 6회 왔어요.\n\n남은 PT는 7회예요.\n\n<b>승인</b>은 회원 관리에서 해요.",
        topic: "GUIDE",
        period: "TODAY",
        mode: "AI",
        sources: [
            { title: "PT 캘린더", path: "/pt-calendar" },
            { title: GUIDE.title, path: GUIDE.source },
        ],
        rows: [],
    })

    it("keeps the paragraphs apart and escapes them", async () => {
        const session = await open(SKY.linkId)
        await ask(session, "출석이랑 남은 PT, 승인 방법은?", COMPOUND)
        expect(chat(session)).toMatch(/<p class="[^"]*whitespace-pre-line[^"]*">하늘 회원은 6회 왔어요\.\n\n남은 PT는 7회예요\.\n\n&lt;b&gt;승인/)
        expect(chat(session)).toContain("AI가 고른 기록 조회")
        expect(chat(session).match(/출처: [^<]*/g)).toEqual(["출처: PT 캘린더", `출처: ${GUIDE.title}`])
    })

    it("does not call all of it by the topic of the last part, but the next question goes on with that one", async () => {
        const session = await open(SKY.linkId)
        await ask(session, "남은 PT랑 출석은?", answer({ answer: "남은 PT는 7회예요.\n\n6회 왔어요." }))
        expect(chat(session)).toContain("여러 항목 · 10:00 조회")
        expect(chat(session)).not.toContain("출석 · 이번 달")
        expect(chat(session)).toMatch(/고른 회원 <\/span>하늘 · /)
        await ask(session, "지난달은?", answer())
        expect(sent()[1]).toMatchObject({ context: { topic: "ATTENDANCE", period: "THIS_MONTH" } })
        expect(chat(session)).toContain("출석 · 이번 달 · 10:00 조회")
    })

    it.each<[string, () => unknown]>([
        ["the tab is hidden", () => turnTab("hidden")],
        ["the check fails", () => ((server.links = 503), poll())],
        ["the member is renamed", () => ((server.links = [{ ...SKY, partnerAlias: "새벽" }, SEA]), poll())],
        ["the link ends", () => ((server.links = [SEA]), poll())],
    ])("leaves as member data when %s, although it ends with a guide", async (_name, change) => {
        const session = await open(SKY.linkId)
        await ask(session, "출석이랑 승인 방법은?", COMPOUND)
        await ask(session, "승인은 어디서 해?", answer({ answer: "회원 관리에서 해요.", topic: "GUIDE", mode: "GUIDE", rows: [], sources: [{ title: GUIDE.title, path: GUIDE.source }] }))
        expect(kinds(session)).toEqual(["coach", "coach"])
        await change()
        expect(JSON.stringify(session.getState().turns)).not.toMatch(/6회|7회|하늘/)
        expect(html(session)).not.toMatch(/6회 왔|남은 PT는 7회/)
    })

    it("is only one with an empty line in it", () => {
        const text = (value: string) => isCompound(parseCoachAnswer(answer({ answer: value })))
        expect([text("하나"), text("하나\n둘"), text("하나\n\n둘"), text("하나\r\n\r\n둘"), text("하나\n\n")]).toEqual([false, false, true, true, false])
    })
})

describe("an answer that looked nothing up", () => {
    it("is a guide of two paragraphs too: no lookup and no member's name on it", async () => {
        const session = await open(SKY.linkId)
        await ask(session, "승인은 어디서 해?", answer({ answer: "회원 관리에서 해요.\n\n정원이 차면 할 수 없어요.", topic: "GUIDE", mode: "GUIDE", rows: [], sources: [{ title: GUIDE.title, path: GUIDE.source }] }))
        expect(chat(session)).toContain("기능 안내")
        expect(chat(session)).not.toMatch(/여러 항목|조회|하늘/)
    })

    it("claims neither a lookup nor a missing source", async () => {
        const session = await open()
        await ask(session, "출석은?", answer({ answer: "어느 회원인지 골라 주세요.", mode: "CLARIFY", rows: [], sources: [] }))
        expect(chat(session)).toContain("추가 확인")
        expect(chat(session)).not.toMatch(/조회|근거가 함께 오지 않았어요/)
        expect(session.getState().followUp).toBeNull()
    })
})

describe("the member panel", () => {
    it("has a search box only for a long list, and always the whole label", async () => {
        const session = await open()
        expect(html(session)).not.toContain("별명으로 찾기")
        const many = Array.from({ length: 7 }, (_, index) => link(`many-${index}`, `합성${index}`))
        server.links = many
        await poll()
        expect(html(session)).toContain("별명으로 찾기")
        expect(html(session)).toContain("7명")
        expect(html(session).replace(/<[^>]*>/g, "")).toContain(memberLabels(many).get("many-3"))
    })
})

describe("contact details are never a way to pick a member", () => {
    it.each([
        "010-1234-5678 이분 잔여 PT?",
        "０１０ １２３４ ５６７８ PT 알려줘",
        "번호 +82 10 1111 2222 회원의 식단",
        "trainer@example.invalid 일정",
        "주민번호 990101-1234567 기록",
    ])("keeps %s out of the transcript, transport and retries", async (question) => {
        const session = await open(SKY.linkId)
        session.ask(question)
        await flush()
        const id = lastId(session)
        session.retry(id)
        session.askAsTyped(id)
        session.askAbout(SEA.linkId, id)
        await flush()
        expect(sent()).toEqual([])
        expect(session.getState().member).toEqual(keyOf(SKY))
        expect(JSON.stringify(session.getState())).not.toContain(question)
        expect(html(session)).toContain("개인정보를 제외하고")
        session.ask("내일 PT 몇 시야?")
        await flush()
        expect(sent()).toEqual([{ linkId: SKY.linkId, question: "내일 PT 몇 시야?" }])
    })
    it("lets appointment times, dates, amounts and normal set ranges pass", async () => {
        const session = await open(SKY.linkId)
        const question = "2026-12-29 10:00~10:50에 PT 1회, 1,500kcal, 10~12회 3세트?"
        session.ask(question)
        await flush()
        expect(sent()).toEqual([{ linkId: SKY.linkId, question }])
    })
})

describe("coach v3 confirmed history", () => {
    const records = [
        { topic: "ATTENDANCE", period: "THIS_MONTH" },
        { topic: "AGENDA", period: "NEXT_WEEK" },
        { topic: "WORKOUT_DATES", period: "THIS_WEEK" },
        { topic: "PROTEIN_GOAL", period: "TODAY" },
    ]
    const ask = async (session: HelpSession, data: object) => {
        server.ask = answer({ ...data, answer: "개인 기록 110g", rows: [{ label: "기준", value: "가상 민감 정보" }] })
        session.ask("그럼 지난 주는?")
        await flush()
    }
    it("carries the last three confirmed labels, never a previous question, number or hidden data", async () => {
        const session = await open(SKY.linkId)
        for (const data of records) await ask(session, data)
        await ask(session, records[0])
        expect(sent().at(-1)).toEqual({
            question: "그럼 지난 주는?",
            linkId: SKY.linkId,
            context: records[3],
            history: records.slice(1),
        })
    })
    it.each(["switch", "reset", "clarification", "revoke"] as const)("does not recover previous metadata after %s", async (event) => {
        const session = await open(SKY.linkId)
        for (const data of records) await ask(session, data)
        if (event === "switch") session.pickMember(SEA.linkId)
        if (event === "reset") session.dropFollowUp()
        if (event === "clarification") await ask(session, { topic: "UNKNOWN", period: null, mode: "CLARIFY" })
        if (event === "revoke") {
            server.links = [SEA]
            await vi.advanceTimersByTimeAsync(POLL_MS)
            await flush()
            expect(session.getState().member).toBeNull()
            session.pickMember(SEA.linkId)
        }
        await ask(session, records[0])
        expect(sent().at(-1)).toEqual({
            question: "그럼 지난 주는?",
            linkId: event === "switch" || event === "revoke" ? SEA.linkId : SKY.linkId,
        })
        await ask(session, records[1])
        expect(sent().at(-1).history ?? [sent().at(-1).context]).toEqual([records[0]])
    })
})
