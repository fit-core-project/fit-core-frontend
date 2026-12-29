import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ContractError, type TrainerLink } from "@/app/trainer/contract"
import { HelpContent } from "@/app/trainer/help/HelpClient"
import { MAX_QUESTION_LENGTH, parseCoachAnswer } from "@/app/trainer/help/helpContract"
import { readNames } from "@/app/trainer/help/helpNames"
import { CHECK_MS, createHelpSession, type HelpSession, type HelpState, POLL_MS } from "@/app/trainer/help/helpSession"
import { memberLabels, starters } from "@/app/trainer/help/helpText"
import AxiosController from "@/lib/axios/AxiosController"

/*
 * The coach assistant against COACH-contract.md v1: what a question sends, what an answer may show, and when both leave
 * the screen. Session and screen are the real ones, only the HTTP client is a stand-in. All data is synthetic.
 */
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: {} }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("next/link", async () => {
    const react = await import("react")
    return { default: ({ href, children }: { href: string; children?: React.ReactNode }) => react.createElement("a", { href }, children) }
})

const http = AxiosController as unknown as Record<"get" | "post" | "put" | "patch" | "delete", ReturnType<typeof vi.fn>>

const ME = "me@example.invalid"
const OTHER = "other@example.invalid"
const ASK = "/api/trainer/help/ask"
const link = (linkId: string, partnerAlias: string, createdAt = "2026-12-01T01:00:00.000Z"): TrainerLink => ({ linkId, partnerAlias, createdAt })
const SKY = link("link-sky", "하늘")
const SEA = link("link-sea", "바다", "2026-12-20T01:00:00.000Z")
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
    answer: "남은 PT는 7회예요.",
    topic: "PT_BALANCE",
    period: "THIS_MONTH",
    mode: "LOCAL",
    sources: [{ title: "PT 캘린더", path: "/pt-calendar" }],
    rows: [{ label: "남은 횟수", value: "7회" }],
    suggestions: [],
    ...over,
})
const GUIDE_ANSWER = answer({
    answer: "회원 관리에서 승인해요.",
    topic: "GUIDE",
    period: "TODAY",
    mode: "GUIDE",
    sources: [{ title: GUIDE.title, path: GUIDE.source }],
    rows: [],
})
const ROSTER = answer({ answer: "하늘 회원이 쉬고 있어요.", topic: "INACTIVE", period: "LAST_14_DAYS", rows: [{ label: "하늘", value: "15일째" }] })
const CLARIFY = answer({ answer: "어느 회원인지 골라 주세요.", topic: "UNKNOWN", mode: "CLARIFY", sources: [], rows: [] })

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const httpError = (status: number) => Object.assign(new Error("http"), { response: { status, data: { message: "RAW-SERVER-TEXT" } } })

function deferred() {
    let resolve!: (value: unknown) => void
    const promise = new Promise<unknown>((onResolve) => {
        resolve = onResolve
    })
    return { promise, resolve }
}

/** A value, a promise of one, an error to throw, or an HTTP status to fail with. */
let server: { me: unknown; links: unknown; ask: unknown; insight: unknown }
let storage: Map<string, string>
let page: EventTarget & { visibilityState: string }
let stop: (() => void) | undefined
let logs: { mock: { calls: unknown[][] } }[]
const setItem = vi.fn()

async function reply(value: unknown): Promise<unknown> {
    const result = await value
    if (typeof result === "number") throw httpError(result)
    if (result instanceof Error) throw result
    return result
}
const login = (sub: string | null) =>
    void storage.set("auth-storage", JSON.stringify({ state: { token: sub && `${encode({ alg: "none" })}.${encode({ sub })}.sig` } }))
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
    storage = new Map()
    const localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem }
    page = Object.assign(new EventTarget(), { visibilityState: "visible" })
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage, location: { hash: "" } }))
    vi.stubGlobal("document", page)
    login(ME)
    server = { me: { role: "TRAINER", applicationStatus: "APPROVED" }, links: [SKY, SEA], ask: answer(), insight: 403 }
    http.get.mockImplementation((url: string) => reply(url === "/api/trainer/me" ? server.me : url === "/api/trainer/links" ? server.links : [GUIDE]))
    http.post.mockImplementation((url: string) => reply(url === ASK ? server.ask : server.insight))
    logs = (["log", "info", "warn", "error"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
})
afterEach(() => {
    stop?.()
    stop = undefined
    // In every test: nothing typed or answered is stored or logged, no name leaves, and nothing is written.
    for (const log of logs) expect(log.mock.calls).toEqual([])
    expect(setItem).not.toHaveBeenCalled()
    for (const method of ["put", "patch", "delete"] as const) expect(http[method]).not.toHaveBeenCalled()
    for (const [url, body] of [...http.get.mock.calls, ...http.post.mock.calls]) {
        expect(JSON.stringify([url, body?.question ?? null])).not.toMatch(/하늘|바다|철수|철호|영희|헬스왕|유지은|이해인|정한별|나은|example\.invalid/)
    }
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

async function open(links: TrainerLink[] = [SKY, SEA]): Promise<HelpSession> {
    server.links = links
    const session = createHelpSession(ME)
    stop = session.start()
    await flush()
    expect(session.getState()).toMatchObject({ access: "ready", links })
    return session
}
/** Opens the screen, picks a member and asks one question about them. */
async function askedAbout(linkId: string | null, question = "PT 몇 회 남았어?"): Promise<HelpSession> {
    const session = await open()
    if (linkId) session.pickMember(linkId)
    session.ask(question)
    await flush()
    return session
}
const sent = () => http.post.mock.calls.filter(([url]) => url === ASK).map(([, body]) => body)
const kinds = (session: HelpSession) => session.getState().turns.map((turn) => turn.reply.kind)
const html = (session: HelpSession) => renderToStaticMarkup(createElement(HelpContent, { state: session.getState(), session }))
const chat = (session: HelpSession) => html(session).split('role="log"')[1].split("</ol></div>")[0]
const hrefs = (markup: string) => [...markup.matchAll(/href="([^"]*)"/g)].map((match) => match[1])
const lastId = (session: HelpSession) => session.getState().turns.at(-1)!.id

describe("what a question sends", () => {
    it("is one POST with the words, the current selection and nothing else", async () => {
        await askedAbout(null, "  다음 주 일정이 없는 회원은?  ")
        const [[url, body, config]] = http.post.mock.calls
        expect([url, body]).toEqual([ASK, { question: "다음 주 일정이 없는 회원은?", linkId: null }])
        // A model may be asked on the way, so the wait is that of an AI call.
        expect(config).toEqual({ signal: expect.any(AbortSignal), timeout: 90_000 })
        expect(http.post).toHaveBeenCalledTimes(1)
    })

    it("names the selected member by link id again every time, with the topic and period of the last answer", async () => {
        const session = await askedAbout(SKY.linkId)
        server.ask = answer({ topic: "ATTENDANCE", period: "LAST_MONTH" })
        session.ask("지난달 출석은?")
        await flush()
        session.ask("그럼 이번 달은?")
        await flush()
        expect(sent()).toEqual([
            { question: "PT 몇 회 남았어?", linkId: SKY.linkId },
            { question: "지난달 출석은?", linkId: SKY.linkId, context: { topic: "PT_BALANCE", period: "THIS_MONTH" } },
            {
                question: "그럼 이번 달은?",
                linkId: SKY.linkId,
                context: { topic: "ATTENDANCE", period: "LAST_MONTH" },
                history: [
                    { topic: "PT_BALANCE", period: "THIS_MONTH" },
                    { topic: "ATTENDANCE", period: "LAST_MONTH" },
                ],
            },
        ])
    })

    it.each<[string, object, (session: HelpSession) => void | Promise<unknown>]>([
        ["a clarifying answer", CLARIFY, () => {}],
        ["an answer without a known period", answer({ period: "LAST_YEAR" }), () => {}],
        ["another member was picked", answer(), (session) => session.pickMember(SEA.linkId)],
        ["the member was let go", answer(), (session) => session.leaveMember()],
        ["the conversation was cleared", answer(), (session) => session.clear()],
        ["a guide answer, and then another member was picked", GUIDE_ANSWER, (session) => session.pickMember(SEA.linkId)],
        ["the member changed and changed back", GUIDE_ANSWER, (session) => [SEA, SKY].forEach(({ linkId }) => session.pickMember(linkId))],
        [
            "the tab was hidden in between",
            answer(),
            async (session) => {
                turnTab("hidden")
                turnTab("visible")
                await flush()
                session.pickMember(SKY.linkId)
            },
        ],
        [
            "the answer had to leave during a new check",
            answer(),
            async (session) => {
                session.recheck()
                await flush()
            },
        ],
    ])("carries no context after %s", async (_name, first, between) => {
        server.ask = first
        const session = await askedAbout(SKY.linkId)
        await between(session)
        session.ask("그럼 지난달은?")
        await flush()
        expect(sent()).toHaveLength(2)
        expect(sent()[1]).not.toHaveProperty("context")
    })

    it("does not follow up on an answer about nobody once a member was picked while it was on its way", async () => {
        const late = deferred()
        server.ask = late.promise
        const session = await askedAbout(null)
        session.pickMember(SKY.linkId)
        late.resolve(ROSTER)
        await flush()
        expect(kinds(session)).toEqual(["coach"])
        session.ask("지난달은?")
        await flush()
        expect(sent()[1]).toEqual({ question: "지난달은?", linkId: SKY.linkId })
    })

    it("never has more than the 300 characters the server takes, also when a stand-in is longer than the name", async () => {
        server.links = [link("link-k", "K"), SEA]
        const session = createHelpSession(ME)
        stop = session.start()
        await flush()
        session.pickMember("link-k")
        session.ask("K님 ".repeat(120))
        await flush()
        expect(sent()[0].question.length).toBeLessThanOrEqual(MAX_QUESTION_LENGTH)
        expect(sent()[0].question).not.toContain("K")
    })

    it("goes out only once at a time, and an empty one never", async () => {
        const late = deferred()
        server.ask = late.promise
        const session = await askedAbout(null)
        session.ask("하나 더")
        session.ask("   ")
        await flush()
        expect(sent()).toHaveLength(1)
        expect(chat(session)).toContain("답을 찾고 있어요")
        expect(html(session)).toMatch(/<button[^>]*disabled=""[^>]*>(<svg.*?<\/svg>)?<span class="sr-only">질문하기/)
        late.resolve(answer())
        await flush()
        session.ask("하나 더")
        await flush()
        expect(sent()).toHaveLength(2)
    })
})

describe("names in a question", () => {
    const linked = (...aliases: string[]) => aliases.map((alias, index) => link(`member-${index}`, alias))
    /** What the screen reads in a question while these members are linked, with their nicknames instead of the links. */
    const read = (text: string, ...aliases: string[]) => {
        const { same, similar, ...rest } = readNames(text, linked(...aliases))
        return { ...rest, same: same.map((item) => item.partnerAlias), similar: similar.map((item) => item.partnerAlias) }
    }

    it.each<[string, string, string, "exact" | "ask"]>([
        ["김철수 회원 PT 몇회 남았어?", "김철수", "회원 PT 몇회 남았어?", "exact"],
        ["하늘 이번 달 운동 며칠 했어?", "하늘", "회원 이번 달 운동 며칠 했어?", "exact"],
        ["하늘님은 PT 몇 회 남았어?", "하늘", "회원님은 PT 몇 회 남았어?", "exact"],
        // Typed on macOS, where Hangul arrives in parts.
        ["하늘 출석".normalize("NFD"), "하늘", "회원 출석", "exact"],
        ["회원 1 출석이랑 회원 10명 출석", "회원 1", "회원 출석이랑 회원 10명 출석", "exact"],
        ["SKY의 PT, skyline", "sky", "회원의 PT, skyline", "exact"],
        ["수 PT 수업은 몇 개야", "수", "회원 PT 수업은 몇 개야", "exact"],
        ["a+b (님) 출석", "a+b", "회원 (님) 출석", "exact"],
        // Without the spaces.
        ["이번달하늘 출석", "하늘", "이번달회원 출석", "exact"],
        ["김철수PT 몇회", "김철수", "회원PT 몇회", "exact"],
        // An ordinary word is a name when it is addressed as one.
        ["운동님 PT 몇 회야", "운동", "회원님 PT 몇 회야", "exact"],
        // Another form of the name can be somebody else's, so that needs a choice also while this member is selected.
        ["김하늘 회원 출석", "하늘", "회원 출석", "ask"],
        ["하늘이 출석, 하늘 PT", "김하늘", "회원이 출석, 회원 PT", "ask"],
        ["김철수 PT", "김철수 2", "회원 PT", "ask"],
        ["하늘별 PT", "하늘", "회원 PT", "ask"],
    ])("%s with %s goes out as %s", (text, alias, expected, kind) => {
        const [member, other] = linked(alias, "바다")
        const names = readNames(text, [member, other])
        expect(names).toMatchObject({ text: expected, named: true, several: false })
        expect([...names.same, ...names.similar]).toEqual([member])
        expect(names.isOnly(member)).toBe(kind === "exact")
        expect(names.isOnly(other)).toBe(false)
        expect(names.isOnly(undefined)).toBe(false)
    })

    it.each<[string, string]>([
        ["체질량지수 변화", "지수"],
        ["체질량 지수는 어때?", "지수"],
        ["체질량지수 변화", "김지수"],
        ["유산소 며칠 했어?", "유산"],
        ["트레이너는 뭘 할 수 있어?", "트레이"],
        ["수업 몇 개 남았어?", "수"],
        ["회원 10명", "회원 1"],
        ["이름 없는 사용자 출석", "이름 없는 사용자"],
        ["PT 몇 회 남았어?", " "],
        ["회원 신청은 어디에서 승인해?", "회원"],
        ["운동 기록이 없는 회원은 누구야?", "김회원"],
        ["운동 기록이 없는 회원은 누구야?", "운동"],
    ])("%s does not name %s", (text, alias) => {
        expect(read(text, alias)).toMatchObject({ text, named: false, same: [], similar: [] })
    })

    it("puts the best fit first, then what is only close, and leaves everybody else out", () => {
        expect(read("김철수 회원 PT 몇회 남았어?", "바다", "김철호", "철수", "김철수 2", "김철수", "박철수", "이민지")).toMatchObject({
            same: ["김철수", "김철수 2"],
            similar: ["철수", "김철호", "박철수"],
            certain: true,
        })
        expect(read("철수 PT 몇회 남았어?", "바다", "박철수", "김철수", "철수")).toMatchObject({ same: ["철수", "박철수", "김철수"], similar: [] })
    })

    it("never takes a member with another family name or a shorter or longer name for the one that was typed", () => {
        const links = linked("박철수", "김철", "김철수짱")
        const names = readNames("김철수 PT 몇회 남았어?", links)
        expect(names).toMatchObject({ same: [], similar: links, named: true })
        for (const member of links) expect(names.isOnly(member)).toBe(false)

        const [sky, star] = linked("하늘", "하늘별")
        expect(readNames("하늘별 출석", [sky, star]).isOnly(star)).toBe(true)
        expect(readNames("하늘별 출석", [sky, star]).isOnly(sky)).toBe(false)
        expect(readNames("하늘 출석", [sky, star]).isOnly(star)).toBe(false)
    })

    it("reads a long question quickly with many members", () => {
        const links = linked(...Array.from({ length: 300 }, (_, index) => `김철${String.fromCharCode(0xac00 + index * 28)}`))
        const started = performance.now()
        expect(readNames("김철가 회원 PT 몇 회 남았어? ".repeat(15).slice(0, MAX_QUESTION_LENGTH), links).same).toEqual([links[0]])
        // Took 1,850 ms while every nickname was searched for with every pattern. The screen reads the names again as it renders.
        expect(performance.now() - started).toBeLessThan(500)
    })

    it("notices when a question is about more than one person", () => {
        expect(read("하늘이랑 바다 출석 비교", "하늘", "바다")).toMatchObject({ several: true, text: "회원이랑 회원 출석 비교", same: ["하늘", "바다"] })
        expect(read("하늘 출석이랑 하늘 PT", "하늘", "바다")).toMatchObject({ several: false, same: ["하늘"] })
    })

    it.each<[string, string]>([
        ["박영희 회원 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
        ["박영희 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
        ["PT 박영희 몇 회 남았어?", "PT 회원 몇 회 남았어?"],
        ["이번달박영희 출석", "이번달회원 출석"],
        ["영희님 출석은?", "회원님 출석은?"],
        ["영희 씨 출석은?", "회원 씨 출석은?"],
        ["Tom 회원 출석은?", "회원 출석은?"],
        ["남궁민수 출석은?", "회원 출석은?"],
        ["허준 회원 출석은?", "회원 출석은?"],
        ["유지은 회원 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
        ["조정은 회원 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
        ["이해인 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
    ])("%s names nobody who is linked, and that name does not go out either: %s", (text, expected) => {
        expect(read(text, "헬스왕", "바다")).toMatchObject({ text: expected, named: true, certain: false, same: [], similar: [] })
    })

    it.each([
        ...starters(true),
        ...starters(false),
        "그럼 지난달은?",
        "그럼 이번 달은?",
        "다음 주 일정이 없는 회원은?",
        "일정이 없는 회원은 누구야?",
        "신규 회원은 몇 명이야?",
        "우리 회원 중에 쉬는 회원 있어?",
        "이번 달 안 나온 회원 알려 줘",
        "오늘 오신 회원은 누구야?",
        "이번 주에 운동 안 한 회원은?",
        "PT가 제일 많이 남은 회원은 누구야?",
        "회원을 어떻게 초대해?",
        "이렇게 회원을 고르면 돼?",
        "공유한 회원은 누구야?",
        "신청한 회원 승인은 어디서 해?",
        "연결된 회원은 몇 명이야?",
        "이번 주 유산소 며칠 했어?",
        "한동안 정체된 거야?",
        "이정도면 단백질 충분해?",
        "최근에 이상한 기록 있어?",
        "전체 회원 출석률은?",
        "체성분은 어떻게 변했어?",
        "PT 예약 취소하는 방법",
        "회원 연결 해제 방법",
        "초대 코드 어떻게 보내?",
        "회원가입은 어떻게 해?",
        "오늘날씨 어때",
        "트레이너님은 뭘 할 수 있어?",
        "이번 달 동안 한 운동 며칠이야?",
        "만약 덜 먹었다면 이번 주 적자가 얼마야?",
        "주의할 점은?",
        "안 한 지 오래된 운동은?",
        "하지만 이번 주는?",
        "조금씩 늘고 있어?",
        "정확히 몇 회야?",
        "남은 횟수 하나도 없어?",
    ])("sees no name in: %s", (text) => {
        expect(read(text, "김지수", "김회원", "운동", "헬스왕", "바다")).toMatchObject({ text, named: false })
    })

    it("never asks who is meant by a first question of this screen because a member is called 김회원", async () => {
        const session = await open([link("a", "김회원")])
        for (const text of starters(false)) {
            session.ask(text)
            await flush()
        }
        expect(sent().map(({ question }) => question)).toEqual(starters(false))
    })

    const EXAMPLE = "김철수 회원 PT 몇회 남았어?"
    const CHEOLSU = link("link-cs", "김철수")
    const NAMESAKE = link("link-cs2", "김철수", "2026-12-10T05:30:00.000Z")

    it(`${EXAMPLE} shows who may be meant, best fit first, and sends nothing until one of them is picked`, async () => {
        const [short, close] = [link("link-c", "철수"), link("link-ho", "김철호")]
        const links = [SEA, close, short, CHEOLSU, NAMESAKE]
        const session = await open(links)
        session.ask(EXAMPLE)
        await flush()
        await poll()
        expect([kinds(session), sent()]).toEqual([["who"], []])

        const text = chat(session)
        const labels = memberLabels(links)
        const inOrder = ["이름이 맞는 회원", labels.get("link-cs")!, labels.get("link-cs2")!, "비슷한 이름의 회원", labels.get("link-c")!, labels.get("link-ho")!, "다른 회원 1명 보기"]
        expect(new Set(inOrder).size).toBe(inOrder.length)
        const places = inOrder.map((part) => text.indexOf(`>${part}<`))
        expect(places).not.toContain(-1)
        expect(places).toEqual([...places].sort((a, b) => a - b))
        expect(text).not.toContain("바다")

        // It is certainly about a member, so there is no way around the choice.
        expect(text).not.toContain("회원을 고르지 않고 물어보기")
        session.askAboutNobody(lastId(session))
        await flush()
        expect([kinds(session), sent()]).toEqual([["who"], []])

        session.askAbout(NAMESAKE.linkId, lastId(session))
        await flush()
        expect(sent()).toEqual([{ question: "회원 PT 몇회 남았어?", linkId: NAMESAKE.linkId }])
        expect(chat(session)).toContain(labels.get("link-cs2"))
        expect(chat(session)).not.toContain(labels.get("link-cs"))
    })

    it("changes from the selected member to the one who was named, without the old answer or its context, and stays there", async () => {
        const session = await open([SEA, CHEOLSU])
        session.pickMember(SEA.linkId)
        session.ask("PT 몇 회 남았어?")
        await flush()
        expect(chat(session)).toContain("7회")

        session.ask("김철수 회원 이번 달 출석은?")
        await flush()
        expect(sent()).toHaveLength(1)
        expect(session.getState().member).toMatchObject({ linkId: SEA.linkId })
        expect(chat(session)).toContain("질문 대상이 바뀌고 지금까지의 대화는 지워져요")

        server.ask = answer({ answer: "4번 왔어요.", topic: "ATTENDANCE", rows: [] })
        session.askAbout(CHEOLSU.linkId, lastId(session))
        expect(chat(session)).not.toContain("7회")
        await flush()
        expect(sent()[1]).toEqual({ question: "회원 이번 달 출석은?", linkId: CHEOLSU.linkId })
        expect(kinds(session)).toEqual(["coach"])
        expect(html(session)).toMatch(/질문 대상 <\/span><strong>김철수 · /)

        session.ask("그럼 지난달은?")
        await flush()
        expect(sent()[2]).toEqual({ question: "그럼 지난달은?", linkId: CHEOLSU.linkId, context: { topic: "ATTENDANCE", period: "THIS_MONTH" } })
        expect(kinds(session)).toEqual(["coach", "coach"])
    })

    it("does not follow up on the answer before a question that still waits for its member", async () => {
        const session = await open([SEA, CHEOLSU])
        session.pickMember(SEA.linkId)
        session.ask("PT 몇 회 남았어?")
        await flush()
        session.ask(EXAMPLE)
        session.ask("그럼 지난달은?")
        await flush()
        expect(sent()[1]).toEqual({ question: "그럼 지난달은?", linkId: SEA.linkId })
    })

    it("asks which one is meant when two have the same name, also while one of them is selected", async () => {
        const links = [CHEOLSU, NAMESAKE]
        const session = await open(links)
        session.pickMember(CHEOLSU.linkId)
        session.ask(EXAMPLE)
        await flush()
        expect([kinds(session), sent()]).toEqual([["who"], []])
        const chips = [...chat(session).matchAll(/aria-pressed="(true|false)"[^>]*>([^<]*)</g)].map((match) => [match[2], match[1]])
        const labels = memberLabels(links)
        // Neither looks chosen already, although one is selected.
        expect(chips).toEqual([
            [labels.get("link-cs"), "false"],
            [labels.get("link-cs2"), "false"],
        ])
        expect(new Set(labels.values()).size).toBe(2)
        session.askAbout(CHEOLSU.linkId, lastId(session))
        await flush()
        expect(sent()).toEqual([{ question: "회원 PT 몇회 남았어?", linkId: CHEOLSU.linkId }])
    })

    it("says that a name fits nobody, and sends it neither before nor after another member is picked", async () => {
        const session = await open([SEA, link("link-king", "헬스왕"), SKY])
        session.pickMember(SEA.linkId)
        session.ask("박영희 회원 PT 몇 회 남았어?")
        await flush()
        expect([kinds(session), sent()]).toEqual([["who"], []])
        const text = chat(session)
        expect(text).toContain("연결된 회원 중에서 찾지 못했어요")
        expect(text).toMatch(/지금 고른 회원<[\s\S]*바다 · /)
        expect(text).toContain("다른 회원 2명 보기")
        expect(text).not.toMatch(/헬스왕|하늘/)
        session.askAbout("link-king", lastId(session))
        await flush()
        expect(sent()).toEqual([{ question: "회원 PT 몇 회 남았어?", linkId: "link-king" }])
    })

    it.each<[string, string, string]>([
        // Names that are also a word, or a word and its ending ("유지" and "은").
        ["유지은", "유지은 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
        ["이해인", "이해인 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
        ["정한별", "정한별 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
        ["하나", "하나 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
        ["김나은", "나은 PT 몇 회 남았어?", "회원 PT 몇 회 남았어?"],
        // Written onto other words, also onto some that are in no list here.
        ["김철수", "김철수남은횟수는?", "회원남은횟수는?"],
        ["김철수", "김철수상태는?", "회원상태는?"],
        ["김철수", "저번달김철수 PT", "저번달회원 PT"],
        ["김철수", "요새김철수 PT", "요새회원 PT"],
        ["김철수", "철수상태는?", "회원상태는?"],
        ["하늘", "하늘상태는?", "회원상태는?"],
    ])("asks who is meant when %s is linked and 바다 is selected: %s", async (alias, question, expected) => {
        const member = link("link-named", alias)
        const session = await open([SEA, member])
        session.pickMember(SEA.linkId)
        session.ask(question)
        await flush()
        expect([kinds(session), sent()]).toEqual([["who"], []])
        expect(readNames(question, [SEA, member]).same).toEqual([member])
        session.askAbout(member.linkId, lastId(session))
        await flush()
        expect(sent()).toEqual([{ question: expected, linkId: member.linkId }])
    })

    it("does not say that there are no members because none of them fits", async () => {
        const session = await askedAbout(null, "박영희 회원 PT 몇 회 남았어?")
        expect(chat(session)).not.toContain("연결된 회원이 없어요")
        expect(chat(session)).toContain("다른 회원 2명 보기")
    })

    it("asks about nobody on request, still without the name, and lets the selected member go", async () => {
        const session = await askedAbout(SEA.linkId)
        session.ask("하늘 말고 이번 주 일정이 없는 회원은?")
        expect(chat(session)).toContain("회원을 고르지 않고 물어보기")
        session.askAboutNobody(lastId(session))
        await flush()
        expect(sent()[1]).toEqual({ question: "회원 말고 이번 주 일정이 없는 회원은?", linkId: null })
        expect(session.getState().member).toBeNull()
        expect(kinds(session)).toEqual(["coach"])
    })

    it("does not ask again who was meant when the question is retried, unless somebody else was selected since", async () => {
        const session = await open()
        server.ask = 503
        session.ask("하늘 말고 이번 주 일정이 없는 회원은?")
        session.askAboutNobody(lastId(session))
        await flush()
        session.retry(lastId(session))
        await flush()
        expect(kinds(session)).toEqual(["offer"])
        expect(sent()).toEqual([sent()[0], sent()[0]])
        session.pickMember(SEA.linkId)
        session.retry(lastId(session))
        await flush()
        expect(kinds(session)).toEqual(["who"])
        expect(sent()).toHaveLength(2)
    })

    it("sends 체질량지수 as it is, whether or not a member called 지수 is selected", async () => {
        const session = await open([link("link-jisu", "지수"), SEA])
        for (const linkId of [null, "link-jisu", SEA.linkId]) {
            if (linkId) session.pickMember(linkId)
            session.ask("체질량지수 변화는?")
            await flush()
            expect(sent().at(-1)).toMatchObject({ question: "체질량지수 변화는?", linkId })
        }
        expect(sent()).toHaveLength(3)
    })

    it("asks instead of answering about the selected member when another name is written onto a word", async () => {
        const session = await askedAbout(SEA.linkId, "이번달하늘 출석은?")
        expect([kinds(session), sent()]).toEqual([["who"], []])
        session.askAbout(SKY.linkId, lastId(session))
        await flush()
        expect(sent()).toEqual([{ question: "이번달회원 출석은?", linkId: SKY.linkId }])
    })

    it("asks who is meant instead of taking the name, and sends the question about the one who was picked", async () => {
        const session = await askedAbout(null, "하늘 PT 몇 회 남았어?")
        expect([kinds(session), sent()]).toEqual([["who"], []])
        session.askAbout(SEA.linkId, lastId(session))
        await flush()
        expect(sent()).toEqual([{ question: "회원 PT 몇 회 남았어?", linkId: SEA.linkId }])
        expect(session.getState()).toMatchObject({ member: { linkId: SEA.linkId }, turns: [{ question: "하늘 PT 몇 회 남았어?", reply: { kind: "coach", scoped: true } }] })
    })

    it("does not answer about the selected member when the question names another one", async () => {
        const session = await askedAbout(SEA.linkId, "하늘 PT 몇 회 남았어?")
        expect([kinds(session), sent()]).toEqual([["who"], []])
    })

    it("sends a question that names the selected member without the name", async () => {
        await askedAbout(SKY.linkId, "하늘 PT 몇 회 남았어?")
        expect(sent()).toEqual([{ question: "회원 PT 몇 회 남았어?", linkId: SKY.linkId }])
    })

    it("sends nothing while there is no confirmed list to find names with", async () => {
        const session = await open()
        server.links = 503
        await poll()
        session.ask("하늘 PT 몇 회 남았어?")
        await flush()
        expect(sent()).toEqual([])
        expect(chat(session)).toContain("질문을 보내지 않았어요")
    })
})

describe("what an answer may be", () => {
    it.each<[string, unknown]>([
        ["no object", "남은 PT는 7회예요."],
        ["no text", answer({ answer: " " })],
        ["a topic outside the contract", answer({ topic: "INJURY" })],
        ["a mode outside the contract", answer({ mode: "GUESS" })],
        ["a value without its label", answer({ rows: [{ value: "7회" }] })],
        ["an empty label", answer({ rows: [{ label: " ", value: "7회" }] })],
        ["a value that is no text", answer({ rows: [{ label: "남은 횟수", value: 7 }] })],
        ["a source without a path", answer({ sources: [{ title: "PT 캘린더" }] })],
        ["rows that are no list", answer({ rows: { label: "남은 횟수", value: "7회" } })],
    ])("refuses %s", (_name, data) => {
        expect(() => parseCoachAnswer(data)).toThrow(ContractError)
    })

    it("reads missing lists as empty, drops unknown fields and keeps a few usable suggestions", () => {
        const parsed = parseCoachAnswer({ ...answer({ sources: null, rows: undefined }), memberName: "SECRET", suggestions: ["가", " 가 ", "", 3, "나", "다", "라", "마", "바".repeat(301)] })
        expect(parsed).toMatchObject({ sources: [], rows: [], suggestions: ["가", "나", "다", "라"] })
        expect(JSON.stringify(parsed)).not.toContain("SECRET")
    })
})

describe("what an answer shows", () => {
    it("says whom it is about, what was looked up and when, the figures and the screen to check them on", async () => {
        const session = await askedAbout(SKY.linkId)
        const text = chat(session)
        for (const part of ["남은 PT는 7회예요.", "기록 조회", "PT 잔여 횟수", "10:00 조회", "하늘 · ", "출처: PT 캘린더"]) expect(text).toContain(part)
        expect(text).toMatch(/남은 횟수<\/dt><dd[^>]*>7회/)
        expect(hrefs(text)).toEqual(["/pt-calendar"])
        // A remaining count is not one of this month.
        expect(text).not.toContain("이번 달")
    })

    it("links a guide to its original on this page and to its screen", async () => {
        server.ask = GUIDE_ANSWER
        const text = chat(await askedAbout(null, "회원 승인은 어디서 해?"))
        expect(hrefs(text)).toEqual([GUIDE.source, GUIDE.path])
        expect(text).toContain("버전 2026.12")
        expect(text).toContain("기능 안내")
    })

    it("shows the server's text as text and links only to screens of this app", async () => {
        server.ask = answer({
            answer: '<img src=x onerror="alert(1)"> https://evil.example [링크](javascript:alert(1))',
            rows: [{ label: "<b>굵게</b>", value: "<script>1</script>" }],
            sources: [
                { title: "밖", path: "https://evil.example" },
                { title: "스크립트", path: "javascript:alert(1)" },
                { title: "프로토콜", path: "//evil.example/trainer" },
                { title: "운영", path: "/admin/accounts" },
                { title: "없는 안내", path: "/trainer/help#guide-removed" },
                { title: "쿼리", path: "/trainer/members?next=//evil.example" },
                { title: "여기", path: "/trainer/help" },
                { title: "기록 공유", path: "/trainer/shares" },
            ],
        })
        const text = chat(await askedAbout(SKY.linkId))
        expect(hrefs(text)).toEqual(["/trainer/shares"])
        expect(text).not.toMatch(/<img|<b>|<script/)
        expect(text).toContain("&lt;img")
        // Only this page and the screens of this app count as evidence. The others are counted, not named.
        expect(text.match(/출처: [^<]*/g)).toEqual(["출처: 없는 안내", "출처: 여기", "출처: 기록 공유"])
        expect(text).toContain("확인할 수 없는 출처 5개")
    })

    it("shows an empty value as missing and a source without an address as text, instead of refusing the answer", async () => {
        server.ask = answer({ rows: [{ label: "남은 횟수", value: "" }], sources: [{ title: "PT 원장", path: "" }] })
        const text = chat(await askedAbout(SKY.linkId))
        expect(text).toMatch(/남은 횟수<\/dt><dd[^>]*>값 없음/)
        expect(text).toContain("출처: PT 원장")
        expect(hrefs(text)).toEqual([])
    })

    it.each(["INACTIVE", "PT_UNSCHEDULED"])("puts no member's name on a list of all members (%s), also while one is selected", async (topic) => {
        server.ask = answer({ answer: "두 명이에요.", topic, rows: [] })
        expect(chat(await askedAbout(SKY.linkId, "누가 비어 있어?"))).not.toContain("하늘")
        stop?.()
        // The agenda is the selected member's, so that one says whose it is.
        server.ask = answer({ answer: "한 건이에요.", topic: "AGENDA", rows: [] })
        expect(chat(await askedAbout(SKY.linkId, "오늘 일정은?"))).toContain("하늘 · ")
    })

    it("admits that figures came without a source", async () => {
        server.ask = answer({ sources: [] })
        expect(chat(await askedAbout(SKY.linkId))).toContain("근거가 함께 오지 않았어요")
    })

    it("tells a lookup that a model chose from one it did not", async () => {
        server.ask = answer({ mode: "AI" })
        expect(chat(await askedAbout(SKY.linkId))).toContain("AI가 고른 기록 조회")
        stop?.()
        server.ask = answer()
        expect(chat(await askedAbout(SKY.linkId))).not.toContain("AI가 고른")
    })

    it("offers the members under a clarifying answer and asks the same question about the one picked", async () => {
        server.ask = CLARIFY
        const session = await askedAbout(null, "PT 몇 회 남았어?")
        expect(chat(session)).toContain("같은 질문을 그 회원으로 다시 물어봐요")
        expect(chat(session)).not.toContain("근거가 함께 오지 않았어요")
        server.ask = answer()
        session.askAbout(SKY.linkId, lastId(session))
        await flush()
        expect(sent()[1]).toEqual({ question: "PT 몇 회 남았어?", linkId: SKY.linkId })
        expect(kinds(session)).toEqual(["coach"])
        expect(chat(session)).not.toContain("그 회원으로 다시 물어봐요")
    })

    it("does not ask for a member under an answer about all of them", async () => {
        server.ask = ROSTER
        expect(chat(await askedAbout(null))).not.toContain("그 회원으로 다시 물어봐요")
    })

    it("offers the next questions only under the newest answer", async () => {
        server.ask = answer({ suggestions: ["지난달 출석은 어때?"] })
        const session = await askedAbout(SKY.linkId)
        expect(chat(session)).toContain("지난달 출석은 어때?")
        server.ask = answer({ suggestions: ["다음 주 일정은?"] })
        session.ask("이번 달은?")
        await flush()
        expect(chat(session)).toContain("다음 주 일정은?")
        expect(chat(session)).not.toContain("지난달 출석은 어때?")
    })

    it("says how many rows it leaves out at first", async () => {
        server.ask = answer({ rows: Array.from({ length: 20 }, (_, index) => ({ label: `합성 ${index + 1}번`, value: "기록" })) })
        const text = chat(await askedAbout(SKY.linkId))
        expect(text).toContain("합성 8번")
        expect(text).not.toContain("합성 9번")
        expect(text).toContain("나머지 12개 보기")
    })

    it("suggests first questions that fit the selection, and none about PT while PT is off", async () => {
        const session = await open()
        for (const text of starters(false)) expect(html(session)).toContain(text)
        session.pickMember(SKY.linkId)
        for (const text of starters(true)) expect(html(session)).toContain(text)
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "")
        expect([...starters(false), ...starters(true)].join()).not.toMatch(/PT|출석/)
    })
})

/** Everything a state holds that could be about a member or what was typed about one. */
const traces = (state: HelpState) => JSON.stringify([state.turns, state.member]).match(/link-|7회|남았어|하늘|15일/g)

const ENDINGS: [string, Partial<HelpState>, (session: HelpSession) => unknown][] = [
    ["the link ended", { member: null, ended: true }, () => ((server.links = [SEA]), poll())],
    ["the link began again under the same id", { member: null, ended: true }, () => ((server.links = [{ ...SKY, createdAt: "2026-12-29T00:30:00.000Z" }, SEA]), poll())],
    ["the member was renamed", { member: null, ended: false, cleared: true }, () => ((server.links = [{ ...SKY, partnerAlias: "새벽" }, SEA]), poll())],
    ["another member left", { ended: false, cleared: true }, () => ((server.links = [SKY]), poll())],
    ["the check failed", { links: null, member: null, cleared: true }, () => ((server.links = 503), poll())],
    ["the tab was hidden", { links: null, member: null, cleared: true }, () => turnTab("hidden")],
    ["another member was picked", { member: { linkId: SEA.linkId, createdAt: SEA.createdAt }, cleared: false }, (session) => session.pickMember(SEA.linkId)],
    ["the member was let go", { member: null, cleared: false }, (session) => session.leaveMember()],
    ["the conversation was cleared", { member: null, cleared: false }, (session) => session.clear()],
    ["the trainer role ended", { access: "denied" }, () => ((server.me = { role: "MEMBER", applicationStatus: "REVOKED" }), poll())],
    [
        "another account signed in",
        { access: "failed", accessError: "session" },
        () => {
            login(OTHER)
            window.dispatchEvent(Object.assign(new Event("storage"), { key: "auth-storage" }))
        },
    ],
    ["the page went into the back/forward cache", { access: "checking" }, () => window.dispatchEvent(new Event("pagehide"))],
]

describe("an answer about a member leaves the screen", () => {
    it.each(ENDINGS)("when %s", async (_name, expected, end) => {
        const session = await askedAbout(SKY.linkId)
        expect(traces(session.getState())).not.toBeNull()
        await end(session)
        expect(session.getState()).toMatchObject({ ...expected, turns: [] })
        // The one who is still selected may keep an id, but no words and no figures.
        if (!session.getState().member) expect(traces(session.getState())).toBeNull()
        await poll()
        await poll()
        expect(kinds(session)).toEqual([])
        expect(sent()).toHaveLength(1)
    })

    it.each(ENDINGS)("and does not arrive late when %s", async (_name, _expected, end) => {
        const late = deferred()
        server.ask = late.promise
        const session = await askedAbout(SKY.linkId)
        expect(kinds(session)).toEqual(["asking"])
        await end(session)
        expect(http.post.mock.calls[0][2].signal.aborted).toBe(true)
        late.resolve(answer())
        await flush()
        await poll()
        expect(kinds(session)).toEqual([])
        expect(sent()).toHaveLength(1)
    })

    it.each(ENDINGS)("and so does a question that waits for its member when %s", async (_name, expected, end) => {
        const session = await askedAbout(SKY.linkId, "하늘이랑 바다 PT 몇 회 남았어?")
        expect(kinds(session)).toEqual(["who"])
        await end(session)
        expect(session.getState()).toMatchObject({ ...expected, turns: [] })
        expect(html(session)).not.toContain("하늘이랑")
        await poll()
        expect(sent()).toEqual([])
    })

    it("and so does the list of members when a check takes too long", async () => {
        const session = await askedAbout(SKY.linkId)
        const late = deferred()
        server.links = late.promise
        await poll()
        expect(kinds(session)).toEqual(["coach"])
        // Coming back to the window starts another check, which gives the old data no more time.
        window.dispatchEvent(new Event("focus"))
        await vi.advanceTimersByTimeAsync(CHECK_MS)
        const gone = () => {
            expect(session.getState()).toMatchObject({ links: null, accessError: "unavailable", member: null, turns: [] })
            expect(html(session)).not.toMatch(/하늘|바다|남은 PT/)
        }
        gone()
        late.resolve([SKY, SEA])
        await flush()
        gone()
    })

    it("before anything is checked again after the device slept", async () => {
        const session = await askedAbout(SKY.linkId)
        vi.setSystemTime(Date.now() + 3_600_000)
        window.dispatchEvent(new Event("focus"))
        expect(session.getState()).toMatchObject({ links: null, member: null, turns: [] })
        await flush()
        expect(session.getState()).toMatchObject({ links: [SKY, SEA], accessError: null, member: null, turns: [], cleared: true })
        expect(sent()).toHaveLength(1)
    })

    it("and with another member the whole conversation starts over, also its guide answers", async () => {
        server.ask = GUIDE_ANSWER
        const session = await askedAbout(SKY.linkId, "승인은 어디서 해?")
        session.pickMember(SEA.linkId)
        expect(session.getState()).toMatchObject({ turns: [], followUp: null, cleared: false })
    })

    it("but a guide answer stays through a hidden tab, without the words of the question and without a member's name on it", async () => {
        server.ask = GUIDE_ANSWER
        const session = await askedAbout(SKY.linkId, "하늘 승인은 어디서 해?")
        turnTab("hidden")
        turnTab("visible")
        await flush()
        expect(session.getState().turns).toMatchObject([{ question: null, reply: { kind: "coach" } }])
        expect(chat(session)).toContain("회원 관리에서 승인해요.")
        expect(chat(session)).not.toMatch(/하늘|바다/)
    })

    it("also when it was about all members and any one of them left", async () => {
        server.ask = ROSTER
        const session = await askedAbout(null)
        await poll()
        expect(kinds(session)).toEqual(["coach"])
        server.links = [SEA]
        await poll()
        expect(session.getState()).toMatchObject({ turns: [], ended: false, cleared: true })
        expect(html(session)).toContain("대화 일부를 지웠어요")
        expect(html(session)).not.toContain("하늘")
    })

    it("and an answer about all members stays while one of them is picked", async () => {
        server.ask = ROSTER
        const session = await askedAbout(null)
        session.pickMember(SKY.linkId)
        expect(kinds(session)).toEqual(["coach"])
    })
})

describe("nothing is asked twice by itself", () => {
    it("through checks, focus and an unchanged list, and the answer stays", async () => {
        const session = await askedAbout(SKY.linkId)
        for (let round = 0; round < 5; round++) await poll()
        window.dispatchEvent(new Event("focus"))
        await flush()
        expect(kinds(session)).toEqual(["coach"])
        expect(sent()).toHaveLength(1)
    })

    it.each<[string, unknown, string]>([
        ["400", 400, "짧게 바꿔서"],
        ["429", 429, "요청이 너무 많아요"],
        ["500", 500, "연결하지 못했어요"],
        ["a timeout", Object.assign(new Error("timeout"), { code: "ECONNABORTED" }), "연결하지 못했어요"],
        ["an answer outside the contract", { answer: 7 }, "응답을 확인하지 못했어요"],
    ])("after %s: it says so, waits, and one press sends the same question again", async (_name, failure, message) => {
        server.ask = failure
        const session = await askedAbout(SKY.linkId)
        expect(chat(session)).toContain(message)
        expect(chat(session)).toContain("다시 물어보기")
        expect(html(session)).not.toContain("RAW-SERVER-TEXT")
        await poll()
        await poll()
        expect(sent()).toHaveLength(1)

        server.ask = answer()
        session.retry(lastId(session))
        await flush()
        expect(sent()).toEqual([sent()[0], sent()[0]])
        expect(session.getState().turns).toMatchObject([{ question: "PT 몇 회 남았어?", reply: { kind: "coach" } }])
        expect(chat(session)).not.toContain(message)
    })

    it.each([403, 404])("after %d: the link is checked at once, other answers leave, and nothing is sent again", async (status) => {
        const session = await askedAbout(SKY.linkId)
        const checks = http.get.mock.calls.length
        server.ask = status
        session.ask("지난달 출석은?")
        await flush()
        expect(http.get.mock.calls.length).toBeGreaterThan(checks)
        expect(kinds(session)).toEqual(["offer"])
        expect(chat(session)).toContain("지금은 답을 받을 수 없어요")
        expect(html(session)).not.toMatch(/7회|RAW-SERVER-TEXT/)
        await poll()
        await poll()
        expect(sent()).toHaveLength(2)
    })

    it("after 400 without a member: it also says that one may be needed", async () => {
        server.ask = 400
        expect(chat(await askedAbout(null))).toContain("회원을 먼저 골라 주세요")
        stop?.()
        expect(chat(await askedAbout(SKY.linkId))).not.toContain("회원을 먼저 골라 주세요")
    })

    it("keeps the answers when only the guides are loaded again", async () => {
        const session = await askedAbout(SKY.linkId)
        const checks = http.get.mock.calls.length
        session.reloadGuides()
        await flush()
        expect(http.get.mock.calls.slice(checks).map(([url]) => url)).toEqual(["/api/trainer/help/guides"])
        expect(kinds(session)).toEqual(["coach"])
        expect(sent()).toHaveLength(1)
    })

    it("closes the screen when the login ended", async () => {
        server.ask = 401
        const session = await askedAbout(SKY.linkId)
        expect(session.getState()).toMatchObject({ access: "failed", accessError: "unauthorized", links: null, turns: [] })
    })

    it("gives a question up when another refusal calls the link into doubt, and lets the trainer ask again", async () => {
        const late = deferred()
        server.ask = late.promise
        const session = await askedAbout(SKY.linkId)
        session.askMember("ENERGY_DEFICIT", SKY.linkId)
        await flush()
        late.resolve(answer())
        await flush()
        expect(kinds(session)).toEqual(["stopped", "insight"])
        expect(chat(session)).toContain("답변을 멈췄어요")
        expect(sent()).toHaveLength(1)
        server.ask = answer()
        session.retry(session.getState().turns[0].id)
        await flush()
        expect(kinds(session)).toEqual(["insight", "coach"])
        expect(sent()).toHaveLength(2)
    })

    it("still offers the guides of this device while the assistant is out", async () => {
        server.ask = 503
        const session = await askedAbout(null, "회원 신청 승인 방법")
        expect(session.getState().turns[0].reply).toMatchObject({ kind: "offer", error: "unavailable", reason: "guide", guideIds: ["approve"] })
        expect(chat(session)).toContain(GUIDE.title)
    })
})
