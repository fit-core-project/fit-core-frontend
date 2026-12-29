import { readdirSync, readFileSync } from "node:fs"
import { act, createElement, type ReactElement, type ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import AccountsPanel from "@/app/admin/accounts/_components/AccountsPanel"
import RetiredApplicationsPage from "@/app/admin/accounts/applications/page"
import RetiredTrainerApplyPage from "@/app/trainer/apply/page"
import AxiosController from "@/lib/axios/AxiosController"

/*
 * How the owner gives and takes back the trainer and admin roles: search, detail, ticked confirmation, refresh. Nobody
 * else can, other admins included. The gate, panels, adapter and React DOM are the real ones. Only the HTTP client, the login store and the design parts are stand-ins. The small
 * DOM at the bottom follows trainer-coach-integration.test.ts. All data is synthetic.
 */
const auth = vi.hoisted(() => {
    process.env.NEXT_PUBLIC_TRAINER_ENABLED = "true"
    return { token: null as string | null, isLoading: false }
})
const demo = vi.hoisted(() => ({ on: false }))

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => demo.on }))
vi.mock("@/lib/axios/authRedirect", () => ({ buildLoginUrl: (path: string) => `/login?next=${encodeURIComponent(path)}` }))
vi.mock("next/navigation", () => ({
    usePathname: () => "/admin/accounts",
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("lucide-react", () => ({ ArrowLeft: () => null }))
// React DOM needs a real <select>, so this one is a button that picks the first option.
vi.mock("@/app/admin/accounts/_components/parts", async (original) => {
    const react = await import("react")
    type Props = { label: string; options: { value: string }[]; onChange: (value: string) => void }
    return {
        ...(await original<typeof import("@/app/admin/accounts/_components/parts")>()),
        SelectField: ({ label, options, onChange }: Props) =>
            react.createElement("button", { type: "button", "aria-label": label, onClick: () => onChange(options[0].value) }),
    }
})
vi.mock("@/components/ui", async () => {
    const react = await import("react")
    const h = react.createElement as unknown as (tag: string, props: object | null, ...children: unknown[]) => ReactElement
    type Props = { children?: ReactNode } & Record<string, unknown>
    const STYLE = ["variant", "size", "block", "icon", "loading", "tone"]
    const plain = (props: Props) => Object.fromEntries(Object.entries(props).filter(([key]) => !STYLE.includes(key)))
    const box = (tag: string) =>
        function Box(props: Props) {
            return h(tag, plain(props))
        }
    return {
        cx: (...names: unknown[]) => names.filter(Boolean).join(" "),
        Surface: box("div"),
        Skeleton: box("div"),
        Tag: box("span"),
        ButtonLink: box("a"),
        Button: (props: Props) => h("button", { type: "button", ...plain(props), disabled: Boolean(props.disabled || props.loading) }),
        ToggleChip: ({ pressed, ...props }: Props) => h("button", { type: "button", "aria-pressed": pressed, ...props }),
        Notice: ({ title, children }: Props) => h("div", null, title as string, children),
        EmptyState: ({ title, body, action }: Props) => h("div", null, title as string, body as string, action as ReactNode),
        Section: ({ title, action, children }: Props) => h("section", null, h("h2", null, title as string), action as ReactNode, children),
        TextField: ({ label, value, onChange }: Props) => h("input", { "aria-label": label, value, onChange }),
        Sheet: ({ open, title, description, footer, children }: Props) =>
            open ? h("div", { role: "dialog" }, title as string, description as string, children, footer as ReactNode) : null,
    }
})

const h = createElement
const http = AxiosController as unknown as Record<"get" | "post" | "put", ReturnType<typeof vi.fn>>

const OWNER = "owner@example.invalid"
const OTHER = "other@example.invalid"
const ID = "3f0c1f6e-8f7e-4a52-9d6f-1f2f9a0b1c2d"
const ACCOUNT_URL = `/api/admin/accounts/${ID}`
const ROLE_URL = `${ACCOUNT_URL}/role`
const OPEN = "운동하는곰 be***@example.invalid 상세 보기"
/** Buttons that open a role confirmation. */
const ROLE_BUTTONS = /트레이너로 변경|관리자로 변경|회원으로 변경/

type Role = "MEMBER" | "TRAINER" | "ADMIN"
/** For each new role: the button on the account, the button that sends it, its name and the message afterwards. */
const CHANGE: Record<Role, { open: string; confirm: string; label: string; done: string }> = {
    TRAINER: { open: "트레이너로 변경", confirm: "트레이너로 변경", label: "트레이너", done: "트레이너로 바꿨어요" },
    ADMIN: { open: "관리자로 변경", confirm: "관리자로 변경", label: "관리자", done: "관리자로 바꿨어요" },
    MEMBER: { open: "일반 회원으로 변경", confirm: "회원으로 변경", label: "회원", done: "일반 회원으로 되돌렸어요" },
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (sub: string, claims: object = {}) =>
    `${encode({ alg: "none" })}.${encode({ sub, auth: "ROLE_ADMIN", ...claims })}.sig`
const httpError = (status: number, code?: string) => Object.assign(new Error("http"), { response: { status, data: code ? { code } : "" } })
const lostReply = () => Object.assign(new Error("timeout"), { code: "ECONNABORTED" })

let storage: Map<string, string>
let server: {
    me: Record<string, unknown>
    account: Record<string, unknown>
    detail: () => unknown
    changeRole: (role: Role) => unknown
}

/** The login that requests run as. Another tab can change it without this tab noticing. */
const storeToken = (token: string) => void storage.set("auth-storage", JSON.stringify({ state: { token } }))
function signIn(token: string) {
    storeToken(token)
    auth.token = token
}
function setRole(role: Role) {
    server.account = { ...server.account, role, trainerStatus: role === "TRAINER" ? "APPROVED" : null }
}
const roleRequests = () => http.post.mock.calls.filter(([url]) => url === ROLE_URL)
const detailRequests = () => http.get.mock.calls.filter(([url]) => url === ACCOUNT_URL).length

beforeEach(() => {
    vi.resetAllMocks()
    storage = new Map()
    signIn(tokenFor(OWNER))
    demo.on = false
    const account = {
        accountId: ID,
        nickname: "운동하는곰",
        maskedEmail: "be***@example.invalid",
        status: "ACTIVE",
        role: "MEMBER",
        trainerStatus: null,
        owner: false,
        createdAt: "2026-12-29T00:00:00Z",
    }
    server = {
        me: { role: "ADMIN", owner: true },
        account,
        detail: () => ({ ...server.account, links: [] }),
        changeRole: (role) => {
            setRole(role)
            return ""
        },
    }
    http.get.mockImplementation(async (url: string) => {
        if (url === "/api/trainer/me") return server.me
        if (url === ACCOUNT_URL) return server.detail()
        if (url === `/api/admin/trainers/${ID}/capacity`) return { maxMembers: null, activeCount: 0, remaining: 0 }
        throw new Error(`unexpected GET ${url}`)
    })
    http.post.mockImplementation(async (url: string, body: { role: Role }) => {
        if (url === "/api/admin/accounts/search") return { content: [server.account], number: 0, totalPages: 1, totalElements: 1 }
        if (url === ROLE_URL) return server.changeRole(body.role)
        throw new Error(`unexpected POST ${url}`)
    })
})
afterEach(() => unmount())

const openAdmin = () => mount(h(AccessGate, { requireAdmin: true, children: h(AccountsPanel) }))
async function openDetail() {
    await openAdmin()
    await press(OPEN)
}
async function confirmChange(to: Role) {
    await press(CHANGE[to].open)
    await tick()
    await pressIn(CHANGE[to].confirm)
}

describe("finding an account", () => {
    const SEARCH_URL = "/api/admin/accounts/search"
    const lastSearch = () => http.post.mock.calls.filter(([url]) => url === SEARCH_URL).at(-1)?.[1]
    const searches = () => http.post.mock.calls.filter(([url]) => url === SEARCH_URL).length
    const group = (name: string) => walk(page.body).find((el) => el.getAttribute("role") === "group" && nameOf(el) === name)!
    const chosen = (name: string) => buttonsIn(group(name)).filter((el) => el.getAttribute("aria-pressed") === "true").map(nameOf)

    beforeEach(() => {
        http.post.mockImplementation(async (url: string, body: { page: number }) => {
            if (url === SEARCH_URL) return { content: [server.account], number: body.page, totalPages: 3, totalElements: 41 }
            throw new Error(`unexpected POST ${url}`)
        })
    })

    it("lists every account at once, without a search", async () => {
        await openAdmin()
        expect(searches()).toBe(1)
        expect(lastSearch()).toStrictEqual({ page: 0, size: 20 })
        expect(text()).toContain("총 41건")
        expect(text()).toContain("전체 계정")
        expect(names()).toContain(OPEN)
        expect([chosen("역할 필터"), chosen("상태 필터")]).toEqual([["전체"], ["전체"]])
    })

    it("applies a role and a status on press, from the first page, next to the text searched for", async () => {
        await openAdmin()
        await type("검색어", "운동")
        await press("검색")
        await press("다음")
        expect(lastSearch()).toMatchObject({ page: 1 })

        // Not searched for yet, so the filter must not send it.
        await type("검색어", "운동하")
        await press("트레이너", group("역할 필터"))
        expect(lastSearch()).toStrictEqual({ queryType: "NICKNAME_PREFIX", query: "운동", role: "TRAINER", page: 0, size: 20 })
        await press("정지", group("상태 필터"))
        expect(lastSearch()).toStrictEqual({ queryType: "NICKNAME_PREFIX", query: "운동", role: "TRAINER", status: "BANNED", page: 0, size: 20 })
        expect([chosen("역할 필터"), chosen("상태 필터")]).toEqual([["트레이너"], ["정지"]])
        expect(text()).toContain('조건: 닉네임 "운동", 트레이너, 정지')

        // A search keeps the filters.
        await press("검색")
        expect(lastSearch()).toStrictEqual({ queryType: "NICKNAME_PREFIX", query: "운동하", role: "TRAINER", status: "BANNED", page: 0, size: 20 })
        await press("전체", group("역할 필터"))
        expect(lastSearch()).toStrictEqual({ queryType: "NICKNAME_PREFIX", query: "운동하", status: "BANNED", page: 0, size: 20 })

        await press("초기화")
        expect(lastSearch()).toStrictEqual({ page: 0, size: 20 })
        expect(text()).toContain("전체 계정")
    })

    it("offers only the statuses the server filters by, and asks nothing for the current choice", async () => {
        await openAdmin()
        expect(buttonsIn(group("상태 필터")).map(nameOf)).toEqual(["전체", "이용 중", "정지"])
        await press("전체", group("상태 필터"))
        expect(searches()).toBe(1)
    })

    it("changes nothing while looking around", async () => {
        await openAdmin()
        await press("관리자", group("역할 필터"))
        await press(OPEN)
        await press("계정 정지")
        await pressIn("닫기")
        await press("계정 목록")
        expect(http.post.mock.calls.every(([url]) => url === SEARCH_URL)).toBe(true)
        expect(http.put).not.toHaveBeenCalled()
        expect(chosen("역할 필터")).toEqual(["관리자"])
    })
})

describe("restoring an account", () => {
    const RESTORE_URL = `${ACCOUNT_URL}/restore`
    const KEEP = "트레이너 자격도 함께 복구"
    const restores = () => http.post.mock.calls.filter(([url]) => url === RESTORE_URL)

    /** As the contract says: only `restoreTrainer: true` keeps a trainer, and everyone else comes back as a member. */
    function ban(role: Role) {
        setRole(role)
        server.account = { ...server.account, status: "BANNED", trainerStatus: null }
        const others = http.post.getMockImplementation()!
        http.post.mockImplementation(async (url: string, body: { role: Role; restoreTrainer: boolean }) => {
            if (url !== RESTORE_URL) return others(url, body)
            setRole(role === "TRAINER" && body.restoreTrainer ? "TRAINER" : "MEMBER")
            server.account = { ...server.account, status: "ACTIVE" }
            return { ...server.account, changed: true }
        })
    }
    async function restore(choose?: () => Promise<void>) {
        await openDetail()
        await press("계정 복구")
        await press("사유")
        await choose?.()
        await pressIn("복구")
    }

    it.each([false, true])("lets the owner choose what a trainer comes back as (%s)", async (keep) => {
        ban("TRAINER")
        await restore(async () => {
            expect(dialog()).toContain(KEEP)
            expect(dialog()).toContain("선택하지 않으면 일반 회원으로 복구돼요")
            expect(checkbox().checked).toBe(false)
            if (keep) await tick()
        })
        expect(restores()).toEqual([[RESTORE_URL, { reasonCode: "OWNER_REQUEST", restoreTrainer: keep }]])
        expect(text()).toContain("계정을 복구했어요")
        expect(text().includes("회원 정원")).toBe(keep)
    })

    it("always keeps the trainer role for an admin who is not the owner, who may not take it away", async () => {
        server.me = { role: "ADMIN", owner: false }
        ban("TRAINER")
        await restore(async () => {
            expect(dialog()).not.toContain(KEEP)
            expect(dialog()).toContain("트레이너 역할을 유지한 채 복구돼요")
        })
        expect(restores()).toEqual([[RESTORE_URL, { reasonCode: "OWNER_REQUEST", restoreTrainer: true }]])
    })

    it("tells the owner first that an admin comes back as a member", async () => {
        ban("ADMIN")
        await restore(async () => {
            expect(dialog()).toContain("관리자 역할은 돌아오지 않고 일반 회원으로 복구돼요")
            expect(dialog()).not.toContain(KEEP)
        })
        expect(restores()).toEqual([[RESTORE_URL, { reasonCode: "OWNER_REQUEST", restoreTrainer: false }]])
    })
})

describe("changing a role", () => {
    it("goes from search to detail to confirmation, then shows what the server has now", async () => {
        await openAdmin()
        await type("검색어", "운동")
        await press("검색")
        expect(http.post).toHaveBeenLastCalledWith(
            "/api/admin/accounts/search",
            { queryType: "NICKNAME_PREFIX", query: "운동", page: 0, size: 20 },
            expect.anything(),
        )
        await press(OPEN)
        await confirmChange("TRAINER")
        expect(roleRequests()).toEqual([[ROLE_URL, { role: "TRAINER" }]])
        // The capacity stays a separate decision: shown as unsaved, not sent along.
        expect(text()).toContain("회원 정원")
        expect(http.put).not.toHaveBeenCalled()
    })

    it.each<[Role, Role, Role[]]>([
        ["MEMBER", "TRAINER", ["ADMIN", "MEMBER"]],
        ["MEMBER", "ADMIN", ["TRAINER", "MEMBER"]],
        ["TRAINER", "ADMIN", ["TRAINER", "MEMBER"]],
        ["TRAINER", "MEMBER", ["TRAINER", "ADMIN"]],
        ["ADMIN", "TRAINER", ["ADMIN", "MEMBER"]],
        ["ADMIN", "MEMBER", ["TRAINER", "ADMIN"]],
    ])("lets the owner change %s to %s", async (from, to, offeredAfter) => {
        setRole(from)
        await openDetail()
        expect(roleButtons()).toHaveLength(2)
        expect(roleButtons()).not.toContain(CHANGE[from].open)

        await press(CHANGE[to].open)
        expect(dialog()).toContain("대상: 운동하는곰 (be***@example.invalid)")
        expect(dialog()).toContain(`역할 변경: ${CHANGE[from].label} → ${CHANGE[to].label}`)
        await tick()
        expect(roleRequests()).toEqual([])

        await pressIn(CHANGE[to].confirm)
        expect(roleRequests()).toEqual([[ROLE_URL, { role: to }]])
        expect(dialog()).toBeNull()
        expect(detailRequests()).toBe(2)
        expect(text()).toContain(CHANGE[to].done)
        expect(roleButtons()).toEqual(offeredAfter.map((role) => CHANGE[role].open))
        expect(text().includes("회원 정원")).toBe(to === "TRAINER")
    })

    it("says what an admin can do before giving the role, and what is lost when it is taken back", async () => {
        await openDetail()
        await press(CHANGE.ADMIN.open)
        expect(dialog()).toContain("관리자는 다른 사람의 계정을 정지할 수 있어요")
        expect(dialog()).toContain("역할은 계속 소유자만 바꿀 수 있어요")
        expect(checkboxLabel()).toBe("대상 계정과 관리자 권한의 범위를 확인했어요")
        await tick()
        await pressIn(CHANGE.ADMIN.confirm)

        await press(CHANGE.MEMBER.open)
        expect(dialog()).toContain("관리자 기능을 바로 쓸 수 없어요")
        expect(dialog()).not.toContain("트레이너 기능을 바로 쓸 수 없어요")
        expect(checkboxLabel()).toBe("대상 계정과 바뀔 역할을 확인했어요")
    })

    it("believes the server, not the 204, about the role", async () => {
        server.changeRole = () => ""
        await openDetail()
        await confirmChange("TRAINER")
        expect(roleButtons()).toEqual([CHANGE.TRAINER.open, CHANGE.ADMIN.open])
    })
})

describe("the confirmation", () => {
    const MISSING = "확인한 뒤 선택해야 역할을 바꿀 수 있어요"

    it.each<[Role, Role]>([
        ["MEMBER", "TRAINER"],
        ["MEMBER", "ADMIN"],
        ["ADMIN", "MEMBER"],
    ])("sends nothing for %s to %s until it is ticked", async (from, to) => {
        setRole(from)
        await openDetail()
        await press(CHANGE[to].open)
        expect(checkbox().checked).toBe(false)
        expect(dialog()).not.toContain(MISSING)

        await pressIn(CHANGE[to].confirm)
        expect(dialog()).toContain(MISSING)
        expect(checkbox().getAttribute("aria-invalid")).toBe("true")
        expect(roleRequests()).toEqual([])

        await tick()
        expect(checkbox().checked).toBe(true)
        expect(dialog()).not.toContain(MISSING)
        await pressIn(CHANGE[to].confirm)
        expect(roleRequests()).toEqual([[ROLE_URL, { role: to }]])
    })

    it("counts as missing again once the tick is taken back", async () => {
        await openDetail()
        await press(CHANGE.ADMIN.open)
        await tick()
        await tick()
        await pressIn(CHANGE.ADMIN.confirm)
        expect(dialog()).toContain(MISSING)
        expect(roleRequests()).toEqual([])
    })

    it("sends nothing when closed, and does not keep its tick for the next decision", async () => {
        await openDetail()
        await press(CHANGE.TRAINER.open)
        await tick()
        await pressIn("닫기")
        expect(dialog()).toBeNull()

        await press(CHANGE.ADMIN.open)
        expect(checkbox().checked).toBe(false)
        await pressIn(CHANGE.ADMIN.confirm)
        expect(roleRequests()).toEqual([])
    })

    it("cannot be sent twice or closed while the answer is pending", async () => {
        let answer: (value: unknown) => void = () => {}
        server.changeRole = () => new Promise((resolve) => (answer = resolve))
        await openDetail()
        await confirmChange("ADMIN")
        expect(buttonsIn(sheet()!).map((el) => [nameOf(el), el.disabled])).toEqual([
            ["처리 중", true],
            ["닫기", true],
        ])
        expect(checkbox().disabled).toBe(true)

        answer("")
        await settle()
        expect(dialog()).toBeNull()
        expect(roleRequests()).toHaveLength(1)
    })
})

describe("an unclear or refused answer", () => {
    const fail = (cause: unknown) => () => {
        throw cause
    }

    it.each<[string, () => unknown]>([
        ["a lost reply", fail(lostReply())],
        ["a server error", fail(httpError(500))],
        ["a page instead of a 204", () => "<html></html>"],
    ])("is sent once and never again after %s", async (_name, changeRole) => {
        server.changeRole = changeRole
        await openDetail()
        await confirmChange("ADMIN")
        expect(text()).toContain("처리됐는지 확인하지 못했어요")
        expect(dialog()).toBeNull()
        expect(roleRequests()).toHaveLength(1)
        expect(detailRequests()).toBe(2)
    })

    it("offers no role button while the current role cannot be loaded", async () => {
        server.changeRole = () => {
            server.detail = fail(httpError(500))
            throw lostReply()
        }
        await openDetail()
        await confirmChange("TRAINER")
        expect(roleButtons()).toEqual([])
        expect(names()).toContain("다시 시도")
        expect(roleRequests()).toHaveLength(1)
    })

    it.each([400, 409])("reports %i as a changed account and loads it again", async (status) => {
        server.changeRole = fail(httpError(status))
        await openDetail()
        await confirmChange("TRAINER")
        expect(text()).toContain("역할을 바꾸지 못했어요")
        expect(detailRequests()).toBe(2)
        expect(roleRequests()).toHaveLength(1)
    })

    it("stays open after 429, and only another press sends it again", async () => {
        const { changeRole } = server
        server.changeRole = fail(httpError(429))
        await openDetail()
        await confirmChange("ADMIN")
        expect(dialog()).toContain("요청이 너무 많아요")
        expect(roleRequests()).toHaveLength(1)

        server.changeRole = changeRole
        await pressIn(CHANGE.ADMIN.confirm)
        expect(roleRequests()).toHaveLength(2)
        expect(text()).toContain(CHANGE.ADMIN.done)
    })
})

describe("who may change a role", () => {
    it.each<Role>(["MEMBER", "TRAINER"])("lets an admin who is not the owner suspend a %s, but not change the role", async (role) => {
        server.me = { role: "ADMIN", owner: false }
        setRole(role)
        await openDetail()
        expect(roleButtons()).toEqual([])
        expect(names()).toContain("계정 정지")
        expect(text()).toContain("역할은 소유자만 바꿀 수 있어요")
    })

    it("gives an admin who is not the owner nothing on another admin", async () => {
        server.me = { role: "ADMIN", owner: false }
        setRole("ADMIN")
        await openDetail()
        expect(names().join()).not.toMatch(/변경|정지|복구/)
        expect(text()).toContain("관리자 계정의 역할과 상태는 소유자만 바꿀 수 있어요")
    })

    it.each([undefined, null, "true", 1])("does not take owner %j from the server for the owner", async (owner) => {
        server.me = { role: "ADMIN", owner }
        await openDetail()
        expect(roleButtons()).toEqual([])
    })

    it.each<[string, Record<string, unknown>, string]>([
        ["the owner's account", { role: "ADMIN", owner: true }, "소유자 계정의 역할과 상태는 바꿀 수 없어요"],
        ["an owner shown as a member", { owner: true }, "소유자 계정의 역할과 상태는 바꿀 수 없어요"],
        ["an account whose ownership is missing", { owner: undefined }, "소유자 계정인지 확인하지 못해"],
        ["an account whose ownership is unreadable", { owner: "false" }, "소유자 계정인지 확인하지 못해"],
        ["a dormant account", { status: "SLEEP" }, "지금 상태에서는 할 수 있는 작업이 없어요"],
        ["an account with an unknown role", { role: "OWNER" }, "지금 상태에서는 할 수 있는 작업이 없어요"],
    ])("offers even the owner nothing on %s", async (_name, account, note) => {
        server.account = { ...server.account, ...account }
        await openDetail()
        expect(names().join()).not.toMatch(/변경|정지|복구/)
        expect(text()).toContain(note)
    })

    it("offers the owner nothing on their own login, even when the server does not mark it", async () => {
        signIn(tokenFor(OWNER, { uid: ID.toUpperCase() }))
        setRole("ADMIN")
        await openDetail()
        expect(names().join()).not.toMatch(/변경|정지|복구/)
        expect(text()).toContain("본인 계정의 역할과 상태는 바꿀 수 없어요")
    })

    it("goes by the detail when the list did not know that the account is the owner's", async () => {
        server.detail = () => ({ ...server.account, owner: true, links: [] })
        await openDetail()
        expect(roleButtons()).toEqual([])
        expect(text()).toContain("소유자 계정의 역할과 상태는 바꿀 수 없어요")
    })

    it("offers only the restore while an admin is suspended", async () => {
        setRole("ADMIN")
        server.account = { ...server.account, status: "BANNED" }
        await openDetail()
        expect(roleButtons()).toEqual([])
        expect(names()).toContain("계정 복구")
    })

    it("drops an open confirmation when the login is no longer the owner on coming back", async () => {
        await openDetail()
        await press(CHANGE.ADMIN.open)
        await tick()
        server.me = { role: "ADMIN", owner: false }
        await comeBack()
        expect(dialog()).toBeNull()
        await press(OPEN)
        expect(roleButtons()).toEqual([])
        expect(roleRequests()).toEqual([])
    })

    it.each(["MEMBER", "TRAINER"])("shows a %s nothing, whatever the token or an owner mark claims", async (role) => {
        server.me = { role, owner: true }
        await openAdmin()
        expect(text()).toContain("이 계정으로는 볼 수 없어요")
        expect(http.get.mock.calls.map(([url]) => url)).toEqual(["/api/trainer/me"])
        expect(http.post).not.toHaveBeenCalled()
    })

    it("asks nothing for a session left over from the removed demo", async () => {
        demo.on = true
        await openAdmin()
        expect(http.get).not.toHaveBeenCalled()
        expect(http.post).not.toHaveBeenCalled()
    })

    it.each([OTHER, null])("closes without sending when requests would run as %s", async (account) => {
        await openDetail()
        await press(CHANGE.ADMIN.open)
        await tick()
        if (account) storeToken(tokenFor(account))
        else storage.clear()
        await pressIn(CHANGE.ADMIN.confirm)
        expect(roleRequests()).toEqual([])
        expect(text()).not.toContain("운동하는곰")
    })

    it.each([401, 403])("closes the screens on %i", async (status) => {
        server.changeRole = () => {
            throw httpError(status)
        }
        await openDetail()
        await confirmChange("ADMIN")
        expect(text()).not.toContain("운동하는곰")
        expect(roleRequests()).toHaveLength(1)
    })
})

describe("trainer applications are gone", () => {
    it("answers both old pages with a 404", () => {
        expect(() => RetiredTrainerApplyPage()).toThrow("NOT_FOUND")
        expect(() => RetiredApplicationsPage()).toThrow("NOT_FOUND")
    })

    it("leaves no link, request or wording of them, and no second way to change a role", () => {
        const retired = /trainer-applications|\/trainer\/apply|accounts\/applications|트레이너 신청|\/admin\/trainers\/[^"`]*\/revoke/
        const sources = ["app", "components", "lib"].flatMap((folder) =>
            readdirSync(folder, { recursive: true, encoding: "utf8" })
                .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
                .map((file) => `${folder}/${file}`),
        )
        expect(sources.length).toBeGreaterThan(100)
        expect(sources.filter((file) => retired.test(readFileSync(file, "utf8")))).toEqual([])
    })
})

/* ---------- a DOM just large enough for React ---------- */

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
    type = "text"
    value = ""
    checked = false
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
    createTextNode(value: string) {
        const node = new FakeNode(3, "#text", this)
        node.nodeValue = value
        return node
    }
}

const page = new FakeDocument()
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location: { protocol: "http:", hash: "" },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null },
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    HTMLIFrameElement: class {},
})
page.defaultView = fakeWindow

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null

beforeAll(async () => {
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    // React DOM looks for a document while it loads, so it must come after the globals.
    const client = await import("react-dom/client")
    createRoot = client.createRoot as unknown as typeof createRoot
})
afterAll(() => vi.unstubAllGlobals())

/** One act per round: the gate, the list and the detail each start loading only after the one before has rendered. */
async function settle() {
    for (let round = 0; round < 4; round++) {
        await act(async () => {
            // Every load starts on a zero timer that was set before this one, so it has fired. Then its promises run.
            await new Promise((resolve) => setTimeout(resolve, 0))
            for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve))
        })
    }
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
const sheet = () => walk(page.body).find((el) => el.getAttribute("role") === "dialog") ?? null
const dialog = () => sheet()?.textContent ?? null
const nameOf = (el: FakeElement) => el.getAttribute("aria-label") ?? el.textContent
const buttonsIn = (scope: FakeNode) => walk(scope).filter((el) => el.tagName === "BUTTON")
const names = () => buttonsIn(page.body).map(nameOf)
const roleButtons = () => names().filter((name) => ROLE_BUTTONS.test(name))

/** The one checkbox of the open confirmation. */
function checkbox(): FakeElement {
    const open = sheet()
    const found = open ? walk(open).filter((el) => el.tagName === "INPUT" && el.type === "checkbox") : []
    if (found.length !== 1) throw new Error(`expected one checkbox, found ${found.length}`)
    return found[0]
}
const checkboxLabel = () => checkbox().parentNode!.textContent

function dispatch(target: FakeNode, type: string) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    const event: FakeEvent = { type, target, bubbles: true, button: 0, timeStamp: 0, defaultPrevented: false, preventDefault: () => {}, stopPropagation: () => {} }
    const visit = (nodes: FakeNode[], capture: boolean) => {
        for (const node of nodes) for (const item of [...node.listeners]) if (item.type === type && item.capture === capture) item.run(event)
    }
    visit([...path].reverse(), true)
    visit(path, false)
}

async function press(name: string, scope: FakeNode = page.body) {
    const found = buttonsIn(scope).filter((el) => nameOf(el) === name)
    if (found.length !== 1 || found[0].disabled) throw new Error(`cannot press "${name}" among: ${names().join(" | ")}`)
    const [el] = found
    await act(async () => {
        dispatch(el, "click")
        if (el.getAttribute("type") !== "submit") return
        let form: FakeNode | null = el
        while (form && form.nodeName !== "FORM") form = form.parentNode
        if (form) dispatch(form, "submit")
    })
    await settle()
}

/** Presses a button of the open confirmation, which can share its name with the one that opened it. */
async function pressIn(name: string) {
    const open = sheet()
    if (!open) throw new Error("no confirmation is open")
    await press(name, open)
}

/** Like a browser: the box flips first, then the click is reported, and React puts back whatever its state says. */
async function tick() {
    const box = checkbox()
    if (box.disabled) throw new Error("the checkbox is disabled")
    await act(async () => {
        box.checked = !box.checked
        dispatch(box, "click")
    })
}

/** The user returns to this tab. */
async function comeBack() {
    await act(async () => dispatch(page, "visibilitychange"))
    await settle()
}

async function type(label: string, value: string) {
    const input = walk(page.body).find((el) => el.tagName === "INPUT" && nameOf(el) === label)
    if (!input) throw new Error(`no input "${label}"`)
    await act(async () => {
        input.value = value
        dispatch(input, "input")
    })
}
