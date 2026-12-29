import { createElement, isValidElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TrainerLink } from "@/app/trainer/contract"
import { HelpChat } from "@/app/trainer/help/HelpChat"
import type { CoachAnswer, Guide } from "@/app/trainer/help/helpContract"
import type { HelpSession, HelpState, Reply, Turn } from "@/app/trainer/help/helpSession"
import {
    CLARIFY_TEXT,
    type CoachPart,
    EMPTY_PART_TEXT,
    HIDDEN_TEXT,
    leadOf,
    LOST_QUESTION_TEXT,
    memberLabels,
    modeLabel,
    partsOf,
    partTitle,
    scopeOf,
    starters,
    SWITCH_TEXT,
    UNANSWERED_TEXT,
} from "@/app/trainer/help/helpText"

/*
 * The screen of coach contract v3: an answer in parts, one that looked nothing up, and whose records are on the screen.
 * The state is handed to the real screen as it is, so this does not depend on how an answer is read from the server.
 * Buttons are the real ones too, and only remember what a press would do. All data is synthetic.
 */
const presses = vi.hoisted(() => new Map<string, () => void>())

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: {} }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("next/link", async () => {
    const react = await import("react")
    return { default: ({ href, children }: { href: string; children?: ReactNode }) => react.createElement("a", { href }, children) }
})
vi.mock("@/components/ui", async (load) => {
    const real = await load<typeof import("@/components/ui")>()
    const wordsOf = (node: ReactNode): string => {
        if (Array.isArray(node)) return node.map(wordsOf).join("")
        if (isValidElement<{ children?: ReactNode }>(node)) return wordsOf(node.props.children)
        return typeof node === "string" || typeof node === "number" ? String(node) : ""
    }
    type Pressable = { children?: ReactNode; disabled?: boolean; onClick?: unknown }
    const remember = ({ children, disabled, onClick }: Pressable) => {
        if (!disabled && typeof onClick === "function") presses.set(wordsOf(children), onClick as () => void)
    }
    return {
        ...real,
        Button: (props: Parameters<typeof real.Button>[0]) => {
            remember(props)
            return createElement(real.Button, props)
        },
        ToggleChip: (props: Parameters<typeof real.ToggleChip>[0]) => {
            remember(props)
            return createElement(real.ToggleChip, props)
        },
    }
})

const link = (linkId: string, partnerAlias: string, createdAt: string): TrainerLink => ({ linkId, partnerAlias, createdAt })
const SKY = link("link-sky", "하늘", "2026-12-01T01:00:00.000Z")
const SEA = link("link-sea", "바다", "2026-12-20T01:00:00.000Z")
const LINKS = [SKY, SEA]
const GUIDE: Guide = {
    id: "approve",
    title: "회원 신청 승인하기",
    version: "2026.12",
    path: "/trainer/members",
    conditions: "합성 조건",
    steps: ["합성 단계"],
    limitations: "합성 제한",
    source: "/trainer/help#guide-approve",
}

const part = (over: Partial<CoachPart> = {}): CoachPart => ({
    text: "이번 달에 6회 왔어요.",
    topic: "ATTENDANCE",
    period: "THIS_MONTH",
    mode: "AI",
    sources: [{ title: "PT 캘린더", path: "/pt-calendar" }],
    rows: [{ label: "출석", value: "6회" }],
    suggestions: [],
    ...over,
})
const LAST_MONTH = part({ text: "지난달에 8회 왔어요.", period: "LAST_MONTH", mode: "LOCAL", rows: [{ label: "출석", value: "8회" }] })
const GUIDE_PART = part({ text: "회원 관리에서 승인해요.", topic: "GUIDE", period: "TODAY", mode: "GUIDE", rows: [], sources: [{ title: GUIDE.title, path: GUIDE.source }] })
const ROSTER = part({ text: "한 명이 쉬고 있어요.", topic: "INACTIVE", period: "LAST_14_DAYS", rows: [{ label: "바다", value: "15일째" }], sources: [] })
/** What contract v3 sends for a question that is not related or not safe to answer. */
const OFF_TOPIC = part({ text: "제가 도울 수 없는 질문이에요.", topic: "UNKNOWN", period: "TODAY", mode: "CLARIFY", rows: [], sources: [] })
const UNCLEAR = part({ text: "어느 기간의 출석인가요?", mode: "CLARIFY", rows: [], sources: [] })

/** As the server puts it together: the text of all parts, and the topic and period of the last one. */
const inParts = (parts: CoachPart[], over: Partial<CoachPart> = {}): CoachAnswer => {
    const last = parts[parts.length - 1]
    const whole = part({
        text: parts.map(({ text }) => text).join("\n\n"),
        topic: last.topic,
        period: last.period,
        rows: parts.flatMap(({ rows }) => rows),
        sources: parts.flatMap(({ sources }) => sources),
        ...over,
    })
    return Object.assign(whole, { parts })
}

const turnOf = (reply: Reply, linkId: string | null, over: Partial<Turn> = {}): Turn => ({ id: 1, question: "질문", sent: { text: "질문", linkId }, reply, ...over })
const about = (linkId: string | null, answer: CoachAnswer, over: Partial<Turn> = {}): Turn =>
    turnOf({ kind: "coach", scoped: linkId !== null, answer, at: "10:00" }, linkId, over)

const selected = ({ linkId, createdAt }: TrainerLink) => ({ linkId, createdAt })
const stateOf = (turns: Turn[], over: Partial<HelpState> = {}): HelpState => ({
    access: "ready",
    accessError: null,
    links: LINKS,
    guides: [GUIDE],
    withheld: 0,
    guidesError: null,
    member: selected(SKY),
    turns,
    ended: false,
    cleared: false,
    unlisted: false,
    followUp: null,
    wordsEpoch: 0,
    ...over,
})

const spies = {
    ask: vi.fn(),
    retry: vi.fn(),
    askAbout: vi.fn(),
    dropFollowUp: vi.fn(),
    askGuide: vi.fn(),
}
const sessionFor = (state: HelpState): HelpSession => ({
    accountId: "me@example.invalid",
    getState: () => state,
    subscribe: () => () => {},
    start: () => () => {},
    recheck: () => {},
    askAboutNobody: () => {},
    askAsTyped: () => {},
    stopAsking: () => {},
    reloadGuides: () => {},
    pickMember: () => {},
    leaveMember: () => {},
    askMember: () => {},
    clear: () => {},
    ...spies,
})

const html = (state: HelpState): string => {
    presses.clear()
    return renderToStaticMarkup(createElement(HelpChat, { state, session: sessionFor(state) }))
}
const chat = (state: HelpState): string => html(state).split('role="log"')[1].split("</ol></div>")[0]
/** Each result from its title on. The last one also has what stands below the list. */
const results = (state: HelpState): string[] => chat(state).split('aria-label="항목별 답변"')[1]?.split("<h3").slice(1) ?? []
const words = (markup: string): string => markup.replace(/<[^>]*>/g, "")
const times = (markup: string, text: string): number => markup.split(text).length - 1
const hrefs = (markup: string): string[] => [...markup.matchAll(/href="([^"]*)"/g)].map((match) => match[1])
const press = (name: string) => {
    const run = presses.get(name)
    if (!run) throw new Error(`no "${name}" to press among: ${[...presses.keys()].join(" | ")}`)
    run()
}

beforeEach(() => {
    for (const flag of ["TRAINER", "TRAINER_PT", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED", "")
    vi.stubGlobal("window", Object.assign(new EventTarget(), { location: { hash: "", search: "" } }))
    for (const spy of Object.values(spies)) spy.mockReset()
})
afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

describe("an answer in parts", () => {
    const TWO_MONTHS = inParts([part(), LAST_MONTH])

    it("shows the same topic for two periods as two results, each with its own figures, evidence and way of finding it", () => {
        const [first, second, ...more] = results(stateOf([about(SKY.linkId, TWO_MONTHS)]))
        expect(more).toEqual([])
        for (const text of [">출석 · 이번 달</h3>", "이번 달에 6회 왔어요.", ">6회</dd>", "AI가 고른 기록 조회", "출처: PT 캘린더", "10:00 조회", "하늘 · "]) expect(first).toContain(text)
        expect(words(first)).not.toMatch(/지난달|8회|AI 없이/)
        for (const text of [">출석 · 지난달</h3>", "지난달에 8회 왔어요.", ">8회</dd>", "AI 없이 기록 조회", "출처: PT 캘린더", "10:00 조회", "하늘 · "]) expect(second).toContain(text)
        expect(words(second)).not.toMatch(/이번 달|6회|AI가 고른/)
    })

    it("says nothing twice, claims no way of finding for all of it, and links a shared screen once", () => {
        const text = chat(stateOf([about(SKY.linkId, TWO_MONTHS)]))
        expect([times(text, "이번 달에 6회 왔어요."), times(text, "지난달에 8회 왔어요.")]).toEqual([1, 1])
        expect(text).toContain("답을 2가지로 나눠 정리했어요.")
        expect(text).not.toContain("여러 항목")
        expect([times(text, "AI가 고른 기록 조회"), times(text, "AI 없이 기록 조회")]).toEqual([1, 1])
        expect(hrefs(text)).toEqual(["/pt-calendar"])
    })

    it("keeps what only the whole answer says, such as a comparison", () => {
        const answer = inParts([part(), LAST_MONTH], { text: `지난달보다 2회 적게 왔어요.\n\n${part().text}\n\n${LAST_MONTH.text}` })
        const text = chat(stateOf([about(SKY.linkId, answer)]))
        expect(times(text, "지난달보다 2회 적게 왔어요.")).toBe(1)
        expect(times(text, part().text)).toBe(1)
        expect(text).toMatch(/고른 회원 <\/span>하늘 · /)
        expect(text).not.toContain("가지로 나눠")
    })

    it.each<[string, CoachPart[] | undefined | null]>([
        ["no parts", undefined],
        ["null", null],
        ["an empty list", []],
        ["a single part", [part({ text: "다른 문장" })]],
    ])("is shown as before with %s", (_name, parts) => {
        const before = chat(stateOf([about(SKY.linkId, part())]))
        expect(chat(stateOf([about(SKY.linkId, Object.assign(part(), { parts }) as CoachAnswer)]))).toBe(before)
        expect(before).toContain("출석 · 이번 달 · 10:00 조회")
        expect(before).not.toContain("항목별 답변")
    })

    it("puts the selected member's name on their own results only, and not on one about all members", () => {
        const [own, all] = results(stateOf([about(SKY.linkId, inParts([part(), ROSTER]))]))
        expect(own).toContain("하늘 · ")
        expect(own).not.toContain("전체 회원 기준")
        expect(all).toContain("전체 회원 기준")
        expect(all).not.toContain("하늘")
        // Figures without a source say so, and only where that is.
        expect(all).toContain("근거가 함께 오지 않았어요")
        expect(own).not.toContain("근거가 함께 오지 않았어요")
    })

    it("names a guide by its title, without a lookup or a member on it", () => {
        const [, guide] = results(stateOf([about(SKY.linkId, inParts([part(), GUIDE_PART]))]))
        expect(guide).toContain(`>${GUIDE.title}</h3>`)
        expect(guide).toContain("기능 안내")
        expect(guide).toContain(`href="${GUIDE.source}"`)
        expect(words(guide)).not.toMatch(/하늘|10:00 조회|기록 조회/)
    })

    it("does not present a question it could not answer as a finding", () => {
        const [found, not] = results(stateOf([about(SKY.linkId, inParts([part(), OFF_TOPIC]))]))
        expect(found).not.toContain(UNANSWERED_TEXT)
        for (const text of ["확인하지 못한 질문", "기록 조회 안 함", UNANSWERED_TEXT]) expect(not).toContain(text)
        expect(words(not)).not.toMatch(/하늘|10:00 조회|오늘/)
        // The first result stands, so the way on is the box and not a list of examples.
        expect([...presses.keys()]).not.toContain(starters(true)[0])
    })

    it("shows what is missing as missing", () => {
        const [first, second] = results(stateOf([about(SKY.linkId, inParts([part({ rows: [{ label: "출석", value: "" }] }), part({ text: "", rows: [], period: null })]))]))
        expect(first).toContain(">값 없음</dd>")
        expect(second).toContain(EMPTY_PART_TEXT)
        expect(second).toContain("출석 · 기간은 답변에서 확인")
    })

    it("opens a long list of one result by a button that names it", () => {
        const long = Array.from({ length: 10 }, (_, index) => ({ label: `합성 ${index + 1}번`, value: "기록" }))
        const text = chat(stateOf([about(SKY.linkId, inParts([part({ rows: long }), { ...LAST_MONTH, rows: long }]))]))
        expect([times(text, "합성 8번"), times(text, "합성 9번")]).toEqual([2, 0])
        expect([...presses.keys()]).toEqual(expect.arrayContaining(["출석 · 이번 달 나머지 2개 보기", "출석 · 지난달 나머지 2개 보기"]))
    })

    it("shows the words of every part as text and links only to screens of this app", () => {
        const evil = part({
            text: '<img src=x onerror="alert(1)"> [링크](javascript:alert(1))',
            rows: [{ label: "<b>굵게</b>", value: "<script>1</script>" }],
            sources: [
                { title: "밖", path: "https://evil.example" },
                { title: "스크립트", path: "javascript:alert(1)" },
                { title: "운영", path: "/admin/accounts" },
            ],
        })
        const text = chat(stateOf([about(SKY.linkId, inParts([evil, LAST_MONTH]))]))
        expect(text).not.toMatch(/<img|<b>굵게|<script/)
        expect(text).toContain("&lt;img")
        expect(hrefs(text)).toEqual(["/pt-calendar"])
        expect(text).toContain("확인할 수 없는 출처 3개")
        expect(text).not.toContain("출처: 밖")
    })
})

describe("what the next question goes on with", () => {
    const answer = inParts([part(), LAST_MONTH])
    const followUp = { turnId: 1, context: { topic: "ATTENDANCE", period: "LAST_MONTH" } } as const

    it("is said under an answer in parts, as only one of them is followed", () => {
        expect(chat(stateOf([about(SKY.linkId, answer)], { followUp }))).toMatch(/이어서 물으면 <b[^>]*>출석 · 지난달<\/b> 기준으로/)
        expect(chat(stateOf([about(SKY.linkId, answer)]))).not.toContain("이어서 물으면")
    })

    it("stays with a suggestion of the whole answer, and is let go for one of a part", () => {
        html(stateOf([about(SKY.linkId, inParts([part({ suggestions: ["가"] }), LAST_MONTH], { suggestions: ["다음 주 일정은?"] }))], { followUp }))
        expect([...presses.keys()]).not.toContain("가")
        press("다음 주 일정은?")
        expect(spies.ask.mock.calls).toEqual([["다음 주 일정은?"]])
        expect(spies.dropFollowUp).not.toHaveBeenCalled()

        html(stateOf([about(SKY.linkId, inParts([part({ suggestions: ["이번 달 운동한 날은?"] }), LAST_MONTH]))], { followUp }))
        press("이번 달 운동한 날은?")
        expect(spies.ask).toHaveBeenLastCalledWith("이번 달 운동한 날은?")
        expect(spies.dropFollowUp).toHaveBeenCalledOnce()
        expect(spies.dropFollowUp.mock.invocationCallOrder[0]).toBeLessThan(spies.ask.mock.invocationCallOrder[1])
    })
})

describe("nothing was found", () => {
    it.each<[string, TrainerLink | null]>([
        ["a selected member", SKY],
        ["nobody selected", null],
    ])("says so and offers questions it can answer, with %s", (_name, member) => {
        const text = chat(stateOf([about(member?.linkId ?? null, OFF_TOPIC)], { member: member && selected(member) }))
        for (const part of [OFF_TOPIC.text, "기록 조회 안 함", UNANSWERED_TEXT, "이런 내용은 찾아 드릴 수 있어요"]) expect(text).toContain(part)
        // It may be unsafe or unrelated, and then asking it more exactly does not help.
        expect(words(text)).not.toMatch(/추가 확인|10:00 조회|근거가 함께 오지/)
        expect(text).not.toContain(CLARIFY_TEXT)
        const examples = starters(member !== null)
        for (const example of examples) expect(presses.has(example)).toBe(true)
        press(examples[0])
        expect(spies.ask).toHaveBeenCalledWith(examples[0])
    })

    it("asks for what is missing, and offers the server's choices for it", () => {
        const text = chat(stateOf([about(SKY.linkId, { ...UNCLEAR, suggestions: ["이번 달 출석은?", "지난달 출석은?"] })]))
        for (const part of [UNCLEAR.text, "추가 확인", CLARIFY_TEXT, "이 중에 찾는 질문이 있나요?"]) expect(text).toContain(part)
        expect(text).not.toContain(UNANSWERED_TEXT)
        press("지난달 출석은?")
        expect(spies.ask).toHaveBeenCalledWith("지난달 출석은?")
        // Without choices there are still questions to press.
        html(stateOf([about(SKY.linkId, UNCLEAR)]))
        expect(presses.has(starters(true)[0])).toBe(true)
    })

    it("offers the members, and no examples, where only a member is missing", () => {
        const text = chat(stateOf([about(null, UNCLEAR)], { member: null }))
        expect(text).toContain("같은 질문을 그 회원으로 다시 물어봐요")
        expect(text).not.toContain("이런 내용은 찾아 드릴 수 있어요")
        press(memberLabels(LINKS).get(SEA.linkId)!)
        expect(spies.askAbout.mock.calls).toEqual([[SEA.linkId, 1]])
    })

    it("offers examples only under the newest answer", () => {
        const text = chat(stateOf([about(SKY.linkId, OFF_TOPIC), about(SKY.linkId, part(), { id: 2 })]))
        expect(text).toContain(UNANSWERED_TEXT)
        expect(text).not.toContain("이런 내용은 찾아 드릴 수 있어요")
    })
})

describe("whose records are on the screen", () => {
    it.each<[string, CoachAnswer]>([
        ["one result", part({ suggestions: ["하늘 지난달은?"] })],
        ["several results", inParts([part(), LAST_MONTH], { suggestions: ["하늘 지난달은?"] })],
        ["several without parts", part({ text: "6회 왔어요.\n\n남은 PT는 7회예요." })],
        ["several that end with a guide", part({ text: "6회 왔어요.\n\n회원 관리에서 승인해요.", topic: "GUIDE", rows: [] })],
    ])("never puts %s under another member than the one it was asked about", (_name, answer) => {
        const text = chat(stateOf([about(SKY.linkId, answer)], { member: selected(SEA) }))
        expect(text).toContain(HIDDEN_TEXT)
        expect(words(text)).not.toMatch(/6회|7회|8회|하늘|바다/)
        press("다시 물어보기")
        expect(spies.retry.mock.calls).toEqual([[1]])
    })

    it("shows none without a selected member, and does not offer to ask about nobody", () => {
        const text = chat(stateOf([about(SKY.linkId, part())], { member: null }))
        expect(text).toContain(HIDDEN_TEXT)
        expect(words(text)).not.toMatch(/6회|하늘/)
        expect(presses.has("다시 물어보기")).toBe(false)
    })

    it("keeps only the guide of an answer whose question had to go, also if all of it was called a guide", () => {
        const answer = inParts([part({ suggestions: ["하늘 지난달은?"] }), ROSTER, GUIDE_PART], { text: "하늘 6회와 승인 방법이에요.", rows: [] })
        for (const links of [LINKS, null]) {
            const text = chat(stateOf([about(SKY.linkId, answer, { question: null, sent: null })], { member: null, links }))
            expect(text).toContain(GUIDE_PART.text)
            expect(text).toContain(HIDDEN_TEXT)
            expect(words(text)).not.toMatch(/6회|15일째|하늘|바다/)
        }
    })

    it("does not repeat what the whole answer said about guides once its question had to go", () => {
        const answer = inParts([GUIDE_PART, { ...GUIDE_PART, text: "정원도 거기에서 봐요." }], { text: "하늘 님은 6회 왔어요.", rows: [] })
        const text = chat(stateOf([about(SKY.linkId, answer, { question: null, sent: null })], { member: null }))
        expect(text).toContain("정원도 거기에서 봐요.")
        expect(words(text)).not.toMatch(/6회|하늘|고른 회원/)
    })

    it("says that an answer from before was not about the member who is selected now, and asks about them on one press", () => {
        const text = chat(stateOf([about(null, part())]))
        expect(text).toContain("회원을 고르지 않고 물어본 답변")
        expect(text).toContain(`지금 고른 회원(${memberLabels(LINKS).get(SKY.linkId)})에 대한 답이 아니에요`)
        expect(spies.askAbout).not.toHaveBeenCalled()
        press("지금 고른 회원으로 다시 물어보기")
        expect(spies.askAbout.mock.calls).toEqual([[SKY.linkId, 1]])

        const roster = chat(stateOf([about(null, ROSTER)]))
        expect(roster).toContain("전체 회원 기준")
        expect(words(roster)).not.toMatch(/하늘|다시 물어보기/)
    })

    it("warns before a press that would end the conversation about the selected member", () => {
        const offer = turnOf({ kind: "offer", error: "unavailable", reason: "member", topics: ["WORKOUT_DATES"], guideIds: [] }, SKY.linkId)
        expect(chat(stateOf([offer]))).toContain(SWITCH_TEXT)
        expect(chat(stateOf([offer], { member: null }))).not.toContain(SWITCH_TEXT)
        const panel = (state: HelpState) => html(state).split('id="help-members"')[1]
        expect(panel(stateOf([offer]))).toContain(SWITCH_TEXT)
        expect(panel(stateOf([]))).not.toContain(SWITCH_TEXT)
    })
})

describe("there is always a way on", () => {
    it("after an offer whose question had to go", () => {
        const offer = turnOf({ kind: "offer", error: "unavailable", reason: "none", topics: [], guideIds: [] }, null, { question: null, sent: null })
        expect(chat(stateOf([offer], { member: null }))).toContain(LOST_QUESTION_TEXT)
        expect(chat(stateOf([{ ...offer, question: "질문" }], { member: null }))).not.toContain(LOST_QUESTION_TEXT)
    })

    it("after a guide without evidence", () => {
        html(stateOf([turnOf({ kind: "guide", guideId: GUIDE.id, relatedIds: [], status: "missing", error: null }, null, { question: null, sent: null })]))
        expect(presses.has("다른 안내 보기")).toBe(true)
        press("다시 찾기")
        expect(spies.askGuide.mock.calls).toEqual([[GUIDE.id]])
    })

    it("without any member", () => {
        const text = html(stateOf([], { links: [], member: null }))
        expect(text).toContain("연결된 회원이 없어요")
        expect(hrefs(text)).toContain("/trainer/members")
    })
})

describe("the words for a result", () => {
    it.each<[Partial<CoachPart>, string]>([
        [{}, "출석 · 이번 달"],
        [{ topic: "AGENDA", period: "NEXT_WEEK_THU" }, "PT 일정 · 다음 주 목요일"],
        // A remaining count is not one of this month.
        [{ topic: "PT_BALANCE" }, "PT 잔여 횟수"],
        [{ period: null }, "출석 · 기간은 답변에서 확인"],
        [{ mode: "CLARIFY" }, "출석"],
        [{ topic: "UNKNOWN" }, "확인하지 못한 질문"],
        [{ topic: "GUIDE" }, "기능 안내"],
    ])("%j is called %s", (over, title) => expect(partTitle(part(over))).toBe(title))

    it.each<[Partial<CoachPart>, string]>([
        [{ mode: "AI" }, "AI가 고른 기록 조회"],
        [{ mode: "LOCAL" }, "AI 없이 기록 조회"],
        [{ mode: "AI", topic: "GUIDE", rows: [] }, "AI가 고른 기능 안내"],
        [{ mode: "LOCAL", topic: "GUIDE", rows: [] }, "기능 안내"],
        [{ mode: "CLARIFY", rows: [], sources: [] }, "추가 확인"],
        [{ mode: "CLARIFY", topic: "UNKNOWN", rows: [], sources: [] }, "기록 조회 안 함"],
        [{ mode: "AI", topic: "UNKNOWN", rows: [], sources: [] }, "AI 응답 · 기록 조회 안 함"],
    ])("%j was found by: %s", (over, label) => expect(modeLabel(part(over))).toBe(label))

    it("gives rows an owner whatever their topic is", () => {
        expect(scopeOf(part({ topic: "UNKNOWN" }), true)).toBe("member")
        expect(scopeOf(part({ topic: "GUIDE" }), false)).toBe("nobody")
        expect(scopeOf(part({ topic: "GUIDE", rows: [] }), true)).toBeNull()
        expect(scopeOf(ROSTER, true)).toBe("everyone")
    })

    it("finds parts only where there is more than one, and what the whole says besides them", () => {
        expect(partsOf(part())).toEqual([])
        expect(partsOf(inParts([part(), LAST_MONTH]))).toEqual([part(), LAST_MONTH])
        expect(leadOf({ text: "가\n\n나\n다" }, [{ text: "가" }, { text: "나\n다" }])).toBe("")
        expect(leadOf({ text: "비교\n\n가\r\n\r\n나" }, [{ text: "가" }, { text: "나" }])).toBe("비교")
    })
})
