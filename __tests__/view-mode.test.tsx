import { act, type ReactNode } from "react"
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest"
import AppShell from "@/app/components/AppShell"
import Header from "@/app/components/Header"
import { isActive, modeAt, navItems, type Mode } from "@/app/components/modes"
import { parseViewMode, useViewModeStore } from "@/app/components/viewMode"
import AxiosController from "@/lib/axios/AxiosController"
import { all, click, installDom, mount, screen, settle, signIn } from "./sandbox-pt-dom"

/* The real header and shell on the real React DOM. The server follows role.md, section 4. */

const { auth, nav, agreement } = await vi.hoisted(async () => {
    const { create } = await import("zustand")
    return {
        auth: create(() => ({ token: null as string | null, loginId: 0, isLoading: false, user: null as object | null })),
        nav: create(() => ({ path: "/", search: "" })),
        agreement: create(() => ({ phase: "accepted" })),
    }
})
const persona = vi.hoisted(() => ({ token: null as string | null }))

vi.mock("@/store/authStore", () => ({ useAuthStore: auth }))
vi.mock("@/store/agreementStore", () => ({ useAgreementPhase: () => agreement((state) => state.phase) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), put: vi.fn() } }))
vi.mock("@/lib/persona/page", async (original) => ({
    ...(await original<typeof import("@/lib/persona/page")>()),
    isPersonaPage: () => persona.token !== null,
    activePersona: () => (persona.token === null ? null : { token: persona.token }),
}))
vi.mock("@/components/AiStatusIndicator", () => ({ default: () => null }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/navigation", () => ({
    usePathname: () => nav((state) => state.path),
    useSearchParams: () => new URLSearchParams(nav((state) => state.search)),
}))
vi.mock("next/link", () => ({
    default: ({ href, children, onNavigate, prefetch, ...rest }: { href: string; children: ReactNode; onNavigate?: () => void; prefetch?: boolean }) => (
        <a
            {...rest}
            href={href}
            data-prefetch={String(prefetch)}
            onClick={() => {
                onNavigate?.()
                const [path, search = ""] = href.split("?")
                nav.setState({ path, search })
            }}
        >
            {children}
        </a>
    ),
}))

installDom()

const MODE = "/api/v1/auth/mode"
const ME = "/api/trainer/me"
const get = vi.mocked(AxiosController.get)
const put = vi.mocked(AxiosController.put)
const asked = () => get.mock.calls.map(([url]) => url)
const refused = (status: number, code = "") => ({ response: { status, data: { code } } })

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenOf = (sub: string) => `${encode({ alg: "none" })}.${encode({ sub })}.sig`

const NO_ACCESS = { trainer: false, admin: false, operator: false, research: false }
const answer = (mode: string, availableModes: string[], access: object = {}, more: object = {}) => ({
    mode,
    availableModes,
    accountRole: mode,
    owner: false,
    grants: [],
    mfa: { required: false, verified: false, verifiedUntil: null },
    access: { ...NO_ACCESS, ...access },
    ...more,
})
const MEMBER = answer("MEMBER", ["MEMBER"])
const TRAINER = answer("TRAINER", ["MEMBER", "TRAINER"], { trainer: true })
const DELEGATE = answer("ADMIN", ["MEMBER", "TRAINER", "ADMIN"], { admin: true })
const OWNER = { ...DELEGATE, owner: true }
const OPERATOR = answer("MEMBER", ["MEMBER", "TRAINER", "ADMIN"], { operator: true }, { grants: ["OPERATOR"] })

let logins = 0
function signInAs(sub: string) {
    const token = tokenOf(sub)
    signIn(token)
    auth.setState({ token, loginId: ++logins, isLoading: false, user: { role: "ROLE_USER", profileImage: null } })
}

async function open(path: string) {
    nav.setState({ path, search: "" })
    await mount(
        <>
            <Header />
            <AppShell>
                <p>본문</p>
            </AppShell>
        </>,
    )
}
async function go(path: string, search = "") {
    await act(async () => nav.setState({ path, search }))
    await settle()
}
const linksIn = (label: string) =>
    all("NAV")
        .filter((el) => el.getAttribute("aria-label") === label)
        .map((el) => all("A").filter((link) => el.contains(link)))
const label = (el: ReturnType<typeof all>[number]) => el.textContent.trim()
/** One list for the header and, where it is there, one for the bar at the bottom. */
const menus = () => linksIn("주요 메뉴").map((links) => links.map(label))
const current = () => linksIn("주요 메뉴").map((links) => links.filter((link) => link.getAttribute("aria-current") === "page").map(label))
const modes = () => (linksIn("모드 전환")[0] ?? []).map(label)
const currentMode = () => (linksIn("모드 전환")[0] ?? []).filter((link) => link.getAttribute("aria-current") === "true").map(label)
async function choose(name: string) {
    const link = linksIn("모드 전환")[0].find((item) => label(item) === name)!
    await act(async () => click(link))
    await settle()
}

const PERSONAL = ["홈", "운동", "식단", "통계", "마이"]
const FOR_TRAINER = ["오늘", "회원", "일정", "코치", "더보기"]
const FOR_ADMIN = ["계정", "AI 예산", "보고서", "더보기"]

beforeEach(() => {
    for (const flag of ["TRAINER", "TRAINER_PT", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    get.mockReset()
    put.mockReset()
    persona.token = null
    agreement.setState({ phase: "accepted" })
    signInAs("a@example.invalid")
})
afterEach(() => {
    vi.unstubAllEnvs()
    vi.useRealTimers()
})

describe("the rules", () => {
    const ALL: Mode[] = ["personal", "trainer", "admin"]

    it.each<[string, Mode | null, Mode[], Mode]>([
        ["/", "trainer", ALL, "personal"],
        ["/workout/history", "admin", ALL, "personal"],
        ["/trainer/members", null, ALL, "trainer"],
        ["/coaching", "personal", ALL, "trainer"],
        ["/admin/ai-budget", "personal", ALL, "admin"],
        ["/privacy/trainer/reports", "personal", ALL, "admin"],
        // Shared screens go on with the mode before them.
        ["/my", "trainer", ALL, "trainer"],
        ["/privacy/trainer", "admin", ALL, "admin"],
        ["/ai-budget", null, ALL, "personal"],
        // A path that only begins alike is another screen.
        ["/trainers", "personal", ALL, "personal"],
        // A member uses the trainer area too, to ask for a connection, and stays in the personal menu.
        ["/trainer/members", null, ["personal"], "personal"],
        ["/admin/accounts", "admin", ["personal", "trainer"], "personal"],
    ])("%s after %s with %j is %s", (path, last, available, expected) => {
        expect(modeAt(path, available, last)).toBe(expected)
    })

    it("marks one item at most as the current one, in every menu and on every screen", () => {
        const PATHS = ["/", "/workout", "/nutrition/log", "/my", "/trainer", "/trainer/members", "/trainer/members/care", "/trainer/help", "/trainer/shares", "/pt-calendar", "/coaching", "/admin", "/admin/accounts/audit", "/admin/ai-budget", "/privacy/trainer", "/privacy/trainer/reports", "/ai-budget"]
        for (const mode of ALL) {
            for (const path of PATHS) {
                for (const tab of [null, "stats", "profile"]) {
                    const active = navItems(mode).filter((item) => isActive(item, mode, path, tab))
                    expect([mode, path, tab, active.length <= 1]).toEqual([mode, path, tab, true])
                }
            }
            for (const item of navItems(mode)) {
                const [path, search] = item.href.split("?")
                expect(navItems(mode).filter((other) => isActive(other, mode, path, new URLSearchParams(search).get("tab")))).toEqual([item])
            }
        }
    })

    it("offers a trainer only screens that this build has", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_HELP_ENABLED", "")
        expect(navItems("trainer").map(({ label: name }) => name)).toEqual(["오늘", "회원", "코칭", "더보기"])
    })

    it.each<[string, object, Mode[], boolean]>([
        ["a member", MEMBER, ["personal"], false],
        ["a trainer", TRAINER, ["personal", "trainer"], false],
        ["a delegated admin", DELEGATE, ["personal", "admin"], false],
        ["the owner, for whom trainer data stays closed", OWNER, ["personal", "admin"], true],
        ["an operator, for whom no screen of this app is open", OPERATOR, ["personal"], false],
        ["access without the mode", answer("MEMBER", ["MEMBER"], { trainer: true, admin: true }), ["personal"], false],
        ["access that is not exactly true", answer("MEMBER", ["MEMBER", "TRAINER"], { trainer: "true" }), ["personal"], false],
        ["an owner that is not exactly true", { ...DELEGATE, owner: "true" }, ["personal", "admin"], false],
    ])("reads the modes of %s", (_name, data, available, owner) => {
        expect(parseViewMode(data)).toMatchObject({ modes: available, owner, kept: true })
    })

    it.each([null, [], {}, { ...MEMBER, mode: "OWNER" }, { ...MEMBER, availableModes: "MEMBER" }, { ...MEMBER, access: null }])("rejects %j", (data) => {
        expect(() => parseViewMode(data)).toThrow("[Trainer Contract]")
    })
})

describe("the menus", () => {
    it("are what they were for a member, with one request and nothing to switch", async () => {
        get.mockResolvedValue(MEMBER)
        await open("/")
        expect([menus(), current(), modes()]).toEqual([[PERSONAL, PERSONAL], [["홈"], ["홈"]], []])
        for (const path of ["/workout", "/trainer/members", "/my"]) await go(path)
        expect([menus(), asked()]).toEqual([[PERSONAL, PERSONAL], [MODE]])
        await go("/my", "tab=stats")
        expect(current()).toEqual([["통계"], ["통계"]])
    })

    it("show a trainer the trainer's screens, and the personal ones in the personal mode", async () => {
        get.mockResolvedValue(TRAINER)
        await open("/trainer")
        expect([menus(), current()]).toEqual([[FOR_TRAINER, FOR_TRAINER], [["오늘"], ["오늘"]]])
        expect([modes(), currentMode()]).toEqual([["개인", "트레이너"], ["트레이너"]])
        await go("/trainer/members/care")
        expect(current()).toEqual([["회원"], ["회원"]])
        // Shared by all modes.
        await go("/my")
        expect([menus()[1], current()[1], currentMode()]).toEqual([FOR_TRAINER, ["더보기"], ["트레이너"]])
        await go("/")
        expect([menus()[1], currentMode()]).toEqual([PERSONAL, ["개인"]])
        await go("/my")
        expect([menus()[1], currentMode()]).toEqual([PERSONAL, ["개인"]])
        expect(asked()).toEqual([MODE])
    })

    it("start with the mode that the server remembers on a screen that all share", async () => {
        get.mockResolvedValue({ ...TRAINER, mode: "MEMBER" })
        await open("/my")
        expect([menus()[1], currentMode()]).toEqual([PERSONAL, ["개인"]])
        signInAs("b@example.invalid")
        get.mockResolvedValue(TRAINER)
        await open("/my")
        expect([menus()[1], currentMode()]).toEqual([FOR_TRAINER, ["트레이너"]])
    })

    it("show the owner the admin screens and the test roles, but no trainer mode", async () => {
        get.mockResolvedValue(OWNER)
        await open("/admin/accounts")
        expect([menus(), current()]).toEqual([[FOR_ADMIN, FOR_ADMIN], [["계정"], ["계정"]]])
        expect([modes(), currentMode()]).toEqual([["개인", "관리자", "체험"], ["관리자"]])
        expect(linksIn("모드 전환")[0].map((link) => link.getAttribute("href"))).toEqual(["/", "/admin/accounts", "/admin/sandbox"])
    })

    it("leave the test roles out for a delegated admin", async () => {
        get.mockResolvedValue(DELEGATE)
        await open("/")
        expect(modes()).toEqual(["개인", "관리자"])
    })

    it("have no bar with personal tabs under an admin screen until the role is known, or for an account without it", async () => {
        let resolve: (value: unknown) => void = () => {}
        get.mockReturnValue(new Promise((done) => (resolve = done)))
        await open("/admin/accounts")
        expect([menus(), modes()]).toEqual([[PERSONAL], []])
        resolve(MEMBER)
        await settle()
        expect([menus(), modes()]).toEqual([[PERSONAL], []])
    })

    it("load no screen of a role ahead", async () => {
        get.mockResolvedValue(OWNER)
        await open("/admin/accounts")
        for (const links of [...linksIn("주요 메뉴"), ...linksIn("모드 전환")]) {
            expect(new Set(links.map((link) => link.getAttribute("data-prefetch")))).toEqual(new Set(["false"]))
        }
    })

    it("say that this is a beta, also before signing in", async () => {
        auth.setState({ token: null, user: null })
        await open("/")
        expect(screen()).toContain("베타")
        expect(get).not.toHaveBeenCalled()
    })
})

describe("switching", () => {
    it("opens the screen at once, tells the server, and keeps the mode on shared screens", async () => {
        get.mockResolvedValue({ ...OWNER, mode: "MEMBER" })
        let resolve: (value: unknown) => void = () => {}
        put.mockReturnValue(new Promise((done) => (resolve = done)))
        await open("/")
        await choose("관리자")
        expect([nav.getState().path, currentMode(), menus()[1]]).toEqual(["/admin/accounts", ["관리자"], FOR_ADMIN])
        expect(put.mock.calls).toEqual([[MODE, { mode: "ADMIN" }]])
        resolve(OWNER)
        await settle()
        await go("/my")
        expect([currentMode(), menus()[1]]).toEqual([["관리자"], FOR_ADMIN])
        put.mockResolvedValue({ ...OWNER, mode: "MEMBER" })
        await choose("개인")
        expect([nav.getState().path, put.mock.calls.at(-1), asked()]).toEqual(["/", [MODE, { mode: "MEMBER" }], [MODE]])
    })

    it("goes by the last press when the answers arrive the other way round", async () => {
        get.mockResolvedValue({ ...TRAINER, mode: "MEMBER" })
        const answers: ((value: unknown) => void)[] = []
        put.mockImplementation(() => new Promise((done) => answers.push(done as never)))
        await open("/")
        await choose("트레이너")
        await choose("개인")
        answers[1]({ ...TRAINER, mode: "MEMBER" })
        await settle()
        answers[0](TRAINER)
        await settle()
        expect([put.mock.calls.map(([, body]) => body), useViewModeStore.getState().view?.chosen]).toEqual([[{ mode: "TRAINER" }, { mode: "MEMBER" }], "personal"])
    })

    it("does not tell the server what it knows", async () => {
        get.mockResolvedValue(TRAINER)
        await open("/trainer/members")
        await choose("트레이너")
        expect([nav.getState().path, put.mock.calls]).toEqual(["/trainer", []])
    })

    it.each([
        ["MODE_NOT_ALLOWED", MEMBER, []],
        ["REAUTH_REQUIRED", { ...OWNER, mode: "MEMBER" }, ["개인", "관리자", "체험"]],
    ])("asks again what is open after a refusal: %s", async (code, now, left) => {
        get.mockResolvedValueOnce({ ...OWNER, mode: "MEMBER" }).mockResolvedValue(now)
        put.mockRejectedValue(refused(403, code))
        await open("/")
        await choose("관리자")
        expect([asked(), modes()]).toEqual([[MODE, MODE], left])
        // The menu follows. The screen itself says that it is closed.
        expect(menus()).toEqual(left.length ? [FOR_ADMIN, FOR_ADMIN] : [PERSONAL])
    })
})

describe("without the new server", () => {
    const byUrl = (mode: unknown, me: unknown) =>
        get.mockImplementation(async (url: string) => {
            const found = url === MODE ? mode : me
            if (found !== null && typeof found === "object" && "response" in found) throw found
            return found as never
        })

    it.each([401, 403, 404, 500])("goes by the role of the account after a %i, and keeps the choice in this tab", async (status) => {
        byUrl(refused(status), { role: "TRAINER", applicationStatus: "APPROVED" })
        await open("/trainer")
        expect([asked(), modes(), menus()[1]]).toEqual([[MODE, ME], ["개인", "트레이너"], FOR_TRAINER])
        await choose("개인")
        await go("/my")
        expect([currentMode(), put.mock.calls]).toEqual([["개인"], []])
    })

    it.each<[string, object, string[]]>([
        ["the owner", { role: "ADMIN", owner: true }, ["개인", "관리자", "체험"]],
        ["a delegated admin", { role: "ADMIN" }, ["개인", "관리자"]],
        ["a member who claims more", { role: "MEMBER", owner: true }, []],
        ["a role that this build does not know", { role: "MANAGER" }, []],
    ])("shows %s what that role has", async (_name, me, expected) => {
        byUrl({ mode: "NEW" }, me)
        await open("/")
        expect(modes()).toEqual(expected)
    })

    it("stays with the personal menu without a connection, and asks again on the next screen", async () => {
        get.mockRejectedValueOnce(new Error("Network Error"))
        await open("/trainer")
        expect([asked(), modes(), menus()]).toEqual([[MODE], [], [PERSONAL, PERSONAL]])
        get.mockResolvedValue(TRAINER)
        await go("/trainer/members")
        expect([modes(), menus()[1]]).toEqual([["개인", "트레이너"], FOR_TRAINER])
    })
})

describe("whose menu it is", () => {
    it("never asks for the mode on the page of a test role, which has no way to the owner's screens", async () => {
        persona.token = tokenOf("trainer@sandbox.invalid")
        auth.setState({ token: persona.token })
        get.mockResolvedValue({ role: "TRAINER", owner: true, applicationStatus: "NONE" })
        await open("/trainer")
        expect([modes(), menus()[1]]).toEqual([["개인", "트레이너"], FOR_TRAINER])
        await choose("개인")
        expect([asked(), put.mock.calls]).toEqual([[ME], []])
        expect(all("A").filter((link) => link.getAttribute("href")?.startsWith("/admin"))).toEqual([])
    })

    it("shows nothing of the last account to the next one, whose late answer is not used either", async () => {
        get.mockResolvedValue(OWNER)
        await open("/my")
        expect(modes()).toEqual(["개인", "관리자", "체험"])
        const answers: ((value: unknown) => void)[] = []
        get.mockImplementation(() => new Promise((done) => answers.push(done as never)))
        await act(async () => signInAs("b@example.invalid"))
        await settle()
        expect([modes(), menus()[1], answers.length]).toEqual([[], PERSONAL, 1])
        await act(async () => signInAs("c@example.invalid"))
        await settle()
        answers[0](OWNER)
        await settle()
        expect(modes()).toEqual([])
        answers[1](TRAINER)
        await settle()
        expect(modes()).toEqual(["개인", "트레이너"])
    })

    it("starts anew when the same account signs in again", async () => {
        get.mockResolvedValue(TRAINER)
        await open("/my")
        get.mockResolvedValue(MEMBER)
        await act(async () => signInAs("a@example.invalid"))
        await settle()
        expect([modes(), asked()]).toEqual([[], [MODE, MODE]])
    })

    it("hides everything of the role while another tab has another account", async () => {
        get.mockResolvedValue(TRAINER)
        await open("/trainer")
        signIn(tokenOf("b@example.invalid"))
        await go("/trainer/members")
        expect([modes(), menus()[1]]).toEqual([[], PERSONAL])
    })

    it("notices after a while that the role was taken away", async () => {
        const start = Date.now()
        const now = vi.spyOn(Date, "now").mockReturnValue(start)
        get.mockResolvedValue(TRAINER)
        await open("/trainer")
        get.mockResolvedValue(MEMBER)
        now.mockReturnValue(start + 4 * 60_000)
        await go("/trainer/members")
        expect(modes()).toEqual(["개인", "트레이너"])
        now.mockReturnValue(start + 6 * 60_000)
        await go("/my")
        expect([modes(), menus()[1], asked()]).toEqual([[], PERSONAL, [MODE, MODE]])
        now.mockRestore()
    })

    it.each<[string, () => void, string]>([
        ["the flag is off", () => void vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", ""), "/"],
        ["the terms are not accepted", () => agreement.setState({ phase: "required" }), "/"],
        ["the login is still being read", () => auth.setState({ isLoading: true }), "/"],
        ["nobody is signed in", () => auth.setState({ token: null }), "/"],
        ["the login screen is open", () => {}, "/login"],
        ["the owner chooses a test role", () => {}, "/admin/sandbox"],
        ["a workout is running", () => {}, "/ai_routine/player"],
    ])("asks nothing while %s", async (_name, arrange, path) => {
        arrange()
        await open(path)
        expect([asked(), modes()]).toEqual([[], []])
        if (path !== "/") expect(menus()).toEqual([])
    })
})
