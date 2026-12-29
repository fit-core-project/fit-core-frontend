import { act, createElement, type ReactElement } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

/*
 * Role changes as the owner and as a delegated admin, from the access check to the request. Gate, screens, adapter,
 * session check and React DOM are the real ones; only the HTTP client and the auth store are replaced. Synthetic data.
 */
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false }))
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }))

vi.mock("@/lib/axios/AxiosController", () => ({ default: http }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (state: typeof auth) => unknown) => select(auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/accounts" }))

const ME = "actor-1"
const TARGET = "account-1"
const ROLE_URL = `/api/admin/accounts/${TARGET}/role`
const CONFIRM_ADMIN = "대상 계정과 관리자 권한의 범위를 확인했어요"
const CONFIRM_ROLE = "대상 계정과 바뀔 역할을 확인했어요"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (sub: string) => `${encode({ alg: "none" })}.${encode({ sub })}.sig`

/* ---------- a DOM just large enough for React, as in owner-link.test.tsx ---------- */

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
    emit(type: string) {
        for (const item of [...this.listeners]) if (item.type === type) item.run({ type, target: this })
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
        this.childNodes.splice(this.childNodes.indexOf(child), 1)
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
    style = { setProperty: () => {} }
    checked = false
    attributes = new Map<string, string>()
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
    focus() {}
    showModal() {}
    close() {}
}

class FakeDocument extends FakeNode {
    oninput = null
    visibilityState = "visible"
    activeElement = null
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
    createElement(tag: string) {
        return new FakeElement(1, tag.toUpperCase(), this)
    }
    createElementNS(_namespace: string, tag: string) {
        return this.createElement(tag)
    }
    createTextNode(value: string) {
        const node = new FakeNode(3, "#text", this)
        node.nodeValue = value
        return node
    }
}

const page = new FakeDocument()
const storage = new Map<string, string>()
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location: { href: "https://app.example.invalid/admin/accounts" },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null },
    HTMLIFrameElement: class {},
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
})
page.defaultView = fakeWindow

/* ---------- a server the test controls ---------- */

let me: Record<string, unknown>
let account: Record<string, unknown>
let onRole: () => unknown

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null
let AccessGate: typeof import("@/app/admin/accounts/_components/AccessGate").default
let AccountDetail: typeof import("@/app/admin/accounts/_components/AccountDetail").default
let roleChange: typeof import("@/app/admin/accounts/_lib/roleChange")

const settle = () =>
    act(async () => {
        for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 1))
    })
const walk = (node: FakeNode): FakeElement[] => node.childNodes.flatMap((child) => (child instanceof FakeElement ? [child, ...walk(child)] : []))
const all = (tag: string) => walk(page.body).filter((el) => el.tagName === tag)
const text = () => page.body.textContent
const labels = () => all("BUTTON").map((el) => el.textContent)
const inSheet = (el: FakeElement) => all("DIALOG").some((dialog) => dialog.contains(el))

async function click(target: FakeElement) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    const event = { type: "click", target, bubbles: true, button: 0, timeStamp: 0, preventDefault: () => {}, stopPropagation: () => {} }
    await act(async () => {
        for (const capture of [true, false]) {
            for (const node of capture ? [...path].reverse() : path) {
                for (const item of [...node.listeners]) if (item.type === "click" && item.capture === capture) item.run(event)
            }
        }
    })
    await settle()
}
/** The page and the sheet can name a decision the same way, so say which one is meant. */
async function press(name: string, where: "page" | "sheet") {
    const el = all("BUTTON").find((item) => item.textContent === name && inSheet(item) === (where === "sheet"))
    if (!el) throw new Error(`no "${name}" on the ${where} among: ${labels().join(" | ")}`)
    if (el.disabled) throw new Error(`"${name}" is disabled`)
    await click(el)
}
async function tick(name: string) {
    const label = all("LABEL").find((el) => el.textContent === name)
    const box = label && walk(label).find((el) => el.tagName === "INPUT")
    if (!box) throw new Error(`no checkbox "${name}"`)
    box.checked = !box.checked
    await click(box)
}

async function open() {
    const summary = { ...account, trainerStatus: null, activeLinkCount: null, createdAt: null } as never
    const container = page.createElement("div")
    page.body.appendChild(container)
    root = createRoot(container as unknown as Element)
    // eslint-disable-next-line react/no-children-prop
    const screen = createElement(AccessGate, { requireAdmin: true, children: createElement(AccountDetail, { summary, onBack: () => {} }) })
    await act(async () => root!.render(screen))
    await settle()
    await settle()
}

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    createRoot = (await import("react-dom/client")).createRoot as unknown as typeof createRoot
    AccessGate = (await import("@/app/admin/accounts/_components/AccessGate")).default
    AccountDetail = (await import("@/app/admin/accounts/_components/AccountDetail")).default
    roleChange = await import("@/app/admin/accounts/_lib/roleChange")
})
afterAll(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

beforeEach(() => {
    vi.clearAllMocks()
    auth.token = tokenFor(ME)
    storage.set("auth-storage", JSON.stringify({ state: { token: auth.token } }))
    me = { role: "ADMIN", owner: true }
    account = { accountId: TARGET, nickname: "곰", maskedEmail: "be***@example.invalid", status: "ACTIVE", role: "MEMBER", owner: false }
    onRole = () => ""
    http.get.mockImplementation(async (url: string) => {
        if (url === "/api/trainer/me") return me
        if (url === `/api/admin/accounts/${TARGET}`) return { ...account, links: [] }
        if (url === `/api/admin/trainers/${TARGET}/capacity`) return { maxMembers: null, activeCount: 0, remaining: 0 }
        throw new Error(`unexpected GET ${url}`)
    })
    http.post.mockImplementation(async (url: string, body: { role?: string }) => {
        if (url !== ROLE_URL) throw new Error(`unexpected POST ${url}`)
        const reply = onRole()
        account = { ...account, role: body.role }
        return reply
    })
})
afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    page.body.textContent = ""
})

describe("the owner", () => {
    it.each([
        ["MEMBER", "트레이너로 변경", "트레이너로 변경", CONFIRM_ROLE, "TRAINER"],
        ["MEMBER", "관리자로 변경", "관리자로 변경", CONFIRM_ADMIN, "ADMIN"],
        ["TRAINER", "관리자로 변경", "관리자로 변경", CONFIRM_ADMIN, "ADMIN"],
        ["TRAINER", "일반 회원으로 변경", "회원으로 변경", CONFIRM_ROLE, "MEMBER"],
        ["ADMIN", "일반 회원으로 변경", "회원으로 변경", CONFIRM_ROLE, "MEMBER"],
        ["ADMIN", "트레이너로 변경", "트레이너로 변경", CONFIRM_ROLE, "TRAINER"],
    ])("changes %s with %s only after confirming the target", async (from, action, confirm, checkbox, role) => {
        account.role = from
        await open()
        await press(action, "page")
        expect(text()).toContain("대상: 곰 (be***@example.invalid)")
        expect(text().includes("관리자는 다른 사람의 계정을 정지할 수 있어요")).toBe(role === "ADMIN")

        await press(confirm, "sheet")
        expect(http.post).not.toHaveBeenCalled()
        expect(text()).toContain("확인한 뒤 선택해야 역할을 바꿀 수 있어요.")

        await tick(checkbox)
        await press(confirm, "sheet")
        expect(http.post.mock.calls).toStrictEqual([[ROLE_URL, { role }]])
        // The 204 says nothing, so the account on screen is the one loaded again.
        expect(http.get.mock.calls.filter(([url]) => url === `/api/admin/accounts/${TARGET}`)).toHaveLength(2)
    })

    it("sends nothing after taking the confirmation back or closing the sheet", async () => {
        await open()
        await press("관리자로 변경", "page")
        await tick(CONFIRM_ADMIN)
        await tick(CONFIRM_ADMIN)
        await press("관리자로 변경", "sheet")
        await tick(CONFIRM_ADMIN)
        await press("닫기", "sheet")
        // A new decision starts unconfirmed again.
        await press("트레이너로 변경", "page")
        await press("트레이너로 변경", "sheet")
        expect(http.post).not.toHaveBeenCalled()
    })

    it("sends once and claims nothing when the answer is lost", async () => {
        onRole = () => {
            throw { code: "ERR_NETWORK" }
        }
        await open()
        await press("관리자로 변경", "page")
        await tick(CONFIRM_ADMIN)
        await press("관리자로 변경", "sheet")
        expect(http.post).toHaveBeenCalledTimes(1)
        expect(text()).toContain("처리됐는지 확인하지 못했어요")
        expect(text()).not.toContain("관리자로 바꿨어요")
    })

    it("closes the screens when the server refuses, or when another tab signed in as someone else", async () => {
        onRole = () => {
            throw { response: { status: 403 } }
        }
        await open()
        await press("관리자로 변경", "page")
        await tick(CONFIRM_ADMIN)
        await press("관리자로 변경", "sheet")
        expect(text()).toContain("이 계정으로는 볼 수 없어요")
        expect(text()).not.toContain("계정 상세")

        await click(all("BUTTON").find((el) => el.textContent === "다시 확인")!)
        await settle()
        http.post.mockClear()
        await press("관리자로 변경", "page")
        await tick(CONFIRM_ADMIN)
        storage.set("auth-storage", JSON.stringify({ state: { token: tokenFor("someone-else") } }))
        await press("관리자로 변경", "sheet")
        expect(http.post).not.toHaveBeenCalled()
        expect(text()).toContain("이 계정으로는 볼 수 없어요")
    })

    it("cannot change the owner's account or an unconfirmed one", async () => {
        for (const owner of [true, undefined]) {
            account = { ...account, role: "ADMIN", owner }
            await open()
            expect(text()).toContain("계정 상세")
            expect(labels().filter((label) => /변경|정지|복구/.test(label))).toEqual([])
            await act(async () => root?.unmount())
            page.body.textContent = ""
        }
    })
})

describe("anyone else", () => {
    it.each([[false], [undefined], [null], ["true"], [1]])("an admin with owner %j gets no role control", async (owner) => {
        me = { role: "ADMIN", owner }
        for (const [role, expected] of [
            ["MEMBER", ["계정 정지"]],
            ["TRAINER", ["계정 정지"]],
            ["ADMIN", []],
        ] as const) {
            account.role = role
            await open()
            expect(text()).toContain("계정 상세")
            expect(labels().filter((label) => /변경|정지|복구/.test(label))).toEqual(expected)
            await act(async () => root?.unmount())
            page.body.textContent = ""
        }
    })

    it.each(["MEMBER", "TRAINER"])("a %s never sees the screens, even with owner true", async (role) => {
        me = { role, owner: true }
        await open()
        expect(text()).not.toContain("계정 상세")
        expect(text()).toContain("이 계정으로는 볼 수 없어요")
    })

    it("loses the role controls when the server takes the ownership away", async () => {
        await open()
        expect(labels()).toContain("관리자로 변경")
        me = { role: "ADMIN", owner: false }
        await act(async () => page.emit("visibilitychange"))
        await settle()
        await settle()
        expect(text()).toContain("계정 상세")
        expect(labels()).not.toContain("관리자로 변경")
    })

    it("is refused before a request is made, whatever screen asked", async () => {
        const target = { ...account, trainerStatus: null, activeLinkCount: null, createdAt: null } as never
        const owned = { ...account, role: "ADMIN", owner: true } as never
        const attempts = [
            roleChange.changeRoleAs({ accountId: ME, owner: false }, target, "grantAdmin"),
            roleChange.changeRoleAs({ accountId: ME, owner: false }, target, "grant"),
            roleChange.changeRoleAs({ accountId: TARGET, owner: true }, target, "grantAdmin"),
            roleChange.changeRoleAs({ accountId: ME, owner: true }, owned, "demote"),
        ]
        for (const attempt of attempts) await expect(attempt).rejects.toMatchObject({ kind: "forbidden" })
        await expect(roleChange.changeRoleAs({ accountId: null, owner: true }, target, "grant")).rejects.toMatchObject({ kind: "unauthenticated" })
        expect(http.post).not.toHaveBeenCalled()
    })
})
