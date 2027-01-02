import { act, type ComponentType, type ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createTrainerAdminApi } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { loadAdminBudget } from "@/app/ai-budget/budgetApi"
import CoachingHome from "@/app/coaching/CoachingHome"
import BottomNav from "@/app/components/BottomNav"
import ModeSwitch from "@/app/components/ModeSwitch"
import { AccountRoleMenu } from "@/app/components/RoleMenu"
import { useViewModeStore } from "@/app/components/viewMode"
import { ImportEntry } from "@/app/my/equipment/SharedImport"
import PtCalendarClient from "@/app/pt-calendar/PtCalendarClient"
import { actAsTrainer } from "@/app/trainer/actingRole"
import trainerApi from "@/app/trainer/api"
import { ContractError } from "@/app/trainer/contract"
import HelpClient from "@/app/trainer/help/HelpClient"
import CareClient from "@/app/trainer/members/care/CareClient"
import MembersClient from "@/app/trainer/members/MembersClient"
import { forgetRoster } from "@/app/trainer/members/rosterMemory"
import SettlementsClient from "@/app/trainer/settlements/SettlementsClient"
import SharesClient from "@/app/trainer/shares/SharesClient"
import TrainerClient from "@/app/trainer/TrainerClient"
import WeightClient from "@/app/trainer/weight/WeightClient"
import AxiosController from "@/lib/axios/AxiosController"
import { bodiesOf, countOf, held, installDom, inTurn, local, ME, mount, press, resetServer, sent, server, session, settle, status, text, timeout, TOKEN, unmount } from "./flow-harness"

/*
 * The owner in the real trainer mode. The server goes on calling the account ADMIN with `owner: true`, so everything here runs
 * the real menus, screens and axios instance together. Only the network is replaced.
 */

const { auth, nav, logout, persona } = await vi.hoisted(async () => {
    const { create } = await import("zustand")
    const logout = vi.fn()
    return {
        logout,
        auth: create(() => ({ token: null as string | null, loginId: 1, isLoading: false, user: { email: "me@example.invalid" } as object | null, logout })),
        nav: create(() => ({ path: "/", search: "" })),
        persona: { on: false },
    }
})
vi.mock("@/store/authStore", () => ({ useAuthStore: auth }))
vi.mock("@/store/agreementStore", () => ({ useAgreementPhase: () => "accepted" }))
vi.mock("@/lib/persona/page", async (original) => ({ ...(await original<typeof import("@/lib/persona/page")>()), isPersonaPage: () => persona.on }))
vi.mock("@/app/trainer/invitations/InviteQr", () => ({ default: () => null }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
    usePathname: () => nav((state) => state.path),
    useSearchParams: () => new URLSearchParams(nav((state) => state.search)),
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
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
vi.mock("recharts", () => {
    const Nothing = () => null
    return { Bar: Nothing, BarChart: Nothing, CartesianGrid: Nothing, Line: Nothing, LineChart: Nothing, ResponsiveContainer: Nothing, Tooltip: Nothing, XAxis: Nothing, YAxis: Nothing }
})

/* ---------- the app ---------- */

const SCREENS: Record<string, ComponentType> = {
    "/trainer": TrainerClient,
    "/trainer/members": MembersClient,
    "/trainer/members/care": CareClient,
    "/trainer/weight": WeightClient,
    "/trainer/shares": SharesClient,
    "/trainer/settlements": SettlementsClient,
    "/trainer/help": HelpClient,
    "/pt-calendar": PtCalendarClient,
    "/coaching": CoachingHome,
    "/my": () => (
        <>
            <AccountRoleMenu accountId={ME} />
            <ImportEntry accountId={ME} disabled={false} onOpen={() => {}} />
        </>
    ),
}
function App() {
    const Screen = SCREENS[nav((state) => state.path)]
    return (
        <>
            {/* On the settings tab in the app. Here it is beside every screen, to show which mode that is in. */}
            <ModeSwitch />
            {Screen && <Screen />}
            <BottomNav />
        </>
    )
}
async function open(path: string, search = "") {
    nav.setState({ path, search })
    await mount(<App />)
}
async function go(path: string, search = "") {
    await act(async () => nav.setState({ path, search }))
    await settle()
}

type FakeNode = {
    nodeName: string
    textContent: string
    childNodes: FakeNode[]
    listeners: { type: string; capture: boolean; run: (event: object) => void }[]
    parentNode: FakeNode | null
    getAttribute: (name: string) => string | null
}
const all = (node: FakeNode): FakeNode[] => node.childNodes.flatMap((child) => [child, ...all(child)])
const linksIn = (label: string) =>
    all((document as unknown as { body: FakeNode }).body)
        .filter((node) => node.nodeName === "NAV" && node.getAttribute("aria-label") === label)
        .flatMap(all)
        .filter((node) => node.nodeName === "A")
const names = (label: string) => linksIn(label).map((link) => link.textContent.trim())
const modes = () => names("모드 전환")
const currentMode = () => linksIn("모드 전환").filter((link) => link.getAttribute("aria-current") === "true").map((link) => link.textContent.trim())
async function choose(name: string) {
    const link = linksIn("모드 전환").find((item) => item.textContent.trim() === name)!
    const path: FakeNode[] = []
    for (let node: FakeNode | null = link; node; node = node.parentNode) path.push(node)
    const event = { type: "click", target: link, bubbles: true, button: 0, timeStamp: 0, defaultPrevented: false, preventDefault: () => {}, stopPropagation: () => {} }
    await act(async () => {
        for (const node of path) for (const item of [...node.listeners]) if (item.type === "click" && !item.capture) item.run(event)
    })
    await settle()
}

/* ---------- the server ---------- */

const ROLE = "get /api/trainer/me"
const MODE = "get /api/v1/auth/mode"
const PUT_MODE = "put /api/v1/auth/mode"
const DESK = "get /api/trainer/desk"
const LINKS = "get /api/trainer/links"
const MEMBERS = "get /api/trainer/members"
const SETTLEMENTS = "get /api/trainer/links/pt-settlements"
const INVITE = "post /api/v1/invitations"

const OWNER = { role: "ADMIN", owner: true, applicationStatus: "NONE" }
const DELEGATE = { role: "ADMIN", owner: false, applicationStatus: "NONE" }
const modeAnswer = (mode: string, access: object = {}, over: object = {}) => ({
    mode,
    availableModes: ["MEMBER", "TRAINER", "ADMIN"],
    accountRole: "ADMIN",
    owner: true,
    grants: [],
    mfa: { required: false, verified: false, verifiedUntil: null },
    access: { trainer: true, admin: true, operator: true, research: false, ...access },
    ...over,
})
const link = (linkId: string, partnerAlias: string) => ({ linkId, partnerAlias, createdAt: "2026-12-01T03:00:00Z" })
const person = (linkId: string, name: string) => ({ linkId, name, appliedOn: "2026-11-02", sameName: false, ledgerVersion: 1 })
const refused = (code: number) => (config: object) => {
    throw Object.assign(status(code), { config })
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenOf = (sub: string, more: object = {}) => `${encode({ alg: "none" })}.${encode({ sub, auth: "ROLE_USER", ...more })}.sig`
const OTHER = tokenOf("other@example.invalid")
const store = (token: string | null) => void local.set("auth-storage", JSON.stringify({ state: { token } }))
async function signIn(token: string | null, loginId: number) {
    store(token)
    await act(async () => auth.setState({ token, loginId, user: token === null ? null : { email: "somebody" } }))
    await settle()
}

/** About the account itself. The last one is the owner's own budget, which /trainer shows to them as an administrator. */
const OF_THE_ACCOUNT = ["/api/trainer/me", "/api/v1/auth/mode", "/api/admin/ai-budget"]
const memberRequests = () => sent.map(({ url }) => url!.split("?")[0]).filter((url) => !OF_THE_ACCOUNT.includes(url))

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: Date.UTC(2026, 11, 29, 1, 0) })
    resetServer()
    forgetRoster()
    for (const flag of ["PT", "PT_SESSIONS", "HELP"]) vi.stubEnv(`NEXT_PUBLIC_TRAINER_${flag}_ENABLED`, "true")
    persona.on = false
    logout.mockReset()
    auth.setState({ token: TOKEN, loginId: 1, isLoading: false, user: { email: ME } })
    useViewModeStore.setState({ login: null, view: null, last: null })
    ;(document as unknown as { visibilityState: string }).visibilityState = "visible"
    Object.assign(server, {
        [ROLE]: () => OWNER,
        [MODE]: () => modeAnswer("ADMIN"),
        [PUT_MODE]: ({ data }: { data: string }) => modeAnswer((JSON.parse(data) as { mode: string }).mode),
        [LINKS]: () => [link("link-a", "하늘"), link("link-b", "바다")],
        [DESK]: ({ url }: { url: string }) => {
            const asked = new URLSearchParams(url.split("?")[1])
            return {
                today: "2026-12-29",
                from: asked.get("from"),
                to: asked.get("to"),
                ptEnabled: true,
                outcomesEnabled: true,
                members: [person("link-a", "하늘"), person("link-b", "바다")],
                lessons: [],
                pendingProposals: { count: 0, items: [] },
                missingOutcomes: { count: 0, items: [] },
            }
        },
        [MEMBERS]: () => [{ applicationId: "a-1", status: "ACTIVE", partnerAlias: "하늘", linkId: "link-a", createdAt: "2026-12-01T03:00:00Z" }],
        "get /api/trainer/members/capacity": () => ({ maxMembers: 10, activeCount: 1, remaining: 9 }),
        "get /api/trainer/invites": () => [],
        "get /api/routines/finals": () => ({ content: [], last: true }),
        "get /api/v1/invitations": () => [],
        [SETTLEMENTS]: () => ({ items: [], hasNext: false }),
    })
})
afterEach(async () => {
    await unmount()
    // Nothing of a mode or a member is stored, and nothing is ever sent as a test role.
    expect([[...local.keys()], [...session.keys()]]).toEqual([["auth-storage"], []])
    expect(sent.filter(({ headers }) => headers.has("X-FitCore-Sandbox"))).toEqual([])
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

/** The screens of the trainer area, what each asks for as a trainer only, and what it says to an administrator. */
const AREA: [path: string, search: string, request: string, closed: string][] = [
    ["/trainer", "", DESK, "회원·계정 관리"],
    ["/trainer/members", "", MEMBERS, "관리자 계정이에요"],
    ["/trainer/members/care", "linkId=link-a", "get /api/trainer/care/link-a", "트레이너 계정에서 볼 수 있어요"],
    ["/trainer/weight", "", LINKS, "관리자 계정이에요"],
    ["/pt-calendar", "", DESK, "관리자 계정이에요"],
    ["/trainer/shares", "", LINKS, "이 계정으로는 볼 수 없어요"],
    ["/coaching", "", LINKS, "관리자 계정으로는 볼 수 없어요"],
    ["/trainer/settlements", "", SETTLEMENTS, "관리자 계정이에요"],
    ["/trainer/help", "", LINKS, "승인된 트레이너만 쓸 수 있어요"],
]

describe("the owner, for whom the server opens the trainer mode", () => {
    it("gets from the switch to the members with one press, without waiting for the mode to be saved", async () => {
        const saving = held()
        server[PUT_MODE] = saving.answer
        await open("/")
        expect([modes(), currentMode()]).toEqual([["개인", "트레이너", "관리자"], ["개인"]])
        expect(memberRequests()).toEqual([])

        await choose("트레이너")
        expect([nav.getState().path, currentMode()]).toEqual(["/trainer", ["트레이너"]])
        expect(bodiesOf(PUT_MODE)).toEqual([{ mode: "TRAINER" }])
        expect(countOf(DESK)).toBeGreaterThan(0)
        expect(text()).not.toContain("회원·계정 관리")

        await go("/trainer/members")
        expect(text()).toContain("하늘")
        expect(text()).not.toContain("관리자 계정이에요")

        // The answer changes nothing on screen.
        saving.resolve(modeAnswer("TRAINER"))
        await settle()
        expect(currentMode()).toEqual(["트레이너"])
        expect(text()).toContain("하늘")
    })

    // The saved mode is still ADMIN: a bookmark, or a second tab.
    it.each(AREA)("sees %s?%s as a trainer, also when opened directly", async (path, search, request, closed) => {
        await open(path, search)
        expect(countOf(request)).toBeGreaterThan(0)
        expect(text()).not.toContain(closed)
        expect(currentMode()).toEqual(["트레이너"])
    })

    it("invites a member of their own", async () => {
        const code = "A".repeat(43)
        server[INVITE] = () => ({ invitationId: "inv-1", kind: "MEMBER", code, url: `https://app.example.invalid/invite#code=${code}`, expiresAt: "2027-01-05T03:00:00Z" })
        await open("/trainer/members")
        await press("회원 초대 링크 만들기")
        expect(bodiesOf(INVITE)).toEqual([{ kind: "MEMBER" }])
        expect(text()).toContain(`#code=${code}`)
    })

    it("finds the rest of the trainer's screens on the profile, and the administrator's in the other modes", async () => {
        await open("/trainer")
        await go("/my")
        expect(currentMode()).toEqual(["트레이너"])
        expect(names("계정 메뉴")).toEqual(["트레이너 연결", "회원 관리", "기록 공유", "코칭", "PT 캘린더", "코치 AI 비서", "동의 관리", "AI 이용 상태"])
        expect(text()).toContain("회원이 공유한 장비")

        for (const mode of ["관리자", "개인"]) {
            await choose(mode)
            await go("/my")
            expect(currentMode()).toEqual([mode])
            expect(names("계정 메뉴")).toEqual(["회원·계정 관리", "AI 품질 보고서", "AI 이용 상태", "AI 예산"])
            expect(text()).not.toContain("회원이 공유한 장비")
        }
    })

    it.each([
        ["TRAINER", "회원 관리", "회원·계정 관리"],
        ["ADMIN", "회원·계정 관리", "회원 관리"],
    ])("starts on a shared screen with the mode the server remembers (%s)", async (mode, shown, hidden) => {
        server[MODE] = () => modeAnswer(mode)
        await open("/my")
        expect(names("계정 메뉴")).toContain(shown)
        expect(names("계정 메뉴")).not.toContain(hidden)
    })

    it("stays the administrator for everything that belongs to one", async () => {
        await open("/")
        await choose("트레이너")
        await expect(trainerApi.getMe(ME)).resolves.toEqual(OWNER)
        const adminApi = createTrainerAdminApi({ http: AxiosController, enabled: true, isDemo: () => false })
        await expect(adminApi.getAccess()).resolves.toMatchObject({ role: "ADMIN", owner: true })

        server["get /api/admin/ai-budget"] = () => ({})
        await expect(loadAdminBudget(ME, new AbortController().signal)).rejects.toBeInstanceOf(ContractError)
        expect(countOf("get /api/admin/ai-budget")).toBe(1)
    })
})

describe("who is no trainer", () => {
    it.each(AREA)("the owner on %s?%s, while the server keeps the trainer mode closed", async (path, search, _, closed) => {
        server[MODE] = () => modeAnswer("ADMIN", { trainer: false })
        await open(path, search)
        expect(text()).toContain(closed)
        expect(modes()).toEqual(["개인", "관리자"])
        expect(memberRequests()).toEqual([])
    })

    it.each(AREA)("a delegated administrator on %s?%s, whatever the modes say", async (path, search, _, closed) => {
        server[ROLE] = () => DELEGATE
        server[MODE] = () => modeAnswer("TRAINER", {}, { owner: false })
        await open(path, search)
        expect(text()).toContain(closed)
        expect(memberRequests()).toEqual([])
        // Only the menus asked for the modes.
        expect(countOf(MODE)).toBe(1)
    })

    it("a delegated administrator on a shared screen", async () => {
        server[ROLE] = () => DELEGATE
        server[MODE] = () => modeAnswer("TRAINER", {}, { owner: false })
        await open("/my")
        expect(names("계정 메뉴")).toEqual(["회원·계정 관리", "AI 품질 보고서", "AI 이용 상태"])
        expect(text()).not.toContain("회원이 공유한 장비")
    })

    it.each([
        ["a member", { role: "MEMBER", owner: true }],
        ["a trainer", { role: "TRAINER", owner: true }],
        ["a delegated administrator", { role: "ADMIN", owner: false }],
        ["an administrator without the mark", { role: "ADMIN" }],
        ["the mark in another form", { role: "ADMIN", owner: "true" as unknown as boolean }],
    ] as const)("is left as it is, without another request: %s", async (_, me) => {
        const get = vi.fn()
        await expect(actAsTrainer(me, get)).resolves.toBe(me)
        expect(get).not.toHaveBeenCalled()
    })

    it("a test role, which has no way to the owner's modes", async () => {
        persona.on = true
        const get = vi.fn()
        const me = { role: "ADMIN", owner: true } as const
        await expect(actAsTrainer(me, get)).resolves.toBe(me)
        expect(get).not.toHaveBeenCalled()
    })
})

describe("without an answer about the modes", () => {
    it.each([401, 403, 404])("shows the administrator's view after a %i, and signs nobody out", async (code) => {
        server[MODE] = refused(code)
        await open("/trainer/members")
        expect(text()).toContain("관리자 계정이에요")
        expect(memberRequests()).toEqual([])
        expect(logout).not.toHaveBeenCalled()
    })

    it.each<[string, () => unknown]>([
        ["a lost connection", () => timeout()],
        ["a 503", () => status(503)],
        ["an answer of another shape", () => ({ mode: "TRAINER" })],
    ])("says so after %s, shows no member, and goes on when asked again", async (_, answer) => {
        server[MODE] = () => {
            const given = answer()
            if (given instanceof Error) throw given
            return given
        }
        await open("/trainer/members")
        expect(text()).toContain("이용 권한을 확인하지 못했어요")
        expect(text()).not.toContain("관리자 계정이에요")
        expect(memberRequests()).toEqual([])

        server[MODE] = () => modeAnswer("ADMIN")
        await press("다시 확인")
        expect(text()).toContain("하늘")
    })
})

describe("whose screen it is", () => {
    // In another tab: this one still shows the owner, but its next request would already be sent as the other account.
    it.each(AREA)("asks for no member on %s?%s when another account signs in between the two answers", async (path, search) => {
        // The menus have their answer. The next one belongs to the screen.
        await open("/")
        server[MODE] = () => {
            store(OTHER)
            return modeAnswer("TRAINER")
        }
        await go(path, search)
        expect(countOf(MODE)).toBe(2)
        expect(memberRequests()).toEqual([])
        expect(text()).not.toContain("하늘")
    })

    it("leaves nothing of the trainer mode to the next login", async () => {
        await open("/trainer/members")
        expect(text()).toContain("하늘")

        await signIn(null, 2)
        expect(text()).toContain("로그인이 필요해요")
        expect(text()).not.toContain("하늘")
        expect(modes()).toEqual([])

        Object.assign(server, {
            [ROLE]: () => DELEGATE,
            [MODE]: () => modeAnswer("ADMIN", { trainer: false }, { owner: false }),
        })
        sent.length = 0
        await signIn(OTHER, 3)
        expect(text()).toContain("관리자 계정이에요")
        expect(modes()).toEqual(["개인", "관리자"])
        expect(memberRequests()).toEqual([])
    })

    it("goes on with a renewed token, without asking who it is again", async () => {
        await open("/trainer/members")
        const before = countOf(ROLE)
        await signIn(tokenOf(ME, { iat: 1_798_000_000 }), 1)
        expect(text()).toContain("하늘")
        expect([countOf(ROLE), currentMode()]).toEqual([before, ["트레이너"]])
    })

    it("closes with the next check once the server has closed the trainer mode", async () => {
        await open("/trainer/members")
        server[MODE] = () => modeAnswer("ADMIN", { trainer: false })
        server[MEMBERS] = refused(403)
        await press("회원 목록과 정원 새로고침")
        expect(text()).toContain("이용 권한이 바뀌었어요")
        expect(text()).not.toContain("하늘")
        await press("다시 확인")
        expect(text()).toContain("관리자 계정이에요")
    })

    it("keeps the menus of the next login when the choice of the last one fails late", async () => {
        const saving = held()
        server[PUT_MODE] = saving.answer
        await open("/")
        await choose("트레이너")
        await signIn(OTHER, 2)
        expect(modes()).toEqual(["개인", "트레이너", "관리자"])

        saving.reject(status(500))
        await settle()
        expect(modes()).toEqual(["개인", "트레이너", "관리자"])
    })

    it("follows the last press when the modes are changed faster than they are saved", async () => {
        const [first, second] = [held(), held()]
        server[PUT_MODE] = inTurn(first.answer(), second.answer())
        await open("/")
        await choose("트레이너")
        await choose("관리자")
        second.resolve(modeAnswer("ADMIN"))
        await settle()
        first.resolve(modeAnswer("TRAINER"))
        await settle()
        await go("/my")
        expect(currentMode()).toEqual(["관리자"])
        expect(names("계정 메뉴")).toContain("회원·계정 관리")
    })
})
