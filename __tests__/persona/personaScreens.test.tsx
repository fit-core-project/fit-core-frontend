import { act, createElement, Fragment, type ReactElement, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { deferred, HALF_READY, READY, READY_THREE, SEED, seeded } from "../admin-sandbox-server"
import { AUTH_KEY, B } from "../auth/sessionHarness"
import { all, button, check, click, dialog, FakeElement, installDom, mount, names, press, screen, settle, type, unmount } from "../sandbox-pt-dom"
import { final as savedRoutine } from "../sandbox-routines-fixtures"
import { ENTER, openPersonaBrowser, OWNER, profileOf, RESET, UID, type LoadedPage, type PersonaBrowser, type Reply } from "./personaBrowser"

/*
 * The app as the owner sees it: the real root layout with the real pages in it, on the real React DOM, HTTP client, login
 * and storage. Only Next's router and the network are fake. The three roles have to end up on the ordinary screens.
 */
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }))
/** Where the app went without a page load. */
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }))
vi.mock("sonner", () => ({ toast, Toaster: () => null }))
vi.mock("next/navigation", () => ({
    useRouter: () => router,
    usePathname: () => window.location.pathname,
    useSearchParams: () => new URLSearchParams(window.location.search),
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("next/link", () => ({
    default: ({ href, children, prefetch, ...rest }: { href: string; children: ReactNode; prefetch?: boolean }) => (
        <a href={href} data-prefetch={String(prefetch)} {...rest}>
            {children}
        </a>
    ),
}))
vi.mock("next/image", () => ({ default: () => null }))

installDom()

const STATE = "GET /api/v1/admin/sandbox"
const PREPARE = "POST /api/v1/admin/sandbox"
let browser: PersonaBrowser
let page: LoadedPage

beforeEach(() => {
    for (const flag of ["TRAINER", "TRAINER_HELP", "TRAINER_PT"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://backend.example.invalid")
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    vi.clearAllMocks()
    browser = openPersonaBrowser({ window: window as never, document: document as never })
    Object.assign(window, { matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) })
    // The small DOM has no selectors: the onboarding looks for a heading to focus, React for the other radios of a group.
    Object.assign(document, { getElementById: () => null, querySelectorAll: () => [] })
    Object.assign(FakeElement.prototype, { querySelector: () => null })
    const { fetch } = browser.server
    // The AI status in the header is public and asked without a login.
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) =>
        url.endsWith("/api/ai/health") ? new Response(JSON.stringify({ ai: "up", llm: "up" })) : fetch(url, init),
    )
    for (const [call, data] of Object.entries(ANSWERS)) browser.server.on(call, { data })
    // Everything else on the screens shows that it could not be loaded.
    browser.server.elsewhere = { status: 404 }
    browser.signInOwner()
})
afterEach(async () => {
    await unmount()
    vi.unstubAllEnvs()
})

const ANSWERS: Record<string, unknown> = {
    "GET /api/trainer/links": [],
    "GET /api/trainer/invites": [],
    "GET /api/trainer/help/guides": { guides: [], withheld: 0 },
    "GET /api/routines/finals": { content: [], last: true },
    "GET /api/v1/auth/agreements": { accepted: true, termsVersion: "x", privacyVersion: "x" },
}

const PAGES: Record<string, () => Promise<ReactElement>> = {
    "/": async () => createElement((await import("@/app/page")).default),
    "/my": async () => createElement((await import("@/app/my/page")).default),
    "/onboarding": async () => createElement((await import("@/app/onboarding/page")).default),
    "/trainer": async () => createElement((await import("@/app/trainer/page")).default),
    "/trainer/members": async () => createElement((await import("@/app/trainer/members/page")).default),
    "/trainer/help": async () => createElement((await import("@/app/trainer/help/page")).default),
    "/admin/sandbox": async () => {
        const Layout = (await import("@/app/admin/sandbox/layout")).default
        return <Layout>{createElement((await import("@/app/admin/sandbox/page")).default)}</Layout>
    },
}
const PRIVATE = <p>OWNER ONLY PAGE</p>

const ready = async () => {
    for (let round = 0; round < 4; round++) {
        await act(async () => void (await new Promise((done) => setTimeout(done, 1))))
        await settle()
    }
}
/** Draws what the browser would show at the current path: everything inside of <body>. */
async function draw() {
    const RootLayout = (await import("@/app/layout")).default
    const children = await (PAGES[browser.location.pathname] ?? (async () => PRIVATE))()
    const html = RootLayout({ children }) as ReactElement<{ children: ReactElement<{ children: ReactNode[] }> }>
    await mount(createElement(Fragment, null, ...html.props.children.props.children))
    await ready()
}
async function open(path: string) {
    await unmount()
    page = await browser.load(path)
    await draw()
}
/** The page load that the page asked for. */
async function follow() {
    await unmount()
    page = await browser.follow()
    await draw()
}
/** From the owner's start page into a role, by the button. */
async function enter(role: "트레이너" | `회원 ${number}`) {
    await open("/admin/sandbox")
    await press(names().find((name) => name.startsWith(role))!)
    await ready()
    await follow()
}
/** A step within the app: Next draws another screen, and the page load with its login stays the same one. */
async function walk(path: string) {
    const { pathname, search } = new URL(path, browser.location.origin)
    Object.assign(browser.location, { pathname, search, href: `${browser.location.origin}${path}` })
    await draw()
}
/** Presses the button whose name begins like this. */
const choose = (start: string) => press(names().find((name) => name.startsWith(start)) ?? start)
/** What the screens sent that changes something. */
const writes = () => browser.server.sent.filter(({ call }) => !call.startsWith("GET "))
const banner = () => all("SECTION").find((el) => el.getAttribute("aria-label") === "테스트 역할 안내")?.textContent ?? null
const hrefs = () => all("A").map((el) => el.getAttribute("href"))
const senders = () => new Set(browser.server.sent.map(({ as }) => as))
const ELEVEN = ["트레이너", ...Array.from({ length: 10 }, (_, index) => `회원 ${index + 1}`)]
/** The buttons of the roles, on the owner's start page or in the banner. */
const roles = () => names().filter((name) => /^(트레이너|회원 \d+)$/.test(name))
const controls = (call: string) => browser.server.controls.filter((sent) => sent.call === call)

describe("from the owner's start page", () => {
    it("the eleven roles open the real app, not a copy of its screens", async () => {
        await open("/admin/sandbox")
        expect(screen()).toContain("실제 앱 화면을 테스트 계정으로 그대로 써요")
        expect(banner()).toBeNull()
        expect(roles()).toEqual(ELEVEN)
        // Nothing was sent for a role yet, and nothing of the older panel is here.
        expect(browser.server.controls.map(({ call }) => call)).toEqual(["GET /api/v1/admin/sandbox"])
        expect(all("BUTTON").filter((el) => el.getAttribute("role") === "tab")).toEqual([])
        browser.server.sent = []

        await enter("트레이너")
        expect(browser.location.pathname).toBe("/trainer")
        expect(banner()).toContain("테스트 역할: 트레이너")
        // app/trainer/TrainerPanel, with the links of a real trainer.
        expect(screen()).toContain("보낼 루틴 고르기")
        expect(hrefs()).toEqual(expect.arrayContaining(["/trainer/help", "/trainer/members", "/coaching", "/pt-calendar"]))
        expect(hrefs().filter((href) => href?.startsWith("/admin"))).toEqual([])
    })

    it("a trainer uses the real help screen, a member the real home and invite screens", async () => {
        await enter("트레이너")
        browser.server.sent = []
        await open("/trainer/help")
        expect(screen()).toContain("코치 AI 비서")
        expect(screen()).not.toContain("승인된 트레이너만")
        expect(browser.server.calls()).toEqual(expect.arrayContaining(["GET /api/trainer/me", "GET /api/trainer/links", "GET /api/trainer/help/guides"]))
        expect(banner()).toContain("트레이너")

        await enter("회원 1")
        expect(browser.location.pathname).toBe("/")
        expect(screen()).toContain("오늘의 운동")
        expect(banner()).toContain("테스트 역할: 회원 1")
        await open("/trainer")
        expect(screen()).toContain("초대 코드 입력")
        expect(screen()).not.toContain("보낼 루틴 고르기")
        // As a real member who opens the help screen by its address.
        await open("/trainer/help")
        expect(screen()).toContain("승인된 트레이너만 쓸 수 있어요")
    })

    it("no request of a role's page carries the owner's login, and the consent of accounts is not asked for", async () => {
        await open("/admin/sandbox")
        const saved = browser.shared()
        await enter("회원 2")
        browser.server.sent = []
        for (const path of ["/", "/trainer", "/my"]) await open(path)
        expect(senders()).toEqual(new Set(["MEMBER_2"]))
        expect(browser.server.sent.length).toBeGreaterThan(4)
        for (const sent of browser.server.sent) expect([sent.header, sent.cookies]).toEqual([null, false])
        expect(browser.server.calls().filter((call) => call.includes("/api/v1/auth"))).toEqual([])
        expect([browser.server.session.calls, browser.shared()]).toEqual([[], saved])
    })

    it.each<[string, Reply, string]>([
        ["has no accounts", { status: 409, data: { code: "SANDBOX_NOT_READY" } }, "테스트 계정이 아직 없어요"],
        ["refuses", { status: 403 }, "소유자 계정인지 확인해 주세요"],
        ["cannot be reached", { status: 503 }, "연결하지 못해 역할을 열지 않았어요"],
        ["answers with something else", { data: { accessToken: "x" } }, "응답이 고른 역할과 달라"],
    ])("says why no role opened when the server %s, and stays", async (_name, reply, message) => {
        await open("/admin/sandbox")
        browser.server.on(ENTER, reply)
        await press(names().find((name) => name === "회원 1")!)
        await ready()
        expect(screen()).toContain(message)
        expect([browser.went, browser.record(), names().filter((name) => name === "회원 1").length]).toEqual([[], null, 1])
    })

    it("asks once for two quick presses", async () => {
        await open("/admin/sandbox")
        const answer = deferred<Reply>()
        browser.server.on(ENTER, () => answer.promise)
        const role = button(names().find((name) => name === "회원 1")!)
        // The second one comes before the button is drawn as disabled.
        await act(async () => {
            click(role)
            click(role)
        })
        await settle()
        const others = names().filter((item) => /^(트레이너|회원 \d|테스트 데이터 초기화|샘플 기록 채우기)/.test(item))
        expect(others).toHaveLength(13)
        for (const name of others) expect([name, button(name).disabled]).toEqual([name, true])
        answer.resolve({ status: 503 })
        await ready()
        expect(browser.server.entered()).toHaveLength(1)
    })

    it.each([
        ["a delegated admin", { role: "ADMIN", owner: false, applicationStatus: "NONE" }],
        ["a trainer", { role: "TRAINER", owner: false, applicationStatus: "NONE" }],
        ["a member", { role: "MEMBER", owner: false, applicationStatus: "NONE" }],
    ])("%s is offered no role", async (_name, me) => {
        browser.server.on("GET /api/trainer/me", { data: me })
        await open("/admin/sandbox")
        expect(names().filter((name) => /^(트레이너|회원 \d|테스트|샘플)/.test(name))).toEqual([])
        expect(browser.server.controls).toEqual([])
    })
})

describe("what a role does on the real screens", () => {
    /** Accounts as they are after they were made or reset: a nickname and nothing else. PUT merges, as the server does. */
    function freshProfiles() {
        const profiles: Record<string, object> = { OWNER: profileOf(OWNER) }
        for (const role of ["TRAINER", "MEMBER_1", "MEMBER_2"] as const) profiles[role] = profileOf(UID[role], { nickname: `${role} 닉네임`, goalType: null })
        browser.server.on("GET /api/profile/me", ({ as }) => ({ data: profiles[as] }))
        browser.server.on("PUT /api/profile/me", ({ as, body }) => ({ data: (profiles[as] = { ...profiles[as], ...JSON.parse(String(body)) }) }))
        browser.server.on("PUT /api/nutrition-targets/me", ({ body }) => ({ data: JSON.parse(String(body)) }))
        return profiles
    }
    /** The step the screen shows. All of them stay in the page. */
    const step = () => all("DIV").find((el) => el.getAttribute("data-step") && el.getAttribute("hidden") === null)?.getAttribute("data-step")
    async function chooseWorkout() {
        for (const name of ["근력", "초급", "바벨"]) await choose(name)
        await press("다음", 1)
    }

    it("a new member goes through the real onboarding, which is saved for the role alone", async () => {
        await open("/admin/sandbox")
        const saved = browser.shared()
        const profiles = freshProfiles()
        await enter("회원 1")
        expect(router.replace.mock.calls).toEqual([["/onboarding"]])
        browser.server.sent = []
        await walk("/onboarding")
        expect([step(), banner()]).toEqual(["profile", expect.stringContaining("테스트 역할: 회원 1")])

        browser.server.on(`GET /api/profile/check-nickname/${encodeURIComponent("새 이름")}`, { data: false })
        await type("닉네임", "새 이름")
        await act(async () => void (await new Promise((done) => setTimeout(done, 450))))
        await settle()
        await press("다음", 0)
        expect(step()).toBe("workout")
        await chooseWorkout()
        expect(step()).toBe("body")
        await press("나중에 할게요")
        await type("하루 칼로리 목표(선택)", "2000")
        await press("저장하고 시작하기")
        expect(step()).toBe("done")

        expect(writes().map(({ call, as, header, cookies }) => [call, as, header, cookies])).toEqual([
            ["PUT /api/profile/me", "MEMBER_1", null, false],
            ["PUT /api/profile/me", "MEMBER_1", null, false],
            ["PUT /api/nutrition-targets/me", "MEMBER_1", null, false],
        ])
        expect(profiles.MEMBER_1).toMatchObject({ nickname: "새 이름", goalType: "strength", equipmentAccess: ["BARBELL"] })
        expect(browser.roleData().filter((key) => key.includes(`fitcore_onboarding_done:${UID.MEMBER_1}`))).toHaveLength(1)
        expect([senders(), browser.shared()]).toEqual([new Set(["MEMBER_1"]), saved])
        expect(browser.server.calls().filter((call) => call.includes("/api/v1/auth"))).toEqual([])

        // On to the app, and not back to the setup, also after a reload.
        await choose("홈으로 가기")
        expect(router.push.mock.calls).toEqual([["/"]])
        await walk("/")
        expect(screen()).toContain("오늘의 운동")
        await open("/")
        expect([router.replace.mock.calls, banner()]).toEqual([[["/onboarding"]], expect.stringContaining("회원 1")])
    })

    it("a new trainer comes from the onboarding back to the trainer's screen", async () => {
        freshProfiles()
        await enter("트레이너")
        expect(router.replace.mock.calls).toEqual([["/onboarding"]])
        browser.server.sent = []
        await walk("/onboarding")
        await press("다음", 0)
        await chooseWorkout()
        await press("나중에 할게요")
        await press("나중에 정하기")
        expect(writes().map(({ call, as }) => [call, as])).toEqual([["PUT /api/profile/me", "TRAINER"], ["PUT /api/profile/me", "TRAINER"]])
        await choose("보던 화면으로 돌아가기")
        expect(router.push.mock.calls).toEqual([["/trainer"]])
        await walk("/trainer")
        expect(screen()).toContain("보낼 루틴 고르기")
        expect([router.replace.mock.calls.length, banner()]).toEqual([1, expect.stringContaining("테스트 역할: 트레이너")])
    })

    it("a trainer makes an invite code from a saved routine", async () => {
        const expiresAt = new Date(Date.now() + 86_400_000).toISOString()
        const invites: object[] = []
        browser.server.on("GET /api/routines/finals", { data: { content: [savedRoutine("final-1")], last: true } })
        browser.server.on("GET /api/trainer/invites", () => ({ data: [...invites] }))
        browser.server.on("POST /api/trainer/invites", ({ body }) => {
            invites.push({ inviteId: "invite-1", expiresAt, status: "ACTIVE", ...JSON.parse(String(body)) })
            return { data: { inviteId: "invite-1", code: "SYNTHETIC-CODE", expiresAt } }
        })
        await open("/admin/sandbox")
        const saved = browser.shared()
        await enter("트레이너")
        browser.server.sent = []
        await check(names("INPUT").find((name) => name.startsWith("저장된 final-1"))!)
        await press("이 루틴으로 초대 코드 만들기")
        await ready()
        expect(writes()).toMatchObject([{ call: "POST /api/trainer/invites", as: "TRAINER", header: null, cookies: false }])
        expect(JSON.parse(String(writes()[0].body))).toEqual({ routineFinalId: "final-1" })
        expect(screen()).toContain("SYNTHETIC-CODE")
        expect(screen()).toContain("사용 전")
        expect([senders(), browser.shared()]).toEqual([new Set(["TRAINER"]), saved])
    })

    it("a member applies to the trainer, who sees it after a switch", async () => {
        const row = { applicationId: "application-1", status: "PENDING", linkId: null, createdAt: "2026-12-29T03:00:00Z" }
        const applied: object[] = []
        const seenBy = (partnerAlias: string) => ({ data: applied.map((item) => ({ ...item, partnerAlias })) })
        browser.server.on("GET /api/trainer/members/applications", () => seenBy("연습 트레이너"))
        browser.server.on("GET /api/trainer/members", () => seenBy("연습 회원"))
        browser.server.on("GET /api/trainer/members/capacity", { data: { maxMembers: 5, activeCount: 0, remaining: 5 } })
        browser.server.on("POST /api/trainer/members/applications", () => {
            applied.push(row)
            return { data: { ...row, partnerAlias: "연습 트레이너" } }
        })
        await open("/admin/sandbox")
        const saved = browser.shared()
        await enter("회원 1")
        browser.server.sent = []
        await walk("/trainer/members")
        expect(screen()).toContain("신청한 트레이너가 없어요")
        await type("참여 코드", "SYNTHETIC-CODE")
        await press("회원 신청하기")
        await ready()
        expect(writes()).toMatchObject([{ call: "POST /api/trainer/members/applications", as: "MEMBER_1", header: null, cookies: false }])
        expect(JSON.parse(String(writes()[0].body))).toEqual({ code: "SYNTHETIC-CODE" })
        expect(screen()).toContain("연습 트레이너 트레이너에게 신청했어요")

        await press("트레이너")
        await ready()
        await follow()
        browser.server.sent = []
        await walk("/trainer/members")
        expect(screen()).toContain("연습 회원")
        expect([senders(), writes(), browser.shared()]).toEqual([new Set(["TRAINER"]), [], saved])
    })
})

describe("the banner of a role", () => {
    it("switches to another role, and nothing of the last one is left", async () => {
        await enter("트레이너")
        page.accountStorage().setItem("draft", "of the trainer")
        await press("회원 2")
        await ready()
        expect(browser.went).toEqual(["/"])
        expect(browser.server.entered().at(-1)).toMatchObject({ as: "OWNER", header: null, body: { persona: "MEMBER_2" } })
        // Between the two nothing is shown and nothing can be sent.
        expect(banner()).toBeNull()
        expect(screen()).not.toContain("보낼 루틴 고르기")
        await follow()
        expect(banner()).toContain("테스트 역할: 회원 2")
        expect(browser.roleData().filter((key) => key.includes(UID.TRAINER))).toEqual([])
        expect(button("회원 2").getAttribute("aria-pressed")).toBe("true")
    })

    it("leads back to the owner without a word about the role, and never shows the owner's app in between", async () => {
        await open("/admin/sandbox")
        const saved = browser.shared()
        await enter("회원 1")
        browser.server.sent = []
        await press("소유자로 돌아가기")
        expect(browser.went).toEqual(["/admin/sandbox"])
        expect(screen()).toContain("역할 화면을 닫았어요")
        expect(screen()).not.toContain("오늘의 운동")
        expect(senders().has("OWNER")).toBe(false)
        await follow()
        expect(banner()).toBeNull()
        expect(screen()).toContain("열 역할")
        expect(screen()).not.toContain("닫았어요")
        expect(browser.shared()).toBe(saved)
    })

    it("locks while something is sent, says so, and waits for it on the way back", async () => {
        await enter("회원 1")
        const answer = deferred<Reply>()
        browser.server.on("POST /api/workouts", () => answer.promise)
        let result: unknown
        await act(async () => void page.api.post("/api/workouts", { sets: 1 }).then((value) => (result = value)))
        await settle()
        expect(banner()).toContain("보낸 요청을 처리하고 있어요")
        for (const name of ["트레이너", "회원 2", "소유자로 돌아가기"]) expect([name, button(name).disabled]).toEqual([name, true])
        // The app's own sign-out waits as well.
        await act(async () => page.login().logout())
        expect(banner()).toContain("보낸 요청이 끝나면 소유자 화면으로 돌아가요")
        expect(browser.went).toEqual([])
        answer.resolve({ data: "saved" })
        await ready()
        expect([result, browser.went]).toEqual(["saved", ["/admin/sandbox"]])
    })

    it("keeps a link from opening a new tab, which would be the owner's", async () => {
        await enter("회원 1")
        const link = { origin: browser.location.origin, target: "" }
        const click = (data: object, to: object = link) =>
            browser.emitOnDocument("click", { button: 0, target: { closest: () => to }, ...data }).defaultPrevented
        expect([click({ ctrlKey: true }), click({ shiftKey: true }), click({}, { ...link, target: "_blank" })]).toEqual([true, true, true])
        expect([click({}), click({ ctrlKey: true }, { origin: "https://elsewhere.example.invalid", target: "" })]).toEqual([false, false])
        expect(toast).toHaveBeenCalledWith("새 탭은 내 실제 계정으로 열려요", expect.anything())
        await open("/admin/sandbox")
    })

    it("stays above a screen that crashed", async () => {
        await enter("회원 1")
        const GlobalError = (await import("@/app/global-error")).default
        /** What it draws inside of <body>, without the <title>, which React would move to a <head> that is not here. */
        const Crash = () => {
            const html = GlobalError({ error: new Error("x"), unstable_retry: () => {} }) as ReactElement<{ children: ReactElement<{ children: ReactElement[] }> }>
            return createElement(Fragment, null, ...html.props.children.props.children.filter(({ type }) => type !== "title"))
        }
        await mount(<Crash />)
        await settle()
        expect(banner()).toContain("테스트 역할: 회원 1")
    })
})

describe("screens that belong to the owner", () => {
    it.each(["/admin/accounts", "/admin/ai-budget", "/admin/sandbox", "/login", "/oauth2/redirect", "/dev/logs"])("%s stays closed to a role", async (path) => {
        await enter("회원 1")
        browser.server.sent = []
        await open(path)
        expect(screen()).toContain("테스트 역할로는 열 수 없는 화면이에요")
        expect(screen()).not.toMatch(/OWNER ONLY PAGE|열 역할/)
        expect(senders().has("OWNER")).toBe(false)
        expect(hrefs()).toContain("/")
        await press("소유자로 돌아가기", 1)
        expect(browser.went).toEqual(["/admin/sandbox"])
    })

    it("a role cannot sign out, withdraw or link the owner's account from its own settings", async () => {
        await open("/admin/sandbox")
        const saved = browser.shared()
        await enter("회원 1")
        await open("/my")
        expect(screen()).toContain("MEMBER_1 닉네임")
        expect(screen()).toContain("테스트 계정에는 소셜 로그인을 연결할 수 없어요")
        await open("/my?tab=settings")
        expect(screen()).toContain("테스트 계정은 탈퇴할 수 없어요")
        expect(names()).not.toContain("회원 탈퇴")

        await open("/my")
        await press("로그아웃")
        await ready()
        expect(browser.went).toEqual(["/admin/sandbox"])
        expect([browser.shared(), browser.server.session.calls, router.replace.mock.calls]).toEqual([saved, [], []])
        await follow()
        expect(screen()).toContain("열 역할")
    })
})

describe("a role that ended by itself", () => {
    it("empties the screen at once when the owner signs out in another tab", async () => {
        await enter("트레이너")
        browser.local.setItem(AUTH_KEY, JSON.stringify({ state: { token: null } }))
        await act(async () => browser.tell(AUTH_KEY))
        expect(screen()).toContain("내 로그인이 끝나거나 바뀌어 역할 화면을 닫았어요")
        expect(screen()).not.toContain("보낼 루틴 고르기")
        expect([banner(), browser.went]).toEqual([null, ["/admin/sandbox"]])
        // The page that follows is that of nobody.
        await follow()
        expect(names().filter((name) => /^(트레이너|회원)/.test(name))).toEqual([])
    })

    it("does not turn into the next account that signs in", async () => {
        await enter("회원 1")
        browser.signInOwner({ uid: B })
        await open("/")
        expect(screen()).toContain("역할 화면을 닫았어요")
        expect(screen()).not.toContain("오늘의 운동")
        expect(browser.server.sent.filter(({ token }) => token && JSON.parse(browser.local.getItem(AUTH_KEY)!).state.token === token)).toEqual([])
        await press("소유자 화면으로")
        expect(browser.went).toEqual(["/admin/sandbox"])
    })

    it("explains itself on the owner's start page after a refusal", async () => {
        await enter("회원 1")
        browser.server.endRoles()
        await act(async () => void (await page.api.get("/api/workouts").catch(() => {})))
        await follow()
        expect(screen()).toContain("서버가 이 역할을 더 받지 않아 닫았어요")
        // The owner is signed in as before and can choose again.
        await enter("회원 1")
        expect(banner()).toContain("회원 1")
    })
})

describe("the ten members", () => {
    it("open and switch among each other, each as its own account, and lead back to the owner", async () => {
        await open("/admin/sandbox")
        const saved = browser.shared()
        browser.server.sent = []
        await press("회원 10")
        await ready()
        await follow()
        expect([banner(), roles(), button("회원 10").getAttribute("aria-pressed")]).toEqual([expect.stringContaining("테스트 역할: 회원 10"), ELEVEN, "true"])
        expect(screen()).toContain("오늘의 운동")
        expect(senders()).toEqual(new Set(["MEMBER_10"]))
        page.accountStorage().setItem("draft", "of member 10")

        browser.server.sent = []
        await press("회원 3")
        await ready()
        await follow()
        expect([banner(), senders()]).toEqual([expect.stringContaining("테스트 역할: 회원 3"), new Set(["MEMBER_3"])])
        expect([page.accountStorage().getItem("draft"), browser.roleData().filter((key) => key.includes(UID.MEMBER_10))]).toEqual([null, []])
        await press("소유자로 돌아가기")
        await follow()
        expect([banner(), roles(), browser.shared()]).toEqual([null, ELEVEN, saved])
    })

    it("stay in one row that starts at the open role", async () => {
        const size = { offsetLeft: 700, offsetWidth: 70, clientWidth: 200 }
        Object.assign(FakeElement.prototype, size)
        browser.server.sent = []
        await press("회원 10")
        await ready()
        await follow()
        const row = all("DIV").find((el) => el.getAttribute("aria-label") === "테스트 역할 바꾸기") as unknown as { scrollLeft: number }
        expect(row.scrollLeft).toBe(635)
        for (const key of Object.keys(size)) Reflect.deleteProperty(FakeElement.prototype, key)
    })

    it("are not offered by a server that has only the first two, on the start page or in the banner", async () => {
        browser.server.on(STATE, { data: READY_THREE })
        await open("/admin/sandbox")
        expect([roles(), names()]).toEqual([ELEVEN.slice(0, 3), expect.not.arrayContaining(["샘플 기록 채우기", "테스트 회원 추가"])])
        await enter("회원 2")
        expect(roles()).toEqual(ELEVEN.slice(0, 3))
    })

    it("are added to the first three only when asked, and nothing is reset or filled for it", async () => {
        browser.server.on(STATE, { data: HALF_READY })
        await open("/admin/sandbox")
        expect(screen()).toContain("지금 있는 테스트 계정과 기록은 그대로 두고")
        expect([roles(), names()]).toEqual([[], ["테스트 회원 추가"]])
        browser.server.on(STATE, { data: READY })
        const add = button("테스트 회원 추가")
        await act(async () => {
            click(add)
            click(add)
        })
        await ready()
        expect(browser.server.controls).toMatchObject([
            { call: STATE },
            { call: PREPARE, as: "OWNER", header: null, body: undefined },
            { call: STATE },
        ])
        expect(browser.server.controls).toHaveLength(3)
        expect([roles(), page.readResetMark()]).toEqual([ELEVEN, null])
        expect(screen()).toContain("테스트 계정을 준비했어요")
    })

    it("are not called ready when the server still has only some of them", async () => {
        browser.server.on(STATE, { data: HALF_READY })
        browser.server.on(PREPARE, { data: HALF_READY })
        await open("/admin/sandbox")
        await press("테스트 회원 추가")
        await ready()
        expect(screen()).toContain("아직 모두 준비되지 않았어요")
        expect(screen()).not.toContain("테스트 계정을 준비했어요")
        expect([roles(), controls(PREPARE).length]).toEqual([[], 1])
    })

    it("are offered to be added when the server turns out to miss them", async () => {
        await open("/admin/sandbox")
        browser.server.on(ENTER, { status: 409, data: { code: "SANDBOX_NOT_READY" } })
        browser.server.on(STATE, { data: HALF_READY })
        await press("회원 5")
        await ready()
        expect(screen()).toContain("먼저 준비해 주세요")
        expect([names(), controls(PREPARE)]).toEqual([["테스트 회원 추가"], []])
    })
})

describe("the sample records", () => {
    const FILL = "샘플 기록 채우기"

    it.each([
        ["CREATED", "회원 10명의 샘플 기록을 채웠어요. 기준일은 2026-12-29이에요."],
        ["EXISTS", "샘플 기록이 이미 있어 바꾸지 않았어요. 기준일은 2026-12-29이에요."],
    ])("are asked for once by the button alone, as the owner: %s", async (status, message) => {
        const answer = deferred<Reply>()
        browser.server.on(SEED, () => answer.promise)
        await open("/admin/sandbox")
        expect(controls(SEED)).toEqual([])
        const fill = button(FILL)
        await act(async () => {
            click(fill)
            click(fill)
        })
        await settle()
        for (const name of [...ELEVEN, FILL, "테스트 데이터 초기화"]) expect([name, button(name).disabled]).toEqual([name, true])
        answer.resolve({ data: seeded({ status }) })
        await ready()
        expect(screen()).toContain(message)
        expect(controls(SEED)).toMatchObject([{ as: "OWNER", header: null, cookies: false, body: undefined }])
        // Nothing else was changed for it, and open roles in other tabs stay open.
        expect([controls(RESET), controls(PREPARE), page.readResetMark(), roles()]).toEqual([[], [], null, ELEVEN])
    })

    it.each<[string, Reply, string]>([
        ["a conflict", { status: 409, data: { code: "SANDBOX_SEED_CONFLICT" } }, "이미 다른 기록이 있거나 샘플이 일부만 남아 있을 수 있어요"],
        ["a conflict without a code", { status: 409 }, "자동으로 다시 시도하거나 지우지 않으니"],
        ["missing accounts", { status: 409, data: { code: "SANDBOX_NOT_READY" } }, "테스트 계정이 모두 준비되지 않아"],
        ["other work", { status: 409, data: { code: "SANDBOX_BUSY" } }, "다른 요청을 처리하고 있어 바뀐 내용이 없어요"],
        ["a server without them", { status: 404 }, "아직 샘플 기록 기능이 없어요"],
        ["a refusal", { status: 403 }, "이 계정으로는 이용할 수 없어요"],
        ["a failure", { status: 500 }, "채워졌는지 확인하지 못했어요"],
        ["an unknown sample", { data: seeded({ version: "coach-2" }) }, "채워졌는지 확인하지 못했어요"],
    ])("are explained and never asked for again after %s", async (_name, reply, message) => {
        browser.server.on(SEED, reply)
        await open("/admin/sandbox")
        await press(FILL)
        await ready()
        expect(screen()).toContain(message)
        expect(screen()).not.toContain("샘플 기록을 채웠어요")
        expect([controls(SEED).length, controls(RESET), page.readResetMark()]).toEqual([1, [], null])
    })

    it("wait for a role in another tab that is sending something", async () => {
        await open("/admin/sandbox")
        const settled = deferred<void>()
        void navigator.locks.request("fitcore-persona-writes", { mode: "shared" }, () => settled.promise)
        await press(FILL)
        await ready()
        expect(screen()).toContain("처리하고 있어 샘플 기록을 채우지 않았어요")
        expect(controls(SEED)).toEqual([])
        settled.resolve()
    })

    it("are not asked for when a role was pressed just before", async () => {
        await open("/admin/sandbox")
        const answer = deferred<Reply>()
        browser.server.on(ENTER, () => answer.promise)
        const [member, fill] = [button("회원 4"), button(FILL)]
        await act(async () => {
            click(member)
            click(fill)
        })
        await settle()
        answer.resolve({ status: 503 })
        await ready()
        expect([browser.server.entered().length, controls(SEED)]).toEqual([1, []])
        // Free again after the failure.
        browser.server.on(SEED, { data: seeded() })
        await press(FILL)
        await ready()
        expect(controls(SEED)).toHaveLength(1)
    })
})

describe("resetting from the owner's start page", () => {
    const resets = () => browser.server.controls.filter(({ call }) => call === RESET)

    it("needs the tick, is sent once as the owner, and closes the roles of other tabs", async () => {
        await open("/admin/sandbox")
        await press("테스트 데이터 초기화")
        expect(dialog()).toContain("다른 탭에 열린 역할 화면은 닫혀요")
        await press("초기화")
        expect([resets(), page.readResetMark()]).toEqual([[], null])
        await check("테스트 데이터만 지우는 것을 확인했어요")
        await press("초기화")
        await ready()
        expect(resets()).toMatchObject([{ as: "OWNER", header: null, body: { confirmed: true } }])
        expect(page.readResetMark()).not.toBeNull()
        expect(screen()).toContain("처음 상태로 되돌렸어요")
    })

    it("changes nothing while a role in another tab is sending something", async () => {
        await open("/admin/sandbox")
        const saved = browser.shared()
        const settled = deferred<void>()
        void navigator.locks.request("fitcore-persona-writes", { mode: "shared" }, () => settled.promise)
        await press("테스트 데이터 초기화")
        await check("테스트 데이터만 지우는 것을 확인했어요")
        await press("초기화")
        await ready()
        expect(screen()).toContain("다른 탭의 테스트 화면에서 보낸 요청을 처리하고 있어 초기화하지 않았어요")
        expect([resets(), browser.shared()]).toEqual([[], saved])
        settled.resolve()
    })
})
