import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { createElement, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import helpApi from "@/app/trainer/help/helpApi"
import HelpClient, { HelpContent } from "@/app/trainer/help/HelpClient"
import { type InsightTopic, parseGuides, parseInsight } from "@/app/trainer/help/helpContract"
import { memberLabels, sourceView } from "@/app/trainer/help/helpText"
import { missingGuideAnchor, revealLinkedGuide } from "@/app/trainer/help/GuideLibrary"
import { readQuestion } from "@/app/trainer/help/helpQuestion"
import { availableTopics, GUIDE_SCREENS, isHelpEnabled, screenName } from "@/app/trainer/help/helpRoutes"
import { createHelpSession, type HelpSession, POLL_MS } from "@/app/trainer/help/helpSession"
import TrainerHelpPage from "@/app/trainer/help/page"
import { ContractError, type TrainerLink } from "@/app/trainer/contract"
import { isDemoMode } from "@/utils/demoMode"

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false }))

/**
 * The sanitized copy has no shared UI kit, no utils and few packages. These stand-ins follow how the other trainer
 * screens use them, and give way to the real module wherever it exists.
 */
const orElse = vi.hoisted(
    () =>
        (standIn: () => object | Promise<object>) =>
        async (load: () => Promise<object>): Promise<object> => {
            try {
                return await load()
            } catch {
                return standIn()
            }
        },
)
vi.mock(
    "jwt-decode",
    orElse(() => ({ jwtDecode: (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) })),
)
vi.mock("lucide-react", orElse(() => ({ ArrowLeft: () => null, BookOpen: () => null, Check: () => null, ChevronDown: () => null, ChevronLeft: () => null, Send: () => null, X: () => null, Copy: () => null, PenLine: () => null, Play: () => null })))
vi.mock(
    "@/utils/date",
    orElse(() => ({ getKstToday: () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10) })),
)
vi.mock(
    "@/utils/accountScopedStorage",
    orElse(() => ({ normalizeAccountId: (id?: string) => id?.trim().toLowerCase() || null })),
)
vi.mock(
    "@/utils/activeWorkout",
    orElse(() => ({ httpStatusOf: (error?: { response?: { status?: number } }) => error?.response?.status ?? null })),
)
vi.mock(
    "@/lib/axios/authRedirect",
    orElse(() => ({ buildLoginUrl: (path: string) => `/login?next=${encodeURIComponent(path)}` })),
)
vi.mock("@/utils/displayLabels", orElse(() => ({ setTypeLabel: String })))
vi.mock("@/utils/routeLine", orElse(() => ({ lineForRoutine: () => null })))
vi.mock("@/utils/routineProgramCreation", orElse(() => ({ getRoutineProgramDisplay: () => ({}) })))
vi.mock("@/utils/routinePlay", orElse(() => ({ PLAYER_PATH: "" })))
vi.mock("@/utils/programContext", orElse(() => ({ clearProgramContext: () => {} })))
vi.mock("@/app/admin/ai-budget/AiBudgetAdminEntry", orElse(() => ({ AiBudgetAdminEntry: () => null })))
vi.mock(
    "@/components/ui",
    orElse(async () => {
        const { createElement: h } = await import("react")
        type Props = Record<string, never> & { children?: React.ReactNode }
        const block = ({ title, body, action, children }: Props) => h("section", null, title && h("h2", null, title), body && h("p", null, body), action, children)
        const button = ({ children, disabled, pressed, type }: Props) => h("button", { type: type ?? "button", disabled, "aria-pressed": pressed }, children)
        return {
            Section: block,
            Surface: block,
            Notice: block,
            EmptyState: block,
            Button: button,
            ToggleChip: button,
            ButtonLink: ({ href, children }: Props) => h("a", { href }, children),
            Tag: ({ children }: Props) => h("span", null, children),
            Skeleton: () => h("div"),
            TextField: ({ label, hint, value }: Props) => h("label", null, label, hint, h("input", { value, readOnly: true })),
        }
    }),
)

vi.mock("@/store/authStore", () => ({ useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: vi.fn(() => false) }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))
vi.mock("@/lib/api/routine/routineApiClient", () => ({ default: { getMyFinals: vi.fn(), createManualDraft: vi.fn() } }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn() }),
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("next/link", async () => {
    const react = await import("react")
    return { default: ({ href, children }: { href: string; children?: React.ReactNode }) => react.createElement("a", { href }, children) }
})

const http = AxiosController as unknown as Record<"get" | "post" | "put" | "delete", ReturnType<typeof vi.fn>>

const TRAINER = "trainer-a@example.invalid"
const OTHER = "trainer-b@example.invalid"
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (sub: string, claims: object = {}) => `${encode({ alg: "none" })}.${encode({ sub, ...claims })}.sig`
const httpError = (status: number) => Object.assign(new Error("http"), { response: { status, data: { message: "서버 내부 내용" } } })

const guide = (id: string, title: string, path: string, over: object = {}) => ({
    id,
    title,
    role: "TRAINER",
    version: "2026.12",
    path,
    conditions: `${title} 조건 문단`,
    steps: [`${title} 첫째 단계`, `${title} 둘째 단계`],
    limitations: `${title} 제한 문단`,
    source: `/trainer/help#guide-${id}`,
    ...over,
})
const APPROVE = guide("approve", "회원 신청 승인하기", "/trainer/members", { steps: ["참여 코드를 만들어요.", "목록에서 승인을 눌러요."] })
const SHARES = guide("shares", "공유받은 기록 보기", "/trainer/shares", { limitations: "회원이 직접 고른 항목만 보여요." })
const INVITE = guide("invite", "루틴 초대 코드 보내기", "/trainer")
const PT = guide("pt", "PT 일정 제안하기", "/pt-calendar")
const GUIDES = [APPROVE, SHARES, INVITE]

const link = (linkId: string, partnerAlias: string, createdAt = "2026-12-01T01:00:00.000Z"): TrainerLink => ({ linkId, partnerAlias, createdAt })
const SKY = link("link-sky", "하늘")
const SEA = link("link-sea", "바다", "2026-12-02T01:00:00.000Z")

/** 2026-12-29 (Tuesday), noon in Korea. */
const NOW = new Date("2026-12-29T03:00:00Z")
const RANGE: Record<InsightTopic, { from: string; to: string }> = {
    WORKOUT_DATES: { from: "2026-12-01", to: "2026-12-29" },
    PT_NEXT_WEEK: { from: "2027-01-04", to: "2027-01-10" },
    ENERGY_DEFICIT: { from: "2026-12-28", to: "2026-12-29" },
}
const insight = (topic: InsightTopic, over: object = {}) => ({
    topic,
    ...RANGE[topic],
    source: "공유된 완료 운동",
    available: true,
    evidenceDays: 0,
    dates: [] as string[],
    confirmed: null,
    pending: null,
    deficitKcal: null,
    reason: null,
    ...over,
})
const workouts = (...dates: string[]) => insight("WORKOUT_DATES", { dates, evidenceDays: dates.length })

function deferred<T>() {
    let resolve!: (value: T) => void
    let reject!: (cause: unknown) => void
    const promise = new Promise<T>((yes, no) => {
        resolve = yes
        reject = no
    })
    return { promise, resolve, reject }
}

const html = (element: ReactElement) => renderToStaticMarkup(element)
const flush = () => vi.advanceTimersByTimeAsync(0)

let stored: Map<string, string>
let page: EventTarget & { visibilityState: string }
let browser: EventTarget
const setItem = vi.fn()

function login(sub: string | null) {
    stored.set("auth-storage", JSON.stringify({ state: { token: sub && tokenFor(sub) }, version: 0 }))
}
function show(visibilityState: "visible" | "hidden") {
    page.visibilityState = visibilityState
    page.dispatchEvent(new Event("visibilitychange"))
}

/** Each entry answers one endpoint. A test replaces only what it is about. */
let server: {
    me: () => unknown
    links: () => unknown
    guides: () => unknown
    search: (body: { question: string }) => unknown
    insight: (body: { topic: InsightTopic }, url: string) => unknown
    ask: () => unknown
}

beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    vi.clearAllMocks()
    vi.mocked(isDemoMode).mockReturnValue(false)
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_TRAINER_HELP_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "true")

    stored = new Map()
    const localStorage = { getItem: (key: string) => stored.get(key) ?? null, setItem, removeItem: vi.fn() }
    browser = Object.assign(new EventTarget(), { localStorage, sessionStorage: { getItem: () => null, setItem }, location: { hash: "" } })
    page = Object.assign(new EventTarget(), { visibilityState: "visible" })
    vi.stubGlobal("window", browser)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", localStorage)
    login(TRAINER)
    auth.token = tokenFor(TRAINER)
    auth.isLoading = false

    server = {
        me: () => ({ role: "TRAINER", applicationStatus: "APPROVED" }),
        links: () => [SKY, SEA],
        guides: () => GUIDES,
        search: ({ question }) => ({ results: GUIDES.filter((item) => item.title === question) }),
        insight: ({ topic }) => insight(topic, topic === "PT_NEXT_WEEK" ? { confirmed: 0, pending: 0 } : topic === "ENERGY_DEFICIT" ? { deficitKcal: 0, evidenceDays: 1 } : {}),
        // The assistant itself is covered by trainer-coach-assistant.test.ts.
        ask: () => {
            throw httpError(503)
        },
    }
    http.get.mockImplementation(async (url: string) => {
        if (url === "/api/trainer/me") return server.me()
        if (url === "/api/trainer/links") return server.links()
        if (url === "/api/trainer/help/guides") return server.guides()
        throw new Error(`unexpected GET ${url}`)
    })
    http.post.mockImplementation(async (url: string, body: never) => {
        if (url === "/api/trainer/help/search") return server.search(body)
        if (url === "/api/trainer/help/ask") return server.ask()
        if (/^\/api\/trainer\/help\/links\/[^/]+\/insights$/.test(url)) return server.insight(body, url)
        throw new Error(`unexpected POST ${url}`)
    })
})
afterEach(() => {
    stop?.()
    stop = null
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

let stop: (() => void) | null = null
async function open(): Promise<HelpSession> {
    const session = createHelpSession(TRAINER)
    stop = session.start()
    await flush()
    return session
}
const markup = (session: HelpSession) => html(createElement(HelpContent, { state: session.getState(), session }))
const calls = (method: "get" | "post", part: string) => http[method].mock.calls.filter(([url]) => String(url).includes(part))
const answers = (session: HelpSession) => session.getState().turns.map((turn) => turn.reply)
const shownInsight = (session: HelpSession) => {
    const reply = answers(session).find((item) => item.kind === "insight")
    return reply?.kind === "insight" ? reply : null
}

describe("flags and entry", () => {
    it.each([
        ["true", "", false],
        ["", "true", false],
        ["true", "TRUE", false],
        ["true", "1", false],
        ["true", " true", false],
        ["true", "true", true],
    ])("trainer=%j help=%j -> %s", (trainer, help, on) => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", trainer)
        vi.stubEnv("NEXT_PUBLIC_TRAINER_HELP_ENABLED", help)
        expect(isHelpEnabled()).toBe(on)
        if (on) expect(() => TrainerHelpPage()).not.toThrow()
        else expect(() => TrainerHelpPage()).toThrow("NOT_FOUND")
    })

    it("sends nothing when the feature is off, in demo mode or for another account", async () => {
        const all = () => [
            helpApi.me(TRAINER),
            helpApi.links(TRAINER),
            helpApi.guides(TRAINER),
            helpApi.search(TRAINER, parseGuides(GUIDES).guides[0]),
            helpApi.insight(TRAINER, SKY.linkId, "WORKOUT_DATES"),
            helpApi.ask(TRAINER, { question: "질문", linkId: null, context: null }),
        ]
        const refused = async () => {
            for (const result of await Promise.allSettled(all())) expect(result.status).toBe("rejected")
        }
        vi.stubEnv("NEXT_PUBLIC_TRAINER_HELP_ENABLED", "")
        await refused()
        vi.stubEnv("NEXT_PUBLIC_TRAINER_HELP_ENABLED", "true")
        vi.mocked(isDemoMode).mockReturnValue(true)
        await refused()
        vi.mocked(isDemoMode).mockReturnValue(false)
        login(OTHER)
        await refused()
        expect(http.get).not.toHaveBeenCalled()
        expect(http.post).not.toHaveBeenCalled()
    })

    it("asks a signed-out visitor to log in and come back, and turns a demo account away", () => {
        auth.token = null
        expect(html(createElement(HelpClient))).toContain('href="/login?next=%2Ftrainer%2Fhelp"')
        auth.token = tokenFor(TRAINER, { demo: true })
        const refused = html(createElement(HelpClient))
        expect(refused).toContain("다시 로그인해 주세요")
        expect(refused).toContain('href="/login?next=%2Ftrainer%2Fhelp"')
        expect(refused).not.toContain("테스트 모드")
    })
})

describe("role", () => {
    it.each([
        ["MEMBER", "NONE"],
        ["MEMBER", "APPROVED"],
        ["ADMIN", "NONE"],
    ])("%s/%s sees no help and nothing else is requested", async (role, applicationStatus) => {
        server.me = () => ({ role, applicationStatus })
        const session = await open()
        expect(session.getState().access).toBe("denied")
        expect(http.get.mock.calls.map(([url]) => url)).toEqual(["/api/trainer/me"])
        expect(markup(session)).not.toMatch(/하늘|승인하기|질문/)
    })

    it.each(["NONE", "REVOKED"])("opens for a trainer whose role was given directly, with the old application state %s", async (applicationStatus) => {
        server.me = () => ({ role: "TRAINER", applicationStatus })
        expect((await open()).getState().access).toBe("ready")
    })

    it("closes everything when the role is lost while the screen is open", async () => {
        const session = await open()
        session.askMember("WORKOUT_DATES", SKY.linkId)
        await flush()
        server.me = () => ({ role: "MEMBER", applicationStatus: "REVOKED" })
        await vi.advanceTimersByTimeAsync(POLL_MS)
        expect(session.getState()).toMatchObject({ access: "denied", links: null, guides: null, member: null, turns: [] })
    })
})

describe("guide documents", () => {
    it("keeps only trainer guides with evidence, a working screen and their own anchor", () => {
        const broken = [
            guide("member", "회원용", "/trainer/members", { role: "MEMBER" }),
            guide("admin", "운영", "/admin/accounts"),
            guide("script", "링크", "javascript:alert(1)"),
            guide("proto", "링크", "constructor"),
            guide("outside", "링크", "//evil.example/trainer"),
            guide("gone", "없는 화면", "/trainer/unknown"),
            guide("anchor", "다른 앵커", "/trainer", { source: "/trainer/help#guide-approve" }),
            guide("nosource", "근거 없음", "/trainer", { source: "" }),
            guide("nosteps", "단계 없음", "/trainer", { steps: [] }),
            guide("blank", "빈 단계", "/trainer", { steps: ["하나", " "] }),
            guide("nolimit", "제한 없음", "/trainer", { limitations: undefined }),
            guide("noversion", "버전 없음", "/trainer", { version: "" }),
            guide('x"onclick', "나쁜 식별자", "/trainer"),
            null,
        ]
        const { guides, withheld } = parseGuides([APPROVE, ...broken])
        expect(guides.map((item) => item.id)).toEqual(["approve"])
        expect(withheld).toBe(broken.length)
        expect(() => parseGuides({ results: [] })).toThrow(ContractError)
    })

    it("withholds two guides that claim one anchor, because a citation could point at either", () => {
        expect(parseGuides([APPROVE, { ...SHARES, id: "approve", source: APPROVE.source }])).toEqual({ guides: [], withheld: 2 })
    })

    it("drops fields outside the contract", () => {
        expect(JSON.stringify(parseGuides([{ ...APPROVE, operatorNote: "SECRET" }]))).not.toContain("SECRET")
    })

    it("offers the PT guide and PT question only while PT is on", () => {
        expect(parseGuides([PT]).guides).toHaveLength(1)
        expect(availableTopics()).toContain("PT_NEXT_WEEK")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "false")
        expect(parseGuides([PT]).guides).toHaveLength(0)
        expect(availableTopics()).toEqual(["WORKOUT_DATES", "ENERGY_DEFICIT"])
        expect(screenName("/pt-calendar")).toBeNull()
    })

    it("links only to screens that exist in this app", () => {
        const file = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url).href)
        // The copy lists pages it leaves out in ROUTES.txt. The full app has the pages themselves.
        const inventory = existsSync(file("ROUTES.txt")) ? readFileSync(file("ROUTES.txt"), "utf8").split(/\r?\n/) : []
        const exists = (path: string) => existsSync(file(`app${path}/page.tsx`)) || inventory.includes(`app${path}/page.tsx`)
        expect(GUIDE_SCREENS.size).toBeGreaterThan(0)
        for (const path of GUIDE_SCREENS.keys()) expect(exists(path), path).toBe(true)
        expect(exists("/trainer/unknown")).toBe(false)
        for (const path of GUIDE_SCREENS.keys()) expect(path).not.toMatch(/^\/admin|\/apply$|^\/challenge/)
        for (const path of ["/nutrition", "/ai_quicklog", "/ai_supplement", "/ai_routine", "/ai-budget"]) {
            expect(screenName(path)).toBeTruthy()
            expect(screenName(path + "?next=/admin")).toBeNull()
        }
        expect(screenName("/admin/ai-budget")).toBeNull()
    })

    it("opens and focuses the guide a deep link names, and leaves the page alone otherwise", () => {
        class Details {
            open = false
            scrollIntoView = vi.fn()
            focus = vi.fn()
            querySelector = () => ({ focus: this.focus })
        }
        const approve = new Details()
        vi.stubGlobal("HTMLDetailsElement", Details)
        vi.stubGlobal("document", { getElementById: (id: string) => (id === "guide-approve" ? approve : null) })
        const { location } = browser as unknown as { location: { hash: string } }
        location.hash = "#guide-removed"
        revealLinkedGuide()
        expect(approve.open).toBe(false)
        location.hash = "#guide-approve"
        revealLinkedGuide()
        expect(approve.open).toBe(true)
        expect(approve.scrollIntoView).toHaveBeenCalledOnce()
        expect(approve.focus).toHaveBeenCalledOnce()
    })

    it("renders every guide under the anchor its source names, word for word", async () => {
        const text = markup(await open())
        for (const item of GUIDES) {
            expect(text).toContain(`id="${item.source.split("#")[1]}"`)
            for (const line of [item.title, item.conditions, ...item.steps, item.limitations, item.version]) expect(text).toContain(line)
        }
    })

    it("says so when a deep link names a guide that is not here", () => {
        const { guides } = parseGuides(GUIDES)
        expect(missingGuideAnchor("#guide-approve", guides)).toBe(false)
        expect(missingGuideAnchor("#guide-removed", guides)).toBe(true)
        expect(missingGuideAnchor("", guides)).toBe(false)
        expect(missingGuideAnchor("#other", guides)).toBe(false)
    })

    it("admits that some guides were withheld", async () => {
        server.guides = () => [APPROVE, guide("gone", "없는 화면", "/trainer/unknown")]
        const text = markup(await open())
        expect(text).toContain("1개")
        expect(text).not.toContain("없는 화면")
    })
})

describe("guide answers", () => {
    it("quotes the guide exactly, cites its anchor and links to its screen", async () => {
        const session = await open()
        session.askGuide("approve")
        await flush()
        expect(http.post).toHaveBeenCalledWith("/api/trainer/help/search", { question: APPROVE.title }, expect.anything())
        const answer = markup(session).split("<blockquote")[1].split("</blockquote>")[0]
        for (const line of [APPROVE.conditions, ...APPROVE.steps, APPROVE.limitations]) expect(answer).toContain(line)
        expect(markup(session)).toContain(`cite="${APPROVE.source}"`)
        expect(markup(session)).toContain(`href="${APPROVE.source}"`)
        expect(markup(session)).toContain('href="/trainer/members"')
    })

    it("declines instead of guessing when the server returns no evidence", async () => {
        server.search = () => ({ results: [] })
        const session = await open()
        session.askGuide("approve")
        await flush()
        expect(answers(session)[0]).toMatchObject({ kind: "guide", status: "missing" })
        expect(markup(session)).toContain("추측해서 답하지 않을게요")
        expect(markup(session)).not.toContain("<blockquote")
    })

    it("never quotes a member-only guide that a search returned", async () => {
        server.search = () => ({ results: [APPROVE, guide("member-only", "회원 전용 안내", "/trainer/members", { role: "MEMBER" })] })
        const session = await open()
        session.askGuide("approve")
        await flush()
        expect(markup(session)).not.toContain("회원 전용 안내")
    })

    it("quotes the current text when the guide changed after the page loaded it", async () => {
        const session = await open()
        const changed = { ...APPROVE, version: "2027.01", steps: ["바뀐 단계"] }
        server.guides = () => [changed, SHARES]
        server.search = () => ({ results: [changed] })
        session.askGuide("approve")
        await flush()
        expect(markup(session)).toContain("바뀐 단계")
        expect(markup(session)).not.toContain(APPROVE.steps[0])
    })

    it("does not let one guide's search cancel another whose id starts the same", async () => {
        const [short, long] = [guide("pt", "짧은 안내", "/trainer"), guide("pt-change", "긴 안내", "/trainer")]
        server.guides = () => [short, long]
        server.search = ({ question }) => ({ results: [short, long].filter((item) => item.title === question) })
        const session = await open()
        session.askGuide("pt-change")
        session.askGuide("pt")
        await flush()
        expect(answers(session)).toEqual([
            expect.objectContaining({ guideId: "pt-change", status: "ready" }),
            expect.objectContaining({ guideId: "pt", status: "ready" }),
        ])
    })

    it("offers a retry when the search failed, and quotes nothing until it worked", async () => {
        const session = await open()
        const search = server.search
        server.search = () => {
            throw httpError(500)
        }
        session.askGuide("approve")
        await flush()
        expect(markup(session)).toContain("다시 찾기")
        expect(markup(session)).not.toContain("<blockquote")
        server.search = search
        session.askGuide("approve")
        await flush()
        expect(session.getState().turns).toHaveLength(1)
        expect(markup(session)).toContain("<blockquote")
    })

    it("closes the guides when the server says the feature is off", async () => {
        server.guides = () => {
            throw httpError(404)
        }
        const session = await open()
        expect(session.getState()).toMatchObject({ guides: null, guidesError: "notFound" })
        expect(markup(session)).not.toContain("서버 내부 내용")
    })
})

describe("typed questions", () => {
    it("are sent only as the body of one question each, without a member's name, and are never stored or logged", async () => {
        const logs = (["log", "warn", "error", "info", "debug"] as const).map((level) => vi.spyOn(console, level))
        const session = await open()
        for (const typed of [
            "하늘 010-1234-5678 이번 달 운동 며칠 했어?",
            "하늘 회원 승인 방법",
            "회원 신청 승인하기",
            "하늘 다음 주 PT 잡아줘",
            "비밀 문장",
        ]) {
            session.ask(typed)
            await flush()
        }
        session.askMember("WORKOUT_DATES", SKY.linkId)
        await flush()

        // The questions that name a member wait for the trainer to say who is meant.
        expect(calls("post", "/ask").map(([, body]) => body)).toEqual([
            { question: "회원 신청 승인하기", linkId: null },
            { question: "비밀 문장", linkId: null },
        ])
        const others = [...http.get.mock.calls, ...http.post.mock.calls].filter(([url]) => !url.endsWith("/ask"))
        expect(JSON.stringify(others.map(([url, body]) => [url, body]))).not.toMatch(/하늘|010|비밀|며칠|잡아줘/)
        const allowed = /^\/api\/trainer\/(me|links|help\/(ask|guides|search|links\/link-sky\/insights))$/
        for (const [url] of [...http.get.mock.calls, ...http.post.mock.calls]) expect(url).toMatch(allowed)
        expect(http.put).not.toHaveBeenCalled()
        expect(http.delete).not.toHaveBeenCalled()
        expect(setItem).not.toHaveBeenCalled()
        expect((browser as unknown as { location: { hash: string } }).location.hash).toBe("")
        for (const log of logs) expect(log).not.toHaveBeenCalled()
    })

    it("sends exactly one topic code for a member question", async () => {
        const session = await open()
        session.askMember("ENERGY_DEFICIT", SEA.linkId)
        await flush()
        expect(http.post).toHaveBeenCalledWith("/api/trainer/help/links/link-sea/insights", { topic: "ENERGY_DEFICIT" }, expect.anything())
    })

    const read = (text: string, topics = availableTopics()) => {
        const reading = readQuestion(text, parseGuides([...GUIDES, PT]).guides, topics)
        return reading.type === "guide" ? `guide:${reading.guide.id}` : [reading.reason, ...reading.topics].join(" ")
    }

    it.each([
        ["회원 승인 방법", "guide:approve"],
        ["초대 코드 어떻게 보내?", "guide:invite"],
        ["이번 달 운동 며칠 했어?", "member WORKOUT_DATES"],
        ["이달운동날짜 알려줘", "member WORKOUT_DATES"],
        ["다음 주 PT 몇 건이야?", "member PT_NEXT_WEEK"],
        ["이번 주 에너지 적자 계산해줘", "member ENERGY_DEFICIT"],
        // "How does it stand", not "how do I".
        ["하늘 다음 주 PT 일정 어떻게 돼?", "member PT_NEXT_WEEK"],
        ["이번 주 에너지 적자 어떻게 돼?", "member ENERGY_DEFICIT"],
        ["다음 주 PT 언제인지 알려 줄 수 있어?", "member PT_NEXT_WEEK"],
        // "동안 한" (done during) contains "안 한" (not done).
        ["이번 달 동안 한 운동 며칠이야?", "member WORKOUT_DATES"],
    ])("understands %s", (text, expected) => expect(read(text)).toBe(expected))

    it.each([
        ["하늘 회원 승인해 주세요", "action"],
        ["다음 주 PT 잡아줘", "action"],
        ["PT 예약 취소해", "action"],
        ["루틴 보내줘", "action"],
        ["지난달 운동 며칠 했어?", "period WORKOUT_DATES"],
        ["이번 주 운동 며칠 했어?", "period WORKOUT_DATES"],
        ["11월 운동 며칠 했어?", "period WORKOUT_DATES"],
        ["이번 달 에너지 적자 얼마야?", "period ENERGY_DEFICIT"],
        ["이번 달 운동 안 한 날 알려줘", "absence WORKOUT_DATES"],
        ["이번 달 운동 안 간 날 며칠이야?", "absence WORKOUT_DATES"],
        ["이번 달 운동 쉬는 날 알려줘", "absence WORKOUT_DATES"],
        ["이번 달 하체 운동 며칠 했어?", "none"],
        ["이번 달 유산소 운동 며칠 했어?", "none"],
        ["PT 일정 어떻게 돼?", "choose PT_NEXT_WEEK"],
        ["다음 주 PT 취소해 줄 수 있어?", "action"],
        ["이번 주 목표보다 칼로리 얼마나 덜 먹었어?", "goal ENERGY_DEFICIT"],
        ["만약 덜 먹었다면 이번 주 적자가 얼마야?", "hypothetical ENERGY_DEFICIT"],
        ["이번 달 운동이랑 다음 주 PT 알려줘", "choose WORKOUT_DATES PT_NEXT_WEEK"],
        ["이번 주 칼로리 얼마나 먹었어?", "none"],
        ["이번 달 벤치 무게 얼마야?", "none"],
        ["로또 번호 알려줘", "none"],
        ["어떻게 해?", "none"],
    ])("refuses to answer %s directly", (text, expected) => expect(read(text)).toBe(expected))

    it("does not answer with a guide that covers only part of the question", () => {
        expect(read("회원 탈퇴 방법")).toBe("partial")
        expect(read("하늘 승인 방법")).toBe("partial")
    })

    it("does not present a loosely related guide as the way to do what was refused", async () => {
        const session = await open()
        session.ask("회원 연결 해제해줘")
        await flush()
        expect(answers(session)[0]).toMatchObject({ kind: "offer", error: "unavailable", reason: "action", guideIds: ["approve"] })
        expect(markup(session)).not.toContain("직접 하는 방법")
        expect(markup(session)).toContain("혹시 이 안내인가요?")
    })

    it("does not offer PT data while PT is off", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "")
        expect(read("다음 주 PT 몇 건이야?", availableTopics())).toBe("ptOff")
    })
})

describe("choosing a member", () => {
    it("asks who, even when the typed name matches one member or another one is selected", async () => {
        const session = await open()
        session.pickMember(SEA.linkId)
        session.ask("하늘 이번 달 운동 며칠 했어?")
        await flush()
        expect(http.post).not.toHaveBeenCalled()
        expect(answers(session)).toEqual([{ kind: "who" }])
        expect(markup(session)).toContain("누구에 대한 질문인지 골라 주세요")

        // The same without a name: while the assistant is out, the buttons on this device ask who is meant as well.
        session.clear()
        session.ask("이번 달 운동 며칠 했어?")
        await flush()
        expect(answers(session)).toEqual([expect.objectContaining({ kind: "offer", reason: "member", topics: ["WORKOUT_DATES"] })])

        const [{ id }] = session.getState().turns
        session.askMember("WORKOUT_DATES", SKY.linkId, id)
        await flush()
        expect(calls("post", "insights").map(([url]) => url)).toEqual(["/api/trainer/help/links/link-sky/insights"])
        expect(JSON.stringify(session.getState().turns)).not.toContain("이번 달 운동")
    })

    it("tells members with the same name apart", () => {
        const twins = [link("a", "하늘"), link("b", "하늘", "2026-12-01T05:30:00.000Z"), link("c", "하늘")]
        const labels = [...memberLabels(twins).values()]
        expect(new Set(labels).size).toBe(3)
        for (const label of labels) expect(label).toContain("하늘")
    })

    it("never gives a member the label that a member with the same name had before", () => {
        const [first, second] = [link("a", "하늘", "2026-12-01T01:00:05.000Z"), link("b", "하늘", "2026-12-01T01:00:40.000Z")]
        const before = memberLabels([first, second])
        const after = memberLabels([second])
        expect(before.get("a")).not.toBe(before.get("b"))
        expect(after.get("b")).not.toBe(before.get("a"))
    })

    it("ignores a member who is not in the current list and a topic that is off", async () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "")
        const session = await open()
        session.askMember("WORKOUT_DATES", "link-stranger")
        session.askMember("PT_NEXT_WEEK", SKY.linkId)
        await flush()
        expect(calls("post", "insights")).toHaveLength(0)
        expect(session.getState().turns).toEqual([])
    })

    it("drops the first member's answers, also one that arrives late, when another is picked", async () => {
        const late = deferred<unknown>()
        const session = await open()
        server.insight = ({ topic }, url) =>
            url.includes("link-sea") ? workouts("2026-12-20") : topic === "ENERGY_DEFICIT" ? insight(topic, { deficitKcal: 777, evidenceDays: 1 }) : late.promise
        session.askMember("ENERGY_DEFICIT", SKY.linkId)
        await flush()
        expect(markup(session)).toContain("777")
        session.askMember("WORKOUT_DATES", SKY.linkId)
        // The same topic: a late answer would put one member's dates under the other's name.
        session.askMember("WORKOUT_DATES", SEA.linkId)
        await flush()
        late.resolve(workouts("2026-12-03"))
        await flush()
        expect(answers(session)).toHaveLength(1)
        expect(shownInsight(session)?.insight?.dates).toEqual(["2026-12-20"])
        expect(markup(session)).not.toContain("777")
    })
})

describe("member answers", () => {
    const parse = (data: unknown, topic: InsightTopic) => parseInsight(data, topic, "2026-12-29")
    const answerFor = async (topic: InsightTopic, over: object) => {
        server.insight = () => insight(topic, over)
        const session = await open()
        session.askMember(topic, SKY.linkId)
        await flush()
        return markup(session)
    }

    it("counts a repeated workout date once and refuses a count that does not match its dates", () => {
        expect(parse(insight("WORKOUT_DATES", { dates: ["2026-12-05", "2026-12-03", "2026-12-05"], evidenceDays: 2 }), "WORKOUT_DATES").dates).toEqual([
            "2026-12-03",
            "2026-12-05",
        ])
        expect(() => parse(insight("WORKOUT_DATES", { dates: ["2026-12-05"], evidenceDays: 4 }), "WORKOUT_DATES")).toThrow(ContractError)
    })

    it.each<[string, InsightTopic, object]>([
        ["another topic", "WORKOUT_DATES", { topic: "PT_NEXT_WEEK" }],
        ["last month", "WORKOUT_DATES", { from: "2026-11-01", to: "2026-11-30" }],
        ["a week that starts on Sunday", "ENERGY_DEFICIT", { from: "2026-12-27", deficitKcal: 1, evidenceDays: 1 }],
        ["this week instead of the next one", "PT_NEXT_WEEK", { from: "2026-12-28", to: "2027-01-03", confirmed: 1, pending: 0 }],
        ["a date outside the period", "WORKOUT_DATES", { dates: ["2026-11-30"], evidenceDays: 1 }],
        ["an impossible date", "WORKOUT_DATES", { dates: ["2026-12-32"], evidenceDays: 1 }],
        ["no source", "WORKOUT_DATES", { source: " " }],
        ["no availability", "WORKOUT_DATES", { available: undefined }],
        ["a PT count without its pending part", "PT_NEXT_WEEK", { confirmed: 2 }],
        ["a negative PT count", "PT_NEXT_WEEK", { confirmed: -1, pending: 0 }],
        ["a deficit without a single day of evidence", "ENERGY_DEFICIT", { deficitKcal: 300, evidenceDays: 0 }],
        ["an available deficit without an amount", "ENERGY_DEFICIT", { evidenceDays: 2 }],
        ["an amount next to 'unavailable'", "ENERGY_DEFICIT", { available: false, deficitKcal: 0, reason: "근거 부족" }],
        ["more days of evidence than days", "ENERGY_DEFICIT", { deficitKcal: 1, evidenceDays: 3 }],
    ])("refuses %s", (_name, topic, over) => {
        expect(() => parse(insight(topic, over), topic)).toThrow(ContractError)
    })

    it("accepts the neighbouring day around midnight in Korea", () => {
        expect(() => parseInsight(workouts("2026-12-03"), "WORKOUT_DATES", "2026-12-30")).not.toThrow()
        expect(() => parseInsight(workouts("2026-12-03"), "WORKOUT_DATES", "2027-01-02")).toThrow(ContractError)
    })

    it("shows zero as zero, with what it does not mean", async () => {
        const text = await answerFor("WORKOUT_DATES", {})
        expect(text).toContain("0일")
        expect(text).toContain("쉬었다는 뜻은 아니에요")
        expect(text).not.toContain("확인할 수 없어요")
    })

    it("shows unavailable as unavailable, never as zero", async () => {
        const text = await answerFor("ENERGY_DEFICIT", { available: false, evidenceDays: 0, reason: "하루 섭취량이 모두 공유되지 않았어요." })
        expect(text).toContain("계산할 수 없어요")
        expect(text).toContain("하루 섭취량이 모두 공유되지 않았어요.")
        expect(text).not.toMatch(/[^\d]0\s?kcal/)
    })

    it("does not print a machine reason code", async () => {
        expect(await answerFor("ENERGY_DEFICIT", { available: false, reason: "TDEE_MISSING_u-123" })).not.toContain("TDEE_MISSING")
    })

    it("keeps confirmed and pending PT apart", async () => {
        const text = await answerFor("PT_NEXT_WEEK", { confirmed: 2, pending: 1, source: "/pt-calendar" })
        expect(text).toMatch(/확정<\/dt><dd[^>]*>2건/)
        expect(text).toMatch(/대기<\/dt><dd[^>]*>1건/)
        expect(text).not.toContain("3건")
        expect(text).toContain('href="/pt-calendar"')
        expect(text).toContain("2027년 1월 4일")
    })

    it("does not call appointments shared records, nor limit them to one a day", async () => {
        const text = await answerFor("PT_NEXT_WEEK", { confirmed: 9, pending: 0, evidenceDays: 9 })
        const answer = text.split("한국 시간")[0].split("내 질문").at(-1)
        expect(text).toContain("9건")
        expect(answer).not.toContain("공유 기록 기준")
    })

    it("says how many days a deficit covers and that it is not the distance to a goal", async () => {
        const text = await answerFor("ENERGY_DEFICIT", { deficitKcal: 1234.4, evidenceDays: 1, dates: ["2026-12-28"] })
        expect(text).toContain("1,234kcal")
        expect(text).toContain("2일 중 1일")
        expect(text).toContain("목표 섭취량과의 차이가 아니에요")
    })

    it("does not call a surplus a deficit", async () => {
        const text = await answerFor("ENERGY_DEFICIT", { deficitKcal: -300, evidenceDays: 1 })
        expect(text).toContain("300kcal")
        expect(text).toContain("적자가 아니라")
        expect(text).not.toContain("-300")
    })

    it("links a source only when it is a known screen or guide", () => {
        const { guides } = parseGuides(GUIDES)
        expect(sourceView("/trainer/shares", guides).href).toBe("/trainer/shares")
        expect(sourceView(APPROVE.source, guides).href).toBe(APPROVE.source)
        expect(sourceView("공유된 완료 운동", guides)).toEqual({ text: "공유된 완료 운동", href: null })
        for (const bad of ["javascript:alert(1)", "https://evil.example", "//evil.example", "/admin/accounts", "/trainer/help#guide-removed"]) {
            const view = sourceView(bad, guides)
            expect(view.href).toBeNull()
            expect(view.text).not.toContain(bad)
        }
    })
})

describe("stale member answers", () => {
    const withAnswer = async () => {
        const session = await open()
        server.insight = () => workouts("2026-12-03", "2026-12-05")
        session.askMember("WORKOUT_DATES", SKY.linkId)
        await flush()
        expect(shownInsight(session)?.insight?.evidenceDays).toBe(2)
        return session
    }

    it("asks again while the screen is open and shows the new answer", async () => {
        const session = await withAnswer()
        server.insight = () => workouts("2026-12-03")
        await vi.advanceTimersByTimeAsync(POLL_MS)
        expect(shownInsight(session)?.insight?.dates).toEqual(["2026-12-03"])
    })

    it.each<[string, () => TrainerLink[]]>([
        ["ended", () => [SEA]],
        ["was replaced by a new one with the same id", () => [{ ...SKY, createdAt: "2026-12-29T02:00:00.000Z" }, SEA]],
    ])("forgets the member when the link %s", async (_name, links) => {
        const session = await withAnswer()
        session.ask("하늘 지난달 운동 며칠 했어?")
        server.links = links
        await vi.advanceTimersByTimeAsync(POLL_MS)
        expect(session.getState()).toMatchObject({ member: null, turns: [], ended: true })
        expect(calls("post", "insights")).toHaveLength(1)
        expect(markup(session)).toContain("연결이 끝났")
    })

    it("forgets typed words when any member leaves, because they can name that member", async () => {
        const session = await open()
        session.ask("하늘 이번 달 운동 며칠 했어?")
        expect(markup(session)).toContain("하늘 이번 달")
        show("hidden")
        server.links = () => [SEA]
        show("visible")
        await flush()
        // Without its words the question cannot be asked any more, so it goes as a whole, and the screen says so.
        expect(session.getState()).toMatchObject({ ended: false, cleared: true, turns: [] })
        expect(markup(session)).toContain("대화 일부를 지웠어요")
        expect(markup(session)).not.toContain("하늘")
    })

    it("does not pretend to be checking members after the check failed", async () => {
        const session = await open()
        session.ask("이번 달 운동 며칠 했어?")
        server.links = () => {
            throw new Error("offline")
        }
        await vi.advanceTimersByTimeAsync(POLL_MS)
        expect(session.getState()).toMatchObject({ links: null, accessError: "unavailable" })
        expect(markup(session)).not.toContain("확인하는 중")
    })

    it.each([403, 404])("drops the answer on %d and does not loop", async (status) => {
        const session = await withAnswer()
        server.insight = () => {
            throw httpError(status)
        }
        await vi.advanceTimersByTimeAsync(POLL_MS)
        expect(shownInsight(session)).toMatchObject({ insight: null, error: status === 403 ? "forbidden" : "notFound" })
        expect(markup(session)).not.toContain("서버 내부 내용")
        const asked = calls("post", "insights").length
        await vi.advanceTimersByTimeAsync(POLL_MS * 3)
        expect(calls("post", "insights")).toHaveLength(asked)
    })

    it("does not let a slow older answer return after a newer refusal", async () => {
        const slow = deferred<unknown>()
        const session = await open()
        server.insight = () => slow.promise
        session.askMember("WORKOUT_DATES", SKY.linkId)
        await flush()
        server.insight = () => {
            throw httpError(403)
        }
        session.askMember("WORKOUT_DATES", SKY.linkId)
        await flush()
        slow.resolve(workouts("2026-12-03"))
        await flush()
        expect(shownInsight(session)).toMatchObject({ insight: null, error: "forbidden" })
    })

    it("hides values at once when the tab is left, and shows them only after a new check", async () => {
        const session = await withAnswer()
        const again = deferred<unknown>()
        show("hidden")
        expect(session.getState().links).toBeNull()
        expect(shownInsight(session)?.insight).toBeNull()
        expect(markup(session)).not.toContain("하늘")

        const before = http.get.mock.calls.length
        await vi.advanceTimersByTimeAsync(POLL_MS * 5)
        expect(http.get.mock.calls).toHaveLength(before)

        server.insight = () => again.promise
        show("visible")
        browser.dispatchEvent(new Event("focus"))
        await flush()
        expect(calls("get", "/me")).toHaveLength(2)
        // The list is confirmed again, but nobody is picked and nobody is asked about until the trainer does so.
        expect(session.getState()).toMatchObject({ links: [SKY, SEA], member: null })
        expect(shownInsight(session)).toBeNull()
        expect(calls("post", "insights")).toHaveLength(1)

        session.askMember("WORKOUT_DATES", SKY.linkId)
        await flush()
        expect(calls("post", "insights")).toHaveLength(2)
        expect(shownInsight(session)?.insight).toBeNull()
        again.resolve(workouts("2026-12-03"))
        await flush()
        expect(shownInsight(session)?.insight?.dates).toEqual(["2026-12-03"])
    })

    it("drops an answer that was on its way when the tab was hidden", async () => {
        const slow = deferred<unknown>()
        const session = await open()
        server.insight = () => slow.promise
        session.askMember("WORKOUT_DATES", SKY.linkId)
        show("hidden")
        slow.resolve(workouts("2026-12-03"))
        await flush()
        expect(shownInsight(session)?.insight).toBeNull()
    })

    it("keeps a click alive when only the window gets focus", async () => {
        const session = await withAnswer()
        browser.dispatchEvent(new Event("focus"))
        expect(session.getState().links).not.toBeNull()
        await flush()
        expect(calls("get", "/me")).toHaveLength(2)
    })

    it.each<[string, string | null]>([
        ["signs in as someone else", OTHER],
        ["signs out", null],
    ])("forgets everything when another tab %s, also a late answer", async (_name, sub) => {
        const session = await withAnswer()
        const slow = deferred<unknown>()
        server.insight = () => slow.promise
        session.askMember("WORKOUT_DATES", SKY.linkId)
        await flush()
        login(sub)
        browser.dispatchEvent(Object.assign(new Event("storage"), { key: "auth-storage" }))
        expect(session.getState()).toMatchObject({ access: "failed", links: null, guides: null, member: null, turns: [] })
        const sent = http.get.mock.calls.length + http.post.mock.calls.length
        slow.resolve(workouts("2026-12-03"))
        await vi.advanceTimersByTimeAsync(POLL_MS * 3)
        expect(session.getState().turns).toEqual([])
        expect(http.get.mock.calls.length + http.post.mock.calls.length).toBe(sent)
    })

    it("hides member data when the connection check fails and recovers on request", async () => {
        const session = await withAnswer()
        server.links = () => {
            throw new Error("offline")
        }
        await vi.advanceTimersByTimeAsync(POLL_MS)
        expect(session.getState()).toMatchObject({ access: "ready", links: null, accessError: "unavailable" })
        expect(shownInsight(session)?.insight).toBeNull()
        expect(markup(session)).not.toContain("하늘")
        server.links = () => [SKY, SEA]
        session.recheck()
        await flush()
        // The retry brings back the list only: not the choice of the member, not the answer, and no new question.
        const nothingRestored = () => {
            expect(session.getState()).toMatchObject({ access: "ready", links: [SKY, SEA], accessError: null, member: null })
            expect(shownInsight(session)).toBeNull()
            expect(markup(session)).not.toMatch(/12월 [35]일/)
            expect(calls("post", "insights")).toHaveLength(1)
        }
        nothingRestored()
        await vi.advanceTimersByTimeAsync(POLL_MS)
        nothingRestored()

        session.pickMember(SKY.linkId)
        expect(session.getState().member).toEqual({ linkId: SKY.linkId, createdAt: SKY.createdAt })
        expect(shownInsight(session)).toBeNull()
        session.askMember("WORKOUT_DATES", SKY.linkId)
        await flush()
        expect(shownInsight(session)?.insight?.evidenceDays).toBe(2)
        expect(markup(session)).toMatch(/12월 3일[\s\S]*12월 5일/)
        const sky = "/api/trainer/help/links/link-sky/insights"
        expect(calls("post", "insights").map(([url]) => url)).toEqual([sky, sky])
    })

    it("empties the screen before the page enters the back/forward cache", async () => {
        const session = await withAnswer()
        session.ask("비밀 문장")
        browser.dispatchEvent(new Event("pagehide"))
        expect(session.getState()).toMatchObject({ access: "checking", links: null, turns: [], member: null })
    })

    it("stops polling and listening when the screen closes", async () => {
        const session = await withAnswer()
        stop?.()
        const sent = http.get.mock.calls.length
        show("hidden")
        show("visible")
        browser.dispatchEvent(new Event("focus"))
        await vi.advanceTimersByTimeAsync(POLL_MS * 5)
        expect(http.get.mock.calls).toHaveLength(sent)
        expect(session.getState().turns).toEqual([])
        expect(vi.getTimerCount()).toBe(0)
    })

    it("works after React stops and starts it again", async () => {
        const session = createHelpSession(TRAINER)
        session.start()()
        stop = session.start()
        await flush()
        expect(session.getState()).toMatchObject({ access: "ready", links: [SKY, SEA] })
        expect(vi.getTimerCount()).toBe(1)
    })

    it("starts nothing in a background tab until it is shown", async () => {
        page.visibilityState = "hidden"
        await open()
        expect(http.get).not.toHaveBeenCalled()
        show("visible")
        await flush()
        expect(calls("get", "/me")).toHaveLength(1)
    })
})
