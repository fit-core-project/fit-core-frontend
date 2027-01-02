import { act, createElement, type ReactElement, type ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import type { Appointment, Summary } from "@/app/pt-sessions/ptSessionContract"
import HelpClient from "@/app/trainer/help/HelpClient"
import type { InsightTopic } from "@/app/trainer/help/helpContract"
import { POLL_MS } from "@/app/trainer/help/helpSession"

/*
 * Acceptance of the assembled coach helper: chat, member answers and the read-only PT summary card on one screen, on
 * the real React DOM. Only the HTTP client and modules this copy does not contain are stand-ins. All data is synthetic.
 */
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false }))

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: {} }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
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
vi.mock("next/link", async () => {
    const { createElement } = await import("react")
    return { default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) }
})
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
    }
})

const h = createElement
const http = AxiosController as unknown as Record<"get" | "post" | "put" | "patch" | "delete", ReturnType<typeof vi.fn>>

const NOW = Date.UTC(2026, 11, 29, 1, 0) // Tuesday 2026-12-29, 10:00 in Korea
const ME = "me@example.invalid"
const OTHER = "other@example.invalid"
const LINK = "link-a"
const TWIN = "link-b"
const ASK: Record<InsightTopic, string> = {
    WORKOUT_DATES: "이번 달 공유된 운동한 날",
    PT_NEXT_WEEK: "다음 주 PT 일정",
    ENERGY_DEFICIT: "이번 주 에너지 적자",
}
const RANGE: Record<InsightTopic, { from: string; to: string }> = {
    WORKOUT_DATES: { from: "2026-12-01", to: "2026-12-29" },
    PT_NEXT_WEEK: { from: "2027-01-04", to: "2027-01-10" },
    ENERGY_DEFICIT: { from: "2026-12-28", to: "2026-12-29" },
}
/** The message for an answer that contradicts itself or the question. */
const REFUSED = "응답을 확인하지 못했어요"
/** Controls that write PT sessions. */
const WRITES = /완료로 기록|불참으로 기록|횟수 등록|횟수 연장|기록 정정/

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (sub: string) => `${encode({ alg: "none" })}.${encode({ sub })}.sig`
const link = (linkId: string, partnerAlias = "튼튼", createdAt = "2026-12-01T03:00:00Z") => ({ linkId, partnerAlias, createdAt })
const insight = (topic: InsightTopic, over: object = {}) => ({
    topic,
    ...RANGE[topic],
    source: "합성 근거",
    available: true,
    evidenceDays: 0,
    dates: [] as string[],
    confirmed: null,
    pending: null,
    deficitKcal: null,
    reason: null,
    ...over,
})
const energy = (deficitKcal: number) => insight("ENERGY_DEFICIT", { deficitKcal, evidenceDays: 1, dates: ["2026-12-28"] })
/** An answer that is valid for its period, whatever that is. */
const plainAnswer = (topic: InsightTopic, from: string, to: string) =>
    insight(topic, {
        from,
        to,
        ...(topic === "PT_NEXT_WEEK" && { confirmed: 1, pending: 0, evidenceDays: 1, dates: [from] }),
        ...(topic === "WORKOUT_DATES" && { evidenceDays: 1, dates: [from] }),
        ...(topic === "ENERGY_DEFICIT" && { deficitKcal: 321, evidenceDays: 1, dates: [from] }),
    })
const summary = (remaining: number | null, over: Partial<Summary> = {}): Summary => ({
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

/** A value, a promise of one, or an HTTP status to fail with. */
let server: {
    links: unknown
    sessions: Record<string, unknown>
    insights: Record<string, Partial<Record<InsightTopic, unknown>>>
    ask: unknown
}
let storage: Map<string, string>
let logs: { mock: { calls: unknown[][] } }[]

const login = (account: string) => void storage.set("auth-storage", JSON.stringify({ state: { token: tokenFor(account) } }))

async function reply(value: unknown): Promise<unknown> {
    const answer = await value
    if (typeof answer === "number") throw Object.assign(new Error("http"), { response: { status: answer, data: { message: "RAW-SERVER-TEXT" } } })
    if (answer === undefined) throw new Error("not prepared by this test")
    return answer
}

const INSIGHTS = /^\/api\/trainer\/help\/links\/([^/]+)\/insights$/
const SUMMARY = /^\/api\/trainer\/pt\/links\/([^/]+)\/sessions\/summary$/

const ASK_URL = "/api/trainer/help/ask"
const asked = (linkId?: string) =>
    http.post.mock.calls.filter(([url]) => INSIGHTS.test(url) && (linkId === undefined || INSIGHTS.exec(url)?.[1] === linkId)).map(([, body]) => body.topic)
const questions = () => http.post.mock.calls.filter(([url]) => url === ASK_URL).map(([, body]) => body)
const summaryReads = (linkId?: string) =>
    http.get.mock.calls.flatMap(([url]) => SUMMARY.exec(url)?.[1] ?? []).filter((id) => linkId === undefined || id === linkId)

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: NOW })
    for (const flag of ["TRAINER", "TRAINER_PT", "TRAINER_PT_SESSIONS", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    vi.resetAllMocks()
    storage = new Map()
    login(ME)
    auth.token = tokenFor(ME)
    page.visibilityState = "visible"
    server = { links: [link(LINK)], sessions: { [LINK]: summary(10), [TWIN]: summary(8) }, insights: { [LINK]: {}, [TWIN]: {} }, ask: 503 }
    http.get.mockImplementation((url: string) => {
        if (url === "/api/trainer/me") return reply({ role: "TRAINER", applicationStatus: "APPROVED" })
        if (url === "/api/trainer/links") return reply(server.links)
        if (url === "/api/trainer/help/guides") return reply([])
        return reply(server.sessions[SUMMARY.exec(url)?.[1] ?? ""])
    })
    http.post.mockImplementation((url: string, { topic }: { topic: InsightTopic }) =>
        reply(url === ASK_URL ? server.ask : server.insights[INSIGHTS.exec(url)?.[1] ?? ""]?.[topic]),
    )
    logs = (["log", "info", "warn", "error"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
})
afterEach(async () => {
    await unmount()
    for (const log of logs) expect(log.mock.calls).toEqual([])
    // In every test: the helper only reads, a button sends one topic code, typed words go only to the assistant, and no
    // name or account travels at all.
    for (const method of ["put", "patch", "delete"] as const) expect(http[method]).not.toHaveBeenCalled()
    for (const [url, body] of http.post.mock.calls) {
        if (url !== ASK_URL) expect(url).toMatch(INSIGHTS)
        // A follow-up also has the topic and the period of the last answer, both from a fixed list.
        expect(Object.keys(body).filter((key) => url !== ASK_URL || key !== "context")).toEqual(url === ASK_URL ? ["question", "linkId"] : ["topic"])
    }
    for (const [url, body] of [...http.get.mock.calls, ...http.post.mock.calls]) {
        expect(JSON.stringify([url, body?.topic ?? null, body?.question ?? null])).not.toMatch(/튼튼|새벽|철수|example\.invalid/)
        if (url !== ASK_URL) expect(JSON.stringify([url, body?.topic ?? null])).not.toContain("며칠")
    }
    expect([...storage.keys()]).toEqual(["auth-storage"])
    vi.useRealTimers()
    vi.unstubAllEnvs()
})

/** Opens the helper, picks the first member and asks. */
async function ask(...topics: InsightTopic[]) {
    await mount(h(HelpClient))
    await click(people()[0])
    for (const topic of topics) await press(ASK[topic])
}

describe("a question that names a member", () => {
    it("김철수 회원 PT 몇회 남았어?: the two with that name come first, a press picks one, and the next question stays with them", async () => {
        const answer = { answer: "남은 PT는 3회예요.", topic: "PT_BALANCE", period: "THIS_MONTH", mode: "LOCAL", sources: [], rows: [], suggestions: [] }
        server.links = [link(LINK, "새벽"), link("link-c", "김철수"), link("link-d", "김철수", "2026-12-20T03:00:00Z")]
        server.sessions["link-d"] = summary(3)
        server.ask = answer
        await mount(h(HelpClient))
        await type("질문", "김철수 회원 PT 몇회 남았어?")
        await press("질문하기")
        const choices = () => buttons(chat())
        expect(questions()).toEqual([])
        expect(choices().map(nameOf)).toEqual([expect.stringMatching(/^김철수 · .* 연결$/), expect.stringMatching(/^김철수 · .* 연결$/), "다른 회원 1명 보기"])
        expect(nameOf(choices()[0])).not.toBe(nameOf(choices()[1]))

        await press("다른 회원 1명 보기")
        expect(nameOf(choices()[2])).toMatch(/^새벽 · /)
        expect(questions()).toEqual([])

        const picked = nameOf(choices()[1])
        await click(choices()[1])
        expect(questions()).toEqual([{ question: "회원 PT 몇회 남았어?", linkId: "link-d" }])
        expect(chat().textContent).toContain(picked)
        expect(chat().textContent).toContain("남은 PT는 3회예요.")

        await type("질문", "그럼 지난달은?")
        await press("질문하기")
        expect(questions()[1]).toEqual({ question: "그럼 지난달은?", linkId: "link-d", context: { topic: "PT_BALANCE", period: "THIS_MONTH" } })
    })
})

describe("the page opened for one member", () => {
    const at = (search: string, hash = "") => void Object.assign(fakeWindow.location, { search, hash })
    afterEach(() => at(""))

    it.each<[string, string, string]>([
        [`?linkId=${TWIN}`, "", "/trainer/help"],
        [`?linkId=${TWIN}&from=shares`, "#guide-approve", "/trainer/help#guide-approve"],
    ])("%s%s selects them, leaves only the guide in the address and asks nothing", async (search, hash, left) => {
        at(search, hash)
        server.links = [link(LINK), link(TWIN, "튼튼", "2026-12-20T03:00:00Z")]
        await mount(h(HelpClient))
        expect(pressed()).toEqual([nameOf(people()[1])])
        expect(fakeWindow.history.replaceState.mock.calls).toEqual([[null, "", left]])
        expect([questions(), asked()]).toEqual([[], []])
        // What is shown about them is read under their own link.
        expect(new Set(summaryReads())).toEqual(new Set([TWIN]))
    })

    it("ignores an ambiguous member deep link without fetching either summary", async () => {
        at(`?linkId=${LINK}&linkId=${TWIN}`)
        await mount(h(HelpClient))
        expect([pressed(), summaryReads(), questions(), asked()]).toEqual([[], [], [], []])
    })

    it("selects nobody for a link that is not in the list, or without one", async () => {
        at("?linkId=link-of-another-trainer")
        await mount(h(HelpClient))
        expect([pressed(), summaryReads(), questions(), asked()]).toEqual([[], [], [], []])
        expect(text()).toContain("열려던 회원을 목록에서 찾지 못했어요")
        expect(text()).not.toContain("link-of-another-trainer")
        expect(JSON.stringify([...http.get.mock.calls, ...http.post.mock.calls].map(([url]) => url))).not.toContain("another")
        await unmount()

        fakeWindow.history.replaceState.mockClear()
        at("")
        await mount(h(HelpClient))
        expect(pressed()).toEqual([])
        expect(text()).not.toContain("열려던 회원을")
        expect(fakeWindow.history.replaceState).not.toHaveBeenCalled()
    })
})

describe("the question box", () => {
    const key = async (init: Record<string, unknown>) => {
        let event!: FakeEvent
        await act(async () => void (event = dispatch(named("TEXTAREA", "질문"), "keydown", { key: "Enter", keyCode: 13, shiftKey: false, isComposing: false, ...init })))
        await settle()
        return event.defaultPrevented
    }

    it("sends with Enter, but not while a syllable is being put together and not for a new line", async () => {
        await mount(h(HelpClient))
        await type("질문", "오늘 PT 일정 알려 줘")
        expect(await key({ isComposing: true })).toBe(false)
        expect(await key({ keyCode: 229 })).toBe(false)
        expect(await key({ shiftKey: true })).toBe(false)
        expect(await key({ key: "a" })).toBe(false)
        expect(questions()).toEqual([])
        expect(await key({})).toBe(true)
        expect(questions()).toEqual([{ question: "오늘 PT 일정 알려 줘", linkId: null }])
        expect(named("TEXTAREA", "질문").value).toBe("")
    })

    it("sends one line, so that a name cannot be split over two", async () => {
        server.links = [link(LINK), link("link-c", "김철수")]
        await mount(h(HelpClient))
        await type("질문", "오늘 일정이랑\n\n  내일 일정")
        await key({})
        expect(questions()).toEqual([{ question: "오늘 일정이랑 내일 일정", linkId: null }])
        await type("질문", "김\n철수 PT 몇 회야?")
        await key({})
        expect(chat().textContent).toContain("누구에 대한 질문인지 골라 주세요")
        expect(questions()).toHaveLength(1)
    })

    it("keeps what is typed while an answer is on its way, and Enter sends nothing then", async () => {
        const late = deferred()
        server.ask = late.promise
        await mount(h(HelpClient))
        await type("질문", "오늘 PT 일정 알려 줘")
        await key({})
        await type("질문", "내일은?")
        await key({})
        expect(questions()).toHaveLength(1)
        expect(named("TEXTAREA", "질문").value).toBe("내일은?")
        await press("그만 받기")
        expect(named("TEXTAREA", "질문").value).toBe("내일은?")
        expect(questions()).toHaveLength(1)
        late.resolve(503)
        await settle()
        expect(chat().textContent).toContain("답변을 그만 받았어요")
    })
})

describe("the conversation belongs to one login", () => {
    const tokenOf = (claims: object) => `${encode({ alg: "none" })}.${encode({ sub: ME, auth: "ROLE_USER", ...claims })}.sig`
    const signIn = (token: string) => {
        auth.token = token
        storage.set("auth-storage", JSON.stringify({ state: { token } }))
    }
    const withConversation = async () => {
        signIn(tokenOf({ iat: 1 }))
        server.ask = { answer: "이번 달에 6회 왔어요.", topic: "ATTENDANCE", period: "THIS_MONTH", mode: "LOCAL", sources: [], rows: [], suggestions: [] }
        await mount(h(HelpClient))
        await click(people()[0])
        await type("질문", "이번 달 출석은?")
        await press("질문하기")
        await type("질문", "튼튼 지난달은?")
        expect([pressed().length, chat().textContent.includes("6회 왔어요"), text().includes("이어서 묻는 주제")]).toEqual([1, true, true])
    }
    const again = async () => {
        await act(async () => root!.render(h(HelpClient)))
        await settle()
    }

    it("starts over when the same account is in another role", async () => {
        await withConversation()
        signIn(tokenOf({ iat: 2, auth: "ROLE_ADMIN" }))
        await again()
        expect([pressed(), named("TEXTAREA", "질문").value, text().includes("6회 왔어요"), text().includes("이어서 묻는 주제")]).toEqual([[], "", false, false])
        expect(questions()).toHaveLength(1)
    })

    it("goes on when only the token was renewed", async () => {
        await withConversation()
        signIn(tokenOf({ iat: 2 }))
        await again()
        expect([pressed().length, named("TEXTAREA", "질문").value, text().includes("6회 왔어요"), text().includes("이어서 묻는 주제")]).toEqual([1, "튼튼 지난달은?", true, true])
    })
})

describe("on a narrow screen", () => {
    /** What the class names say is visible below the wide layout. */
    const shown = (label: string) => {
        const el = walk(page.body).find((node) => node.getAttribute("aria-label") === label)!
        return !(el.getAttribute("class") ?? "").includes("max-lg:hidden")
    }
    const view = () => ({ chat: shown("비서와 대화"), side: shown("회원과 안내") })

    it("shows the conversation or the panel, and comes back after a choice", async () => {
        server.ask = { answer: "한 건이에요.", topic: "AGENDA", period: "TODAY", mode: "LOCAL", sources: [], rows: [], suggestions: [] }
        await mount(h(HelpClient))
        expect(view()).toEqual({ chat: true, side: false })
        await press("회원 고르기")
        expect(view()).toEqual({ chat: false, side: true })
        expect(page.activeElement.getAttribute("aria-label")).toBe("회원과 안내")
        await click(people()[0])
        expect(view()).toEqual({ chat: true, side: false })
        expect(page.activeElement.getAttribute("aria-label")).toBe("비서와 대화")
        expect(text()).toContain("회원 변경")

        await press("안내")
        expect(view()).toEqual({ chat: false, side: true })
        await press("대화로 돌아가기")
        expect(view()).toEqual({ chat: true, side: false })
        expect([questions(), asked()]).toEqual([[], []])
    })

    it("opens the guides for a link to one of them", async () => {
        fakeWindow.location.hash = "#guide-approve"
        await mount(h(HelpClient))
        expect(view()).toEqual({ chat: false, side: true })
        fakeWindow.location.hash = ""
        await act(async () => fakeWindow.emit("hashchange"))
        expect(view()).toEqual({ chat: true, side: false })
    })
})

describe("members with the same name", () => {
    it("reads nobody until the trainer picks one, also when the question names them", async () => {
        server.links = [link(LINK), link(TWIN, "튼튼", "2026-12-20T03:00:00Z")]
        server.ask = {
            answer: "이번 달에 공유된 운동한 날은 1일이에요.",
            topic: "WORKOUT_DATES",
            period: "THIS_MONTH",
            mode: "LOCAL",
            sources: [{ title: "공유된 완료 운동", path: "/trainer/shares" }],
            rows: [{ label: "12월 21일", value: "완료" }],
            suggestions: [],
        }
        await mount(h(HelpClient))
        expect(new Set(people().map(nameOf)).size).toBe(2)
        await type("질문", "튼튼 이번 달 운동 며칠 했어?")
        await press("질문하기")
        expect(pressed()).toEqual([])
        expect(button(ASK.WORKOUT_DATES).disabled).toBe(true)
        expect([questions(), asked(), summaryReads()]).toEqual([[], [], []])

        const offered = people(chat())
        const chosen = nameOf(offered[1])
        await click(offered[1])
        expect([questions(), asked(), summaryReads()]).toEqual([[{ question: "회원 이번 달 운동 며칠 했어?", linkId: TWIN }], [], [TWIN]])
        expect(pressed()).toEqual([chosen])
        // The answer says whom it is about, and the question on the screen is still the one that was typed.
        expect(chat().textContent).toContain(chosen)
        expect(chat().textContent).toContain("튼튼 이번 달 운동 며칠 했어?")
        expect(chat().textContent).toContain("이번 달에 공유된 운동한 날은 1일이에요.")
        expect(hrefs()).toContain("/trainer/shares")
    })

    it("keeps the label of two people connected in the same second when the server lists them the other way round", async () => {
        const twins = [link(LINK, "튼튼", "2026-12-20T03:00:05Z"), link(TWIN, "튼튼", "2026-12-20T03:00:05Z")]
        server.links = twins
        server.insights[TWIN].ENERGY_DEFICIT = energy(777)
        await mount(h(HelpClient))
        const chosen = nameOf(people()[1])
        await click(people()[1])
        await press(ASK.ENERGY_DEFICIT)
        server.links = [...twins].reverse()
        await wait(POLL_MS)
        expect(asked(LINK)).toEqual([])
        expect(pressed()).toEqual([chosen])
        expect(chat().textContent).toContain(`${chosen} · ${ASK.ENERGY_DEFICIT}`)
    })

    it("shows neither a late answer nor a late PT summary of the first under the second", async () => {
        const [lateAnswer, lateSummary] = [deferred(), deferred()]
        server.links = [link(LINK), link(TWIN, "튼튼", "2026-12-20T03:00:00Z")]
        server.sessions[LINK] = lateSummary.promise
        server.insights[LINK].ENERGY_DEFICIT = lateAnswer.promise
        server.insights[TWIN].ENERGY_DEFICIT = energy(222)
        await ask("ENERGY_DEFICIT")
        await click(people()[1])
        expect(chat().textContent).not.toContain(ASK.ENERGY_DEFICIT)
        await press(ASK.ENERGY_DEFICIT)
        lateAnswer.resolve(energy(777))
        lateSummary.resolve(summary(3))
        await settle()
        expect(text()).toContain("222kcal")
        expect(text()).toContain("잔여8회")
        expect(text()).not.toMatch(/777|잔여3회/)
    })
})

describe("ended, refused and changed access", () => {
    it.each([403, 404])("shows no other answer after a %d until the link was confirmed again", async (status) => {
        server.insights[LINK] = { ENERGY_DEFICIT: energy(777), WORKOUT_DATES: status }
        await ask("ENERGY_DEFICIT")
        expect(text()).toContain("777kcal")
        const links = deferred()
        server.links = links.promise
        await press(ASK.WORKOUT_DATES)
        expect(text()).toContain("지금은 볼 수 없어요")
        expect(text()).not.toContain("777")
        links.resolve([])
        await settle()
        expect(text()).toContain("연결이 끝났어요")
        expect(text()).not.toMatch(/777|튼튼|잔여/)
        expect(asked()).toEqual(["ENERGY_DEFICIT", "WORKOUT_DATES"])
    })

    it("shows no answer after the PT summary was refused until the link was confirmed, then asks again once", async () => {
        server.insights[LINK].ENERGY_DEFICIT = energy(777)
        await ask("ENERGY_DEFICIT")
        const links = deferred()
        server.links = links.promise
        server.sessions[LINK] = 404
        await press("PT 수업 요약 새로고침")
        expect(text()).toContain("수업 내역을 볼 수 없어요")
        expect(text()).not.toMatch(/777|잔여\d/)
        links.resolve([link(LINK)])
        await settle()
        expect(text()).toContain("777kcal")
        expect(asked()).toEqual(["ENERGY_DEFICIT", "ENERGY_DEFICIT"])
        expect(summaryReads()).toHaveLength(2)
    })

    it.each<[string, unknown[][]]>([
        ["was seen as ended first", [[], [link(LINK, "튼튼", "2026-12-29T00:30:00Z")]]],
        ["was approved again between two checks", [[link(LINK, "튼튼", "2026-12-29T00:30:00Z")]]],
    ])("does not carry a member over to a new approval under the same id that %s", async (_name, rounds) => {
        const late = deferred()
        server.insights[LINK] = { WORKOUT_DATES: insight("WORKOUT_DATES", { evidenceDays: 1, dates: ["2026-12-03"] }), ENERGY_DEFICIT: late.promise }
        await ask("WORKOUT_DATES", "ENERGY_DEFICIT")
        expect(text()).toContain("12월 3일 (목)")
        for (const links of rounds) {
            server.links = links
            await wait(POLL_MS)
            expect(text()).toContain("연결이 끝났어요")
            expect(text()).not.toMatch(/12월 3일|잔여/)
        }
        late.resolve(energy(777))
        await settle()
        expect(people()).toHaveLength(1)
        expect(pressed()).toEqual([])
        expect(text()).not.toMatch(/777|12월 3일|잔여/)
        expect(asked()).toEqual(["WORKOUT_DATES", "ENERGY_DEFICIT"])
        expect(summaryReads()).toHaveLength(1)
    })

    it("shows the next account nothing of the last one, in either direction", async () => {
        const [lateAnswer, lateSummary] = [deferred(), deferred()]
        server.sessions[LINK] = lateSummary.promise
        server.insights[LINK] = { WORKOUT_DATES: insight("WORKOUT_DATES", { evidenceDays: 1, dates: ["2026-12-03"] }), ENERGY_DEFICIT: lateAnswer.promise }
        await ask("WORKOUT_DATES", "ENERGY_DEFICIT")
        const signIn = async (account: string, links: unknown[]) => {
            login(account)
            auth.token = tokenFor(account)
            server.links = links
            await act(async () => fakeWindow.emit("storage", { key: "auth-storage" }))
            await settle()
        }
        const before = [...asked(LINK), ...summaryReads(LINK)].length
        await signIn(OTHER, [link("link-z", "새벽")])
        lateAnswer.resolve(energy(777))
        lateSummary.resolve(summary(3))
        await settle()
        await wait(POLL_MS)
        expect(text()).toContain("새벽")
        expect(text()).not.toMatch(/튼튼|777|12월 3일|잔여/)
        expect([...asked(LINK), ...summaryReads(LINK)]).toHaveLength(before)

        await signIn(ME, [link(LINK)])
        expect(people()).toHaveLength(1)
        expect(pressed()).toEqual([])
        expect(text()).not.toMatch(/새벽|777|12월 3일|잔여/)
    })
})

describe("Korean calendar", () => {
    const MOMENTS: [number, [InsightTopic, string, string, string][]][] = [
        [
            Date.UTC(2026, 11, 31, 14, 59, 59), // Thursday, the last second of the year
            [
                ["WORKOUT_DATES", "2026-12-01", "2026-12-31", "2026년 12월 1일 (화) ~ 12월 31일 (목)"],
                ["PT_NEXT_WEEK", "2027-01-04", "2027-01-10", "2027년 1월 4일 (월) ~ 1월 10일 (일)"],
                ["ENERGY_DEFICIT", "2026-12-28", "2026-12-31", "2026년 12월 28일 (월) ~ 12월 31일 (목)"],
            ],
        ],
        [
            Date.UTC(2026, 11, 31, 15, 0, 0), // Friday, the first second of the next one
            [
                ["WORKOUT_DATES", "2027-01-01", "2027-01-01", "2027년 1월 1일 (금) ~ 1월 1일 (금)"],
                ["PT_NEXT_WEEK", "2027-01-04", "2027-01-10", "2027년 1월 4일 (월) ~ 1월 10일 (일)"],
                ["ENERGY_DEFICIT", "2026-12-28", "2027-01-01", "2026년 12월 28일 (월) ~ 2027년 1월 1일 (금)"],
            ],
        ],
        [
            Date.UTC(2027, 0, 3, 15, 0, 0), // Monday, its first second
            [
                ["WORKOUT_DATES", "2027-01-01", "2027-01-04", "2027년 1월 1일 (금) ~ 1월 4일 (월)"],
                ["PT_NEXT_WEEK", "2027-01-11", "2027-01-17", "2027년 1월 11일 (월) ~ 1월 17일 (일)"],
                ["ENERGY_DEFICIT", "2027-01-04", "2027-01-04", "2027년 1월 4일 (월) ~ 1월 4일 (월)"],
            ],
        ],
    ]

    // The runner itself is in Korea and ignores TZ, so local time would look right here. Not using it at all is what is checked.
    it("follows the day in Korea across month, year and week, and never reads the browser's own time zone", async () => {
        const local = (["getFullYear", "getMonth", "getDate", "getDay", "getHours", "getMinutes", "getTimezoneOffset", "toDateString", "toLocaleString", "toLocaleDateString", "toLocaleTimeString"] as const).map(
            (method) => vi.spyOn(Date.prototype, method),
        )
        try {
            for (const [now, answers] of MOMENTS) {
                vi.setSystemTime(now)
                for (const [topic, from, to] of answers) server.insights[LINK][topic] = plainAnswer(topic, from, to)
                await ask("WORKOUT_DATES", "PT_NEXT_WEEK", "ENERGY_DEFICIT")
                for (const [, , , label] of answers) expect(chat().textContent).toContain(label)
                expect(chat().textContent).not.toContain(REFUSED)
                await unmount()
            }
            for (const method of local) expect(method).not.toHaveBeenCalled()
            // The spies do see a local read, so the line above means something.
            new Date().getHours()
            expect(local[4]).toHaveBeenCalledOnce()
        } finally {
            for (const method of local) method.mockRestore()
        }
    })

    it.each<[string, number, InsightTopic, string, string]>([
        ["last month on the 1st", Date.UTC(2027, 0, 1, 1), "WORKOUT_DATES", "2026-12-01", "2026-12-31"],
        ["this week's PT on a Monday", Date.UTC(2027, 0, 4, 1), "PT_NEXT_WEEK", "2027-01-04", "2027-01-10"],
        ["this week's PT six minutes into Monday", Date.UTC(2027, 0, 3, 15, 6), "PT_NEXT_WEEK", "2027-01-04", "2027-01-10"],
        ["the PT of the week after next on a Sunday", Date.UTC(2027, 0, 3, 1), "PT_NEXT_WEEK", "2027-01-11", "2027-01-17"],
        ["last week's energy on a Monday", Date.UTC(2027, 0, 4, 1), "ENERGY_DEFICIT", "2026-12-28", "2027-01-03"],
    ])("does not show %s under the heading of the period that was asked for", async (_name, now, topic, from, to) => {
        vi.setSystemTime(now)
        server.insights[LINK][topic] = plainAnswer(topic, from, to)
        await ask(topic)
        expect(chat().textContent).toContain(REFUSED)
        // "한국 시간" is next to the period of every answer that is shown. The member's own label contains a date.
        expect(chat().textContent).not.toMatch(/한국 시간|\d건|kcal/)
    })

    it("accepts an answer that crossed midnight under its own dates, and asks for the new week with the next check", async () => {
        vi.setSystemTime(Date.UTC(2027, 0, 3, 14, 59, 50)) // Sunday, ten seconds before Monday
        const late = deferred()
        server.insights[LINK].PT_NEXT_WEEK = late.promise
        await ask("PT_NEXT_WEEK")
        await wait(15_000)
        late.resolve(plainAnswer("PT_NEXT_WEEK", "2027-01-04", "2027-01-10"))
        await settle()
        expect(chat().textContent).toContain("2027년 1월 4일 (월) ~ 1월 10일 (일)")
        server.insights[LINK].PT_NEXT_WEEK = plainAnswer("PT_NEXT_WEEK", "2027-01-11", "2027-01-17")
        await wait(POLL_MS)
        expect(chat().textContent).toContain("2027년 1월 11일 (월) ~ 1월 17일 (일)")
        expect(chat().textContent).not.toContain("1월 4일")
    })
})

describe("PT of next week", () => {
    const pt = (confirmed: number | null, pending: number | null, evidenceDays: number, ...days: string[]) =>
        insight("PT_NEXT_WEEK", { confirmed, pending, evidenceDays, dates: days.map((day) => `2027-01-${day}`), source: "/pt-calendar" })

    it("keeps confirmed and pending apart and counts a day that has both once", async () => {
        server.insights[LINK].PT_NEXT_WEEK = pt(2, 1, 2, "05", "05", "07")
        await ask("PT_NEXT_WEEK")
        const answer = chat().textContent
        expect(answer).toContain("확정2건대기1건")
        expect(answer).toContain("일정이 있는 날은 2일")
        expect(answer.match(/1월 5일/g)).toHaveLength(1)
        expect(answer).not.toMatch(/3건|3일/)
    })

    it.each<[string, unknown]>([
        ["more days than its dates", pt(2, 1, 3, "05", "07")],
        ["fewer days than its dates", pt(2, 1, 1, "05", "07")],
        ["one date counted twice", pt(1, 1, 2, "05", "05")],
        ["more dates than lessons", pt(1, 0, 2, "05", "07")],
        ["a date without any lesson", pt(0, 0, 1, "05")],
        ["more days than lessons, without dates", pt(1, 0, 3)],
        ["a confirmed count without a pending one", pt(2, null, 1, "05")],
    ])("shows no figure of an answer with %s", async (_name, answer) => {
        server.insights[LINK].PT_NEXT_WEEK = answer
        await ask("PT_NEXT_WEEK")
        expect(chat().textContent).toContain(REFUSED)
        expect(chat().textContent).not.toMatch(/\d건|1월 5일/)
    })

    it.each([0, 3])("says that the dates are missing instead of naming a number of days when only %i was claimed", async (evidenceDays) => {
        server.insights[LINK].PT_NEXT_WEEK = pt(2, 1, evidenceDays)
        await ask("PT_NEXT_WEEK")
        expect(chat().textContent).toContain("확정2건대기1건")
        expect(chat().textContent).toContain("근거 날짜는 전달받지 못했어요")
        expect(chat().textContent).not.toMatch(/(^|[^\d])[03]일/)
    })

    it("does not count an unavailable calendar as no lessons", async () => {
        server.insights[LINK].PT_NEXT_WEEK = insight("PT_NEXT_WEEK", { available: false, reason: "일정을 확인할 수 없어요." })
        await ask("PT_NEXT_WEEK")
        expect(chat().textContent).toContain("0이라는 뜻이 아니에요")
        expect(chat().textContent).not.toMatch(/\d건/)
    })

    it("stands beside a read-only summary card with its own week and an unregistered count that is not zero", async () => {
        const ended: Appointment = { id: "apt-1", linkId: LINK, date: "2026-12-29", startTime: "08:00", endTime: "09:00", status: "CONFIRMED", version: 2 }
        server.sessions[LINK] = summary(null, { weekConfirmed: 4, weekPending: 3, unprocessed: [ended], unprocessedCount: 1 })
        server.insights[LINK].PT_NEXT_WEEK = pt(1, 2, 3, "05", "06", "07")
        await ask("PT_NEXT_WEEK")
        expect(chat().textContent).toContain("확정1건대기2건")
        expect(text()).toContain("이번 주 확정4건이번 주 대기3건")
        expect(text()).toContain("미처리 수업 1건")
        expect(text()).toContain("잔여미등록")
        expect(text()).not.toMatch(/잔여0|등록0회/)
        expect(names().filter((name) => WRITES.test(name))).toEqual([])
        expect(hrefs()).toContain("/pt-calendar")

        server.sessions[LINK] = 500
        await press("PT 수업 요약 새로고침")
        expect(text()).toContain("확인되지 않은 횟수는 보여 주지 않아요")
        expect(text()).not.toMatch(/이번 주 확정\d|잔여/)
        expect(chat().textContent).toContain("확정1건대기2건")
    })
})

describe("energy", () => {
    /** Fields a client could be tempted to subtract. The contract has none of them. */
    const OTHER_DATA = { intakeKcal: 1800, targetKcal: 2300, tdeeKcal: 2500 }

    it("names the days it covers and the days it leaves out", async () => {
        server.insights[LINK].ENERGY_DEFICIT = energy(1234)
        await ask("ENERGY_DEFICIT")
        expect(chat().textContent).toContain("1,234kcal")
        expect(chat().textContent).toContain("2일 중 1일만 계산했어요")
        expect(chat().textContent).toMatch(/나머지 1일은 .*0으로 채우지 않았어요/)
    })

    it("does not speak of left-out days when every day is covered", async () => {
        server.insights[LINK].ENERGY_DEFICIT = insight("ENERGY_DEFICIT", { deficitKcal: 1234, evidenceDays: 2, dates: ["2026-12-28", "2026-12-29"] })
        await ask("ENERGY_DEFICIT")
        expect(chat().textContent).toContain("2일 중 2일")
        expect(chat().textContent).not.toMatch(/2일만|나머지/)
    })

    it("says that the dates of its evidence are missing", async () => {
        server.insights[LINK].ENERGY_DEFICIT = insight("ENERGY_DEFICIT", { deficitKcal: 1234, evidenceDays: 1 })
        await ask("ENERGY_DEFICIT")
        expect(chat().textContent).toContain("2일 중 1일")
        expect(chat().textContent).toContain("근거 날짜는 전달받지 못했어요")
    })

    it("stays unavailable next to workouts, PT and stray amounts, and is asked for only on request", async () => {
        server.insights[LINK] = {
            WORKOUT_DATES: insight("WORKOUT_DATES", { evidenceDays: 1, dates: ["2026-12-28"], deficitKcal: 555, ...OTHER_DATA }),
            PT_NEXT_WEEK: insight("PT_NEXT_WEEK", { confirmed: 0, pending: 0, deficitKcal: 555, ...OTHER_DATA }),
            ENERGY_DEFICIT: insight("ENERGY_DEFICIT", { available: false, reason: "하루 섭취량이 모두 공유되지 않았어요.", ...OTHER_DATA }),
        }
        await ask("WORKOUT_DATES", "PT_NEXT_WEEK")
        expect(asked()).toEqual(["WORKOUT_DATES", "PT_NEXT_WEEK"])
        expect(text()).not.toMatch(/kcal|555/)
        await press(ASK.ENERGY_DEFICIT)
        expect(chat().textContent).toContain("계산할 수 없어요")
        expect(chat().textContent).toContain("0이라는 뜻이 아니에요")
        expect(text()).not.toMatch(/kcal|555|700|500|1,?800|2,?300|2,?500/)
    })

    it.each<[string, object]>([
        ["no amount", { deficitKcal: null, evidenceDays: 1 }],
        ["an amount as text", { deficitKcal: "700", evidenceDays: 1 }],
        ["zero without a day of evidence", { deficitKcal: 0, evidenceDays: 0 }],
        ["a count that its dates contradict", { deficitKcal: 700, evidenceDays: 2, dates: ["2026-12-28"] }],
    ])("computes nothing itself for an answer with %s", async (_name, over) => {
        server.insights[LINK].ENERGY_DEFICIT = insight("ENERGY_DEFICIT", { ...OTHER_DATA, ...over })
        await ask("ENERGY_DEFICIT")
        expect(chat().textContent).toContain(REFUSED)
        expect(text()).not.toMatch(/kcal|700/)
    })
})

/* ---------- a DOM just large enough for React, as in trainer-coach-integration.test.ts ---------- */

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
    getElementById() {
        return null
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
    location: { protocol: "http:", pathname: "/trainer/help", search: "", hash: "", reload: () => {} },
    history: { replaceState: vi.fn() },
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
    vi.stubGlobal("HTMLDetailsElement", class {})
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
const nameOf = (el: FakeElement) => el.getAttribute("aria-label") ?? el.textContent
const buttons = (within: FakeNode = page.body) => walk(within).filter((el) => el.tagName === "BUTTON")
const names = () => buttons().map(nameOf)
const hrefs = () => walk(page.body).flatMap((el) => (el.tagName === "A" ? [el.getAttribute("href") ?? ""] : []))
/** The conversation, without the PT summary card and the buttons below it. */
const chat = () => walk(page.body).find((el) => el.getAttribute("role") === "log")!
const people = (within?: FakeNode) => buttons(within).filter((el) => /^(튼튼|새벽) · .*연결/.test(nameOf(el)))
const pressed = () => people().filter((el) => el.getAttribute("aria-pressed") === "true").map(nameOf)

function named(tag: string, name: string): FakeElement {
    const found = walk(page.body).filter((el) => el.tagName === tag && nameOf(el) === name)
    if (found.length !== 1) throw new Error(`${found.length} ${tag} named "${name}" among: ${names().join(" | ")}`)
    return found[0]
}
const button = (name: string) => named("BUTTON", name)

function dispatch(target: FakeNode, type: string, init: Record<string, unknown> = {}) {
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
        ...init,
    }
    const visit = (nodes: FakeNode[], capture: boolean) => {
        for (const node of nodes) for (const item of [...node.listeners]) if (!stopped && item.type === type && item.capture === capture) item.run(event)
    }
    visit([...path].reverse(), true)
    visit(path, false)
    return event
}

async function click(el: FakeElement) {
    if (el.disabled) throw new Error(`"${nameOf(el)}" is disabled`)
    await act(async () => {
        dispatch(el, "click")
        if (el.getAttribute("type") !== "submit") return
        let form: FakeNode | null = el
        while (form && form.nodeName !== "FORM") form = form.parentNode
        if (form) dispatch(form, "submit")
    })
    await settle()
}
const press = (name: string) => click(button(name))

async function type(label: string, value: string) {
    const el = named("TEXTAREA", label)
    await act(async () => {
        el.value = value
        dispatch(el, "input")
    })
}
