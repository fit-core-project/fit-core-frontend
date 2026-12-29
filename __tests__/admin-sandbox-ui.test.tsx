import { act, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { addDays, kstClock } from "@/app/pt-calendar/calendar"
import {
    BASE,
    budget,
    deferred,
    FINAL_ID,
    generated,
    LESSON,
    LINK_1,
    me as answerOf,
    membership,
    NOT_READY,
    pt,
    READINESS,
    readiness,
    READY,
    sandboxServer,
    trainerLinks,
    type Reply,
} from "./admin-sandbox-server"

/*
 * The retired panel with its own copies of the role screens, from the owner check to the request, on the real React DOM. No
 * route shows it any more (persona-routes.test.ts). The owner check uses the app's own HTTP client (`http`), the sandbox its
 * own (`server`), so a mix-up of the two shows. All data is synthetic.
 */
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false }))
const demo = vi.hoisted(() => ({ on: false }))
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }))

vi.mock("@/lib/axios/AxiosController", () => ({ default: http }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((select: (state: typeof auth) => unknown) => select(auth), { getState: () => auth }),
}))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => demo.on }))
// The rest of the account page has its own tests and requests.
vi.mock("@/app/admin/accounts/_components/AccountsPanel", () => ({ default: () => <p>계정 목록 자리</p> }))
// Marked, so a client-side link can be told from an anchor that loads the page.
vi.mock("next/link", () => ({
    default: function MockLink({ href, children }: { href: string; children: ReactNode }) {
        return (
            <a href={href} data-client-link="">
                {children}
            </a>
        )
    },
}))
vi.mock("next/navigation", () => ({
    usePathname: () => "/admin/sandbox",
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (uid: string) => `${encode({ alg: "none" })}.${encode({ uid })}.sig`

/* ---------- a DOM just large enough for React, as in admin-owner-roles.test.ts ---------- */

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
    emit(type: string, data: object = {}) {
        for (const item of [...this.listeners]) if (item.type === type) item.run({ type, target: this, ...data })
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
    type = "text"
    value = ""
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
    /** Where the element is on the screen. Only the test about scrolling sets it. */
    top = 0
    focus() {
        focused.push(this)
    }
    getBoundingClientRect() {
        return { top: this.top }
    }
    scrollIntoView() {
        scrolled.push(this)
    }
    showModal() {}
    close() {}
}
/** Every element that was given the focus or scrolled to, in order. */
const focused: FakeElement[] = []
const scrolled: FakeElement[] = []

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
const setItem = vi.fn()
const removeItem = vi.fn()
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location: { href: "https://app.example.invalid/admin/sandbox" },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem, removeItem },
    HTMLIFrameElement: class {},
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
})
page.defaultView = fakeWindow

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null
let SandboxLayout: typeof import("@/app/admin/sandbox/layout").default
let SandboxGate: typeof import("@/app/admin/sandbox/_components/SandboxGate").SandboxGate
let SandboxError: typeof import("@/app/admin/sandbox/error").default
let AccountsLayout: typeof import("@/app/admin/accounts/layout").default
let AccountsPage: typeof import("@/app/admin/accounts/page").default

/** One act per round: each check starts only after the one before has rendered. Loads start on a zero timer. */
async function settle() {
    for (let round = 0; round < 3; round++) {
        await act(async () => {
            await new Promise((done) => setTimeout(done, 0))
            for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done))
        })
    }
}
const walk = (node: FakeNode): FakeElement[] => node.childNodes.flatMap((child) => (child instanceof FakeElement ? [child, ...walk(child)] : []))
const all = (tag: string) => walk(page.body).filter((el) => el.tagName === tag)
const text = () => page.body.textContent
const attr = (el: FakeElement, name: string) => el.attributes.get(name) ?? null
/** A closed dialog and a tab that is not chosen stay in the DOM, but nobody can see or press what is in them. */
const placeOf = (el: FakeElement): "page" | "sheet" | "hidden" => {
    const dialog = all("DIALOG").find((item) => item.contains(el))
    if (!dialog) return walk(page.body).some((item) => item.attributes.has("inert") && item.contains(el)) ? "hidden" : "page"
    return attr(dialog, "class")?.includes("flex flex-col") ? "sheet" : "hidden"
}
const buttons = () => all("BUTTON").filter((el) => placeOf(el) !== "hidden").map((el) => el.textContent)
const tabs = () => all("BUTTON").filter((el) => attr(el, "role") === "tab")
/** The one panel that can be seen. */
const panel = () => {
    const seen = walk(page.body).filter((el) => attr(el, "role") === "tabpanel" && !el.attributes.has("inert"))
    if (seen.length !== 1) throw new Error(`${seen.length} open panels`)
    return seen[0]
}
const banner = () => all("SECTION").find((el) => attr(el, "aria-label") === "테스트 화면 안내")?.textContent ?? ""

function dispatch(target: FakeNode, type: string, data: object = {}) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    const event = { type, target, bubbles: true, button: 0, timeStamp: 0, preventDefault: () => {}, stopPropagation: () => {}, ...data }
    for (const capture of [true, false]) {
        for (const node of capture ? [...path].reverse() : path) {
            for (const item of [...node.listeners]) if (item.type === type && item.capture === capture) item.run(event)
        }
    }
}
function find(name: string, where: "page" | "sheet" = "page") {
    const el = all("BUTTON").find((item) => item.textContent === name && placeOf(item) === where)
    if (!el) throw new Error(`no "${name}" on the ${where} among: ${buttons().join(" | ")}`)
    return el
}
function pressOnly(el: FakeElement) {
    if (el.disabled) throw new Error(`"${el.textContent}" is disabled`)
    dispatch(el, "click")
    if (attr(el, "type") !== "submit") return
    let form = el.parentNode
    while (form && form.nodeName !== "FORM") form = form.parentNode
    if (form) dispatch(form, "submit")
}
async function press(name: string, where: "page" | "sheet" = "page") {
    await act(async () => pressOnly(find(name, where)))
    await settle()
}
/** Chooses the role and one of its tabs. */
async function enter(role: string, tab: string) {
    await press(role)
    await press(tab)
    await settle()
}
async function type(label: string, value: string) {
    const id = all("LABEL").find((el) => el.textContent === label)?.attributes.get("for")
    const input = walk(page.body).find((el) => attr(el, "id") === id)
    if (!input) throw new Error(`no field "${label}"`)
    await act(async () => {
        input.value = value
        dispatch(input, "input")
    })
}
async function tick() {
    const box = all("INPUT").find((el) => el.type === "checkbox")!
    await act(async () => {
        box.checked = !box.checked
        dispatch(box, "click")
    })
}

async function mount(element: ReactElement) {
    const container = page.createElement("div")
    page.body.appendChild(container)
    root = createRoot(container as unknown as Element)
    await act(async () => root!.render(element))
    await settle()
    await settle()
}
const open = () =>
    mount(
        <SandboxLayout>
            <SandboxGate />
        </SandboxLayout>,
    )
const openAccounts = () =>
    mount(
        <AccountsLayout>
            <AccountsPage />
        </AccountsLayout>,
    )
const entries = () => all("A").filter((el) => attr(el, "href") === "/admin/sandbox")

let server: ReturnType<typeof sandboxServer>
/** What GET /api/trainer/me says about the real login. */
let owner: unknown

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", BASE)
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    createRoot = (await import("react-dom/client")).createRoot as unknown as typeof createRoot
    SandboxLayout = (await import("@/app/admin/sandbox/layout")).default
    SandboxGate = (await import("@/app/admin/sandbox/_components/SandboxGate")).SandboxGate
    SandboxError = (await import("@/app/admin/sandbox/error")).default
    AccountsLayout = (await import("@/app/admin/accounts/layout")).default
    AccountsPage = (await import("@/app/admin/accounts/page")).default
})
afterAll(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

beforeEach(() => {
    server = sandboxServer()
    vi.stubGlobal("fetch", server.fetch)
    owner = { role: "ADMIN", owner: true }
    auth.token = tokenFor("owner-1")
    auth.isLoading = false
    demo.on = false
    storage.set("auth-storage", JSON.stringify({ state: { token: auth.token } }))
    http.get.mockImplementation(async (url: string) => {
        if (url !== "/api/trainer/me") throw new Error(`unexpected GET ${url}`)
        if (owner instanceof Error) throw owner
        return owner
    })
})
afterEach(async () => {
    // In every test: the real account's client only answered who the owner is, and the real login was left alone.
    for (const [url] of http.get.mock.calls) expect(url).toBe("/api/trainer/me")
    for (const write of [http.post, http.put, http.delete, setItem, removeItem]) expect(write).not.toHaveBeenCalled()
    // On the sandbox page, which always has its banner, the only way out is the exit.
    if (banner()) expect(new Set(all("A").map((el) => attr(el, "href")))).toEqual(new Set(["/admin/accounts"]))
    await act(async () => root?.unmount())
    root = null
    page.body.textContent = ""
    vi.clearAllMocks()
})

describe("who gets in", () => {
    it.each<[string, unknown]>([
        ["a member", { role: "MEMBER", owner: false }],
        ["a trainer", { role: "TRAINER", owner: false }],
        ["a member who claims to be the owner", { role: "MEMBER", owner: true }],
        ["a delegated admin", { role: "ADMIN", owner: false }],
        ["an admin without the owner field", { role: "ADMIN" }],
        ["an admin with owner as text", { role: "ADMIN", owner: "true" }],
        ["an unreadable answer", "<html></html>"],
        ["a failed check", Object.assign(new Error("http"), { response: { status: 500 } })],
    ])("sends no sandbox request for %s, and keeps the banner and the exit", async (_name, answer) => {
        owner = answer
        await open()
        expect(server.sent).toEqual([])
        expect(buttons()).not.toContain("회원 1")
        expect(banner()).toContain("격리된 테스트 화면")
        expect(all("A").map((el) => el.textContent)).toContain("테스트 종료")
    })

    it("closes an open persona when the login stops being the owner", async () => {
        await open()
        await enter("트레이너", "연결")
        expect(text()).toContain("샌드박스 회원")
        expect(banner()).toContain("트레이너")
        owner = { role: "ADMIN", owner: false }
        await act(async () => page.emit("visibilitychange"))
        await settle()
        await settle()
        expect(text()).toContain("소유자만 열 수 있어요")
        expect(text()).not.toContain("샌드박스 회원")
        expect(banner()).not.toContain("트레이너")
    })

    // Sandbox requests bypass the app's HTTP client, so nothing further down would stop a demo session.
    it.each<[string, () => void]>([
        ["a leftover demo session", () => (demo.on = true)],
        ["a demo login", () => (auth.token = `${encode({ alg: "none" })}.${encode({ uid: "owner-1", demo: true })}.sig`)],
    ])("has no public demo: %s gets no entry, no role and no request, even with an owner's answer", async (_name, start) => {
        start()
        await openAccounts()
        expect(entries()).toEqual([])
        await act(async () => root?.unmount())
        page.body.textContent = ""
        await open()
        expect(buttons().filter((name) => ["트레이너", "회원 1", "회원 2", "테스트 계정 준비"].includes(name))).toEqual([])
        expect(server.sent).toEqual([])
    })

    it("does not exist while the feature is off", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        expect(() => SandboxLayout({ children: null })).toThrow("NOT_FOUND")
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    })
})

describe("the entry on the account screen", () => {
    it("is there for the owner, checked without the header", async () => {
        await openAccounts()
        expect(entries()).toHaveLength(1)
        expect(text()).toContain("계정 목록 자리")
        expect(server.sent.map(({ call, persona }) => [call, persona])).toEqual([["GET /api/v1/admin/sandbox", null]])
    })

    it.each([403, 404, 500])("is hidden when the server answers %d, and the account screen still works", async (status) => {
        server.on("GET /api/v1/admin/sandbox", { status })
        await openAccounts()
        expect(entries()).toEqual([])
        expect(text()).toContain("계정 목록 자리")
    })

    it("asks nothing for a delegated admin", async () => {
        owner = { role: "ADMIN", owner: false }
        await openAccounts()
        expect(entries()).toEqual([])
        expect(text()).toContain("계정 목록 자리")
        expect(server.sent).toEqual([])
    })
})

describe("opening", () => {
    it.each<[string, Reply]>([
        ["has no sandbox", { status: 404 }],
        ["refuses it", { status: 403 }],
        ["fails", { status: 500 }],
        ["answers something else", { body: { ready: true, personas: [] } }],
    ])("offers no role and never sends the header when the server %s", async (_name, reply) => {
        server.on("GET /api/v1/admin/sandbox", reply)
        await open()
        expect(buttons()).toEqual(["다시 확인"])
        expect(server.asPersona()).toEqual([])
        expect(server.sent).toHaveLength(1)
        expect(banner()).toContain("격리된 테스트 화면")
    })

    it("creates the accounts only when asked, then offers the roles", async () => {
        server.on("GET /api/v1/admin/sandbox", { body: NOT_READY })
        await open()
        expect(buttons()).toEqual(["테스트 계정 준비"])
        expect(server.calls()).toEqual(["GET /api/v1/admin/sandbox"])
        server.on("GET /api/v1/admin/sandbox", { body: READY })
        await press("테스트 계정 준비")
        expect(server.calls().filter((call) => call.startsWith("POST"))).toEqual(["POST /api/v1/admin/sandbox"])
        const members = Array.from({ length: 10 }, (_, index) => `회원 ${index + 1}`)
        expect(buttons()).toEqual(["트레이너", ...members, "테스트 데이터 초기화"])
        expect(server.asPersona()).toEqual([])
    })

    it("explains a busy server without sending again", async () => {
        server.on("GET /api/v1/admin/sandbox", { body: NOT_READY })
        server.on("POST /api/v1/admin/sandbox", { status: 409, body: { code: "SANDBOX_BUSY" } })
        await open()
        await press("테스트 계정 준비")
        expect(text()).toContain("바뀐 내용이 없어요")
        expect(server.calls().filter((call) => call.startsWith("POST"))).toHaveLength(1)
    })
})

describe("the three roles", () => {
    it("names the role in the banner and sends every request as that role only", async () => {
        await open()
        for (const [label, persona, own, other] of [
            ["트레이너", "TRAINER", "회원 목록", "신청 내역"],
            ["회원 1", "MEMBER_1", "신청 내역", "회원 목록"],
            ["회원 2", "MEMBER_2", "신청 내역", "회원 목록"],
        ] as const) {
            server.sent.length = 0
            await press(label)
            for (const tab of ["PT", "루틴", "식단", "연결"]) {
                await press(tab)
                await settle()
            }
            expect(banner()).toContain(`격리된 테스트 화면 · ${label}`)
            expect(text()).toContain(own)
            expect(text()).not.toContain(other)
            for (const path of ["/api/trainer/links", "/api/routines/finals?page=0&size=20", "/api/trainer/ai-budget/me"]) {
                expect(server.calls()).toContain(`GET ${path}`)
            }
            expect(server.sent.filter(({ init }) => init.method !== "GET")).toEqual([])
            expect(new Set(server.sent.map(({ persona: sentAs }) => sentAs))).toEqual(new Set([persona]))
        }
    })

    it("shows the next role nothing of the last one: no code, no list, no late answer", async () => {
        await open()
        await enter("트레이너", "연결")
        await press("참여 코드 만들기")
        expect(text()).toContain("SYNTHETIC-CODE")
        const late = deferred<Reply>()
        server.on("GET /api/trainer/members", () => late.promise)
        await act(async () => pressOnly(all("BUTTON").find((el) => attr(el, "aria-label") === "회원 목록과 정원 새로고침")!))
        await press("회원 1")
        late.resolve({ body: [membership("late", "ACTIVE", "늦은 회원")] })
        await settle()
        expect(text()).toContain("MEMBER_1의 트레이너")
        expect(text()).not.toMatch(/SYNTHETIC-CODE|샌드박스 회원|늦은 회원/)
        await press("회원 2")
        expect(text()).toContain("MEMBER_2의 트레이너")
        expect(text()).not.toContain("MEMBER_1의")
        await press("트레이너")
        expect(text()).not.toContain("SYNTHETIC-CODE")
    })

    it("leaves nothing of one member to the other, although both use the same screen", async () => {
        const fields = () => all("INPUT").concat(all("TEXTAREA")).map((el) => el.value)
        await open()
        await enter("회원 1", "식단")
        await type("먹은 음식", "점심에 제육볶음")
        await press("AI로 분석")
        await press("연결")
        await type("참여 코드", "SYNTHETIC-CODE")
        expect(text()).toContain("520kcal")
        expect(fields()).toContain("SYNTHETIC-CODE")

        const slow = deferred<Reply>()
        server.on("GET /api/trainer/members/applications", () => slow.promise)
        await press("회원 2")
        await settle()
        expect(text()).toContain("신청 내역")
        expect(text()).not.toMatch(/MEMBER_1의|520kcal/)
        expect(fields().join("")).toBe("")
        slow.resolve({ body: [] })
        await settle()
    })

    it("applies with a pasted code as a member and approves as the trainer after a confirmation", async () => {
        server.on("GET /api/trainer/members/applications", { body: [] })
        server.on("POST /api/trainer/members/applications", { body: membership("b2", "PENDING", "샌드박스 트레이너") })
        await open()
        await enter("회원 2", "연결")
        await type("참여 코드", " SYNTHETIC-CODE ")
        await press("회원 신청하기")
        expect(server.sent.find(({ call }) => call === "POST /api/trainer/members/applications")).toMatchObject({
            persona: "MEMBER_2",
            body: { code: "SYNTHETIC-CODE" },
        })
        expect(text()).toContain("샌드박스 트레이너 트레이너에게 신청했어요")

        server.on("POST /api/trainer/members/a2/approve", { body: membership("a2", "ACTIVE", "샌드박스 회원 2") })
        await press("트레이너")
        await press("승인")
        expect(server.calls()).not.toContain("POST /api/trainer/members/a2/approve")
        await press("승인", "sheet")
        const index = server.calls().indexOf("POST /api/trainer/members/a2/approve")
        expect(server.sent[index].persona).toBe("TRAINER")
        // The persona is confirmed right before the write.
        expect(server.sent[index - 1]).toMatchObject({ call: "GET /api/trainer/me", persona: "TRAINER" })
        expect(text()).toContain("샌드박스 회원 2 님을 승인했어요")
    })

    it.each<[string, Reply, string]>([
        ["ignores the header", { body: answerOf(null), echo: null }, "테스트 역할이 적용됐는지 확인하지 못해 닫았어요"],
        ["says the login is over", { status: 401 }, "로그인을 확인하지 못해 닫았어요"],
        ["refuses", { status: 403, body: { code: "SANDBOX_ROUTE_BLOCKED" } }, "서버가 요청을 거절해 닫았어요"],
        ["lost the accounts", { status: 409, body: { code: "SANDBOX_NOT_READY" }, echo: null }, "테스트 계정이 아직 없어 닫았어요"],
    ])("closes the role instead of writing when the server %s", async (_name, reply, title) => {
        await open()
        await enter("트레이너", "연결")
        expect(text()).toContain("샌드박스 회원 1")
        server.on("GET /api/trainer/me", reply)
        await press("참여 코드 만들기")
        expect(server.calls()).not.toContain("POST /api/trainer/members/code")
        expect(text()).toContain(title)
        expect(text()).not.toMatch(/샌드박스 회원|SYNTHETIC-CODE|회원 참여 코드/)
        expect(banner()).toContain("격리된 테스트 화면")
        expect(banner()).not.toContain("트레이너")
        expect(all("A").map((el) => el.textContent)).toContain("테스트 종료")
    })

    it("shows nothing of a role that was never confirmed", async () => {
        server.on("GET /api/trainer/me", { status: 500 })
        await open()
        await press("회원 1")
        expect(text()).toContain("테스트 역할을 확인하지 못했어요")
        expect(tabs()).toEqual([])
        expect(server.asPersona().map(({ call }) => call)).toEqual(["GET /api/trainer/me"])
    })
})

describe("resetting", () => {
    const resets = () => server.sent.filter(({ call }) => call === "POST /api/v1/admin/sandbox/reset")

    it("needs the tick, closes the open role first and is sent once as the owner", async () => {
        await open()
        await enter("회원 1", "연결")
        expect(text()).toContain("신청 내역")
        await press("테스트 데이터 초기화")
        await press("초기화", "sheet")
        expect(text()).toContain("확인한 뒤 선택해야 초기화할 수 있어요.")
        expect(resets()).toEqual([])

        const answer = deferred<Reply>()
        server.on("POST /api/v1/admin/sandbox/reset", () => answer.promise)
        await tick()
        const button = find("초기화", "sheet")
        await act(async () => {
            pressOnly(button)
            pressOnly(button)
        })
        await settle()
        expect(text()).not.toContain("신청 내역")
        expect(banner()).not.toContain("회원 1")
        answer.resolve({ body: READY })
        await settle()
        expect(resets()).toHaveLength(1)
        expect(resets()[0]).toMatchObject({ persona: null, body: { confirmed: true } })
        expect(text()).toContain("처음 상태로 되돌렸어요")
    })

    it("does not carry the tick over to the next question", async () => {
        await open()
        await press("테스트 데이터 초기화")
        await tick()
        await press("닫기", "sheet")
        await press("테스트 데이터 초기화")
        await press("초기화", "sheet")
        expect(resets()).toEqual([])
    })

    it("claims nothing when the answer is lost", async () => {
        server.on("POST /api/v1/admin/sandbox/reset", () => Promise.reject(new TypeError("network")))
        await open()
        await press("테스트 데이터 초기화")
        await tick()
        await press("초기화", "sheet")
        expect(text()).toContain("처리됐는지 확인하지 못했어요")
        expect(text()).not.toContain("되돌렸어요")
        expect(resets()).toHaveLength(1)
    })
})

describe("AI", () => {
    const aiCalls = () => server.sent.filter(({ call }) => call.includes("/api/ai/"))

    it("sends nothing on its own, says whose allowance it is, and sends one request for two presses", async () => {
        await open()
        await enter("회원 1", "식단")
        expect(aiCalls()).toEqual([])
        expect(server.calls()).not.toContain(READINESS)
        for (const part of ["회원 1의 오늘 남은 AI 횟수", "회원 1의 실제 횟수예요", "역할마다 따로 세고", "실제 선불 공용 예산", "9회 남음"]) expect(text()).toContain(part)
        expect(panel().textContent).not.toMatch(/소유자|무제한/)

        const answer = deferred<Reply>()
        server.on("POST /api/ai/parse-diet", () => answer.promise)
        await type("먹은 음식", "점심에 제육볶음")
        const button = find("AI로 분석")
        await act(async () => {
            pressOnly(button)
            pressOnly(button)
        })
        await settle()
        server.on("GET /api/trainer/ai-budget/me", { body: budget({ limits: [{ feature: "DIET", limit: 10, used: 10, remaining: 0 }] }) })
        answer.resolve({ body: { items: [{ food_name: "제육볶음", kcal: 520.4 }], status: "fallback" } })
        await settle()
        await settle()
        expect(aiCalls().map(({ persona, body }) => [persona, body])).toEqual([["MEMBER_1", { text: "점심에 제육볶음" }]])
        for (const part of ["제육볶음", "520kcal", "AI 대신 기본 분석을 썼어요", "오늘은 다 썼어요"]) expect(text()).toContain(part)
        expect(find("AI로 분석").disabled).toBe(true)
    })

    it("keeps the counts of the roles apart", async () => {
        const diet = (used: number) => ({ body: budget({ limits: [{ feature: "DIET", limit: 10, used, remaining: 10 - used }] }) })
        server.on("GET /api/trainer/ai-budget/me", ({ persona }) => diet(persona === "MEMBER_1" ? 10 : 3))
        await open()
        await enter("회원 1", "식단")
        await type("먹은 음식", "바나나")
        expect(panel().textContent).toContain("오늘은 다 썼어요")
        expect(find("AI로 분석").disabled).toBe(true)

        await press("회원 2")
        await settle()
        await type("먹은 음식", "바나나")
        for (const part of ["회원 2의 실제 횟수예요", "7회 남음"]) expect(panel().textContent).toContain(part)
        expect(find("AI로 분석").disabled).toBe(false)
    })

    // The rest about saving is in sandbox-meal-save.test.tsx.
    it("saves an analysis for the member who confirmed it, and shows it again after the page was loaded anew", async () => {
        const stored: { persona: string | null; meal: object }[] = []
        const notice = { title: "안내", purpose: "목적", items: "항목", recipient: "트레이너", retention: "30일", refusal: "거부", withdrawal: "철회" }
        const consent = (purpose: string) => ({ purpose, granted: true, available: true, reconsentRequired: false, version: "s1", notice })
        server.on("GET /api/trainer/privacy/consents", { body: { consents: [consent("SERVICE"), consent("SENSITIVE")] } })
        server.on("GET /api/diet-logs/summary", ({ call, persona }) => ({
            body: { date: call.split("date=")[1], items: stored.filter((row) => row.persona === persona).map(({ meal }) => meal) },
        }))
        server.on("POST /api/diet-logs", ({ persona, body }) => {
            const [meal] = body as object[]
            stored.push({ persona, meal: { ...meal, id: "meal-1", kcal: 0 } })
            return { status: 201, body: [stored[0].meal] }
        })
        const water = { food_name: "물", amount: 200, unit: "ml", protein_g: 0, carbs_g: 0, fat_g: 0, kcal: 0, meal_type: "snack" }
        server.on("POST /api/ai/parse-diet", { body: { items: [water] } })
        const saves = () => server.sent.filter(({ call }) => call === "POST /api/diet-logs")
        const facts = "간식 · 200ml · 0kcal · 탄수화물 0g · 단백질 0g · 지방 0g"

        await open()
        await enter("회원 2", "식단")
        await type("먹은 음식", "물 한 컵")
        await press("AI로 분석")
        await settle()
        await press("식단 저장")
        expect(saves()).toEqual([])
        const confirm = find("저장하기", "sheet")
        await act(async () => {
            pressOnly(confirm)
            pressOnly(confirm)
        })
        await settle()
        await settle()
        expect(saves()).toHaveLength(1)
        expect(saves()[0]).toMatchObject({ persona: "MEMBER_2", body: [{ foodName: "물", amountG: null, amountRaw: "200ml", kcal: null, source: "ai" }] })
        expect(panel().textContent).toContain(facts)

        await act(async () => root?.unmount())
        page.body.textContent = ""
        await open()
        await enter("회원 2", "식단")
        await settle()
        expect(panel().textContent).toContain(facts)
        await press("회원 1")
        await settle()
        await settle()
        expect(panel().textContent).toContain("저장된 식단이 없어요")
        expect(panel().textContent).not.toContain("200ml")
        expect(saves()).toHaveLength(1)
    })

    it.each<[string, Reply]>([
        ["stopped", { body: budget({ blockReason: "BUDGET_STOP" }) }],
        ["unreadable", { body: { limits: [] } }],
        ["the unlimited owner's", { body: budget({ unlimited: true, quotaScope: "MASTER" }) }],
        ["another account's", { body: budget({ quotaScope: "ACCOUNT" }) }],
        ["unavailable", { status: 503 }],
    ])("stays locked while the allowance is %s, and the rest of the role still works", async (_name, reply) => {
        server.on("GET /api/trainer/ai-budget/me", reply)
        await open()
        await enter("트레이너", "식단")
        await type("먹은 음식", "점심에 제육볶음")
        expect(find("AI로 분석").disabled).toBe(true)
        expect(text()).not.toContain("회 남음")
        await press("연결")
        expect(panel().textContent).toContain("샌드박스 회원 1")
    })

    it.each([
        [429, "AI_RATE_LIMIT", "지금은 AI 이용 한도에 도달해 요청할 수 없어요."],
        [503, "AI_PAID_UNAVAILABLE", "지금은 AI를 이용할 수 없어요."],
    ])("explains a %d refusal and offers no way into the real account", async (status, code, message) => {
        server.on("POST /api/ai/parse-diet", { status, body: { code } })
        await open()
        await enter("회원 2", "식단")
        await type("먹은 음식", "바나나")
        await press("AI로 분석")
        expect(text()).toContain(message)
        expect(aiCalls()).toHaveLength(1)
    })

    it("pays for nothing while a feature is not ready, and asks again only when pressed", async () => {
        const asked = () => server.sent.filter(({ call }) => call === READINESS)
        server.on(READINESS, { body: readiness("SUPPLEMENT") })
        await open()
        await enter("회원 1", "식단")
        await type("먹은 음식", "바나나")
        await press("AI로 분석")
        expect(panel().textContent).toContain("이번 요청으로 AI 이용 횟수는 차감되지 않았어요")
        await press("루틴")
        await press("밀기")
        await press("AI 루틴 만들기")
        await settle()
        expect(panel().textContent).toContain("AI가 아직 준비되지 않았어요")
        expect(asked().map(({ persona }) => persona)).toEqual([null, null])
        expect(server.sent.filter(({ init }) => init.method !== "GET")).toEqual([])
        expect(banner()).toContain("회원 1")

        server.on(READINESS, { body: readiness("ROUTINE") })
        await press("AI 루틴 만들기")
        await settle()
        expect(asked()).toHaveLength(3)
        expect(panel().textContent).toContain(generated.summaryTitle)
    })
})

describe("the tabs of a role", () => {
    const chosen = () => tabs().filter((el) => attr(el, "aria-selected") === "true")
    const names = (items: FakeElement[]) => items.map((el) => el.textContent)
    const writes = () => server.sent.filter(({ init }) => init.method !== "GET")

    it("opens on PT, loads another tab when it is first opened, and does not load it twice", async () => {
        await open()
        await press("회원 1")
        await settle()
        expect([names(tabs()), names(chosen())]).toEqual([["PT", "루틴", "연결", "식단"], ["PT"]])
        expect(panel().textContent).toContain("MEMBER_1의 PT 트레이너")
        const finals = () => server.calls().filter((call) => call.startsWith("GET /api/routines/finals"))
        expect(finals()).toEqual([])
        for (const tab of ["루틴", "PT", "루틴"]) await press(tab)
        expect(finals()).toHaveLength(1)
        expect(server.calls().filter((call) => call === "GET /api/trainer/links")).toHaveLength(1)
        // The tab names its panel, and the panel its tab.
        const [tab] = chosen()
        expect([attr(tab, "aria-controls"), attr(panel(), "aria-labelledby")]).toEqual([attr(panel(), "id"), attr(tab, "id")])
    })

    it("works with the arrow keys, and only the chosen tab is a stop for the Tab key", async () => {
        await open()
        await press("트레이너")
        for (const [key, tab] of [
            ["ArrowRight", "루틴"],
            ["ArrowLeft", "PT"],
            ["ArrowLeft", "식단"],
            ["ArrowRight", "PT"],
            ["End", "식단"],
            ["Home", "PT"],
        ]) {
            await act(async () => dispatch(chosen()[0], "keydown", { key }))
            await settle()
            expect([key, names(chosen()), focused.at(-1)?.textContent]).toEqual([key, [tab], tab])
        }
        expect(tabs().map((el) => attr(el, "tabindex"))).toEqual(["0", "-1", "-1", "-1"])
    })

    it("starts at the beginning of a tab that was chosen far down in another one", async () => {
        await open()
        await press("트레이너")
        const frame = walk(page.body).find((el) => el.childNodes.some((child) => child instanceof FakeElement && attr(child, "role") === "tablist"))!
        scrolled.length = 0
        await press("루틴")
        expect(scrolled).toEqual([])
        frame.top = -400
        await press("식단")
        expect(scrolled).toHaveLength(1)
        expect(scrolled[0]).toBe(frame)
    })

    it("tries a lesson from both sides: the trainer proposes it and the member accepts it", async () => {
        const date = addDays(kstClock().date, 1)
        await open()
        await press("트레이너")
        await settle()
        await press("PT 회원 1")
        await settle()
        await type("날짜", date)
        await type("시작", "10:00")
        await type("종료", "10:50")
        await press("제안 내용 확인")
        expect(writes()).toEqual([])
        await press("제안 보내기", "sheet")
        await settle()
        expect(panel().textContent).toContain("제안을 보냈어요")

        await press("회원 1")
        await settle()
        // The same tab, as the other side.
        expect(names(chosen())).toEqual(["PT"])
        await press("수락")
        await press("일정 수락하기", "sheet")
        await settle()
        expect(panel().textContent).toContain("일정을 확정했어요")

        expect(writes().map(({ persona, call, body }) => [persona, call, body])).toEqual([
            ["TRAINER", `POST ${pt(LINK_1)}/appointments`, { date, startTime: "10:00", endTime: "10:50" }],
            ["MEMBER_1", `POST ${pt(LINK_1)}/appointments/${LESSON}/accept`, { version: 0 }],
        ])
        for (const write of writes()) {
            expect(server.trail()[server.sent.indexOf(write) - 1]).toBe(`${write.persona} GET /api/trainer/me`)
        }
    })

    it("finishes a paid routine while another tab is open, saves it, and shows the next role nothing of it", async () => {
        const answer = deferred<Reply>()
        server.on("POST /api/routines/generate", () => answer.promise)
        await open()
        await enter("회원 1", "루틴")
        await press("밀기")
        await press("AI 루틴 만들기")
        await settle()
        expect(server.trail().slice(-4)).toEqual([
            "MEMBER_1 GET /api/trainer/me",
            `owner ${READINESS}`,
            "MEMBER_1 GET /api/trainer/ai-budget/me",
            "MEMBER_1 POST /api/routines/generate",
        ])
        await press("식단")
        expect(writes()[0].init.signal?.aborted).toBe(false)
        answer.resolve({ body: generated })
        await settle()
        expect(panel().textContent).not.toContain(generated.summaryTitle)
        await press("루틴")
        expect(panel().textContent).toContain(generated.summaryTitle)
        await press("루틴 저장")
        await settle()
        expect(text()).toContain("서버에 저장된 제목")
        expect(server.sent.find(({ call }) => call === `GET /api/routines/finals/${FINAL_ID}`)?.persona).toBe("MEMBER_1")
        expect(writes().map(({ persona, call }) => [persona, call])).toEqual([
            ["MEMBER_1", "POST /api/routines/generate"],
            ["MEMBER_1", `POST /api/routines/drafts/${generated.routineDraftId}/finalize`],
        ])

        await press("회원 2")
        await settle()
        expect(names(chosen())).toEqual(["루틴"])
        expect(text()).toContain("회원 2의 저장한 루틴")
        expect(text()).not.toMatch(new RegExp(`${generated.summaryTitle}|서버에 저장된 제목|회원 1의`))
        expect(writes()).toHaveLength(2)
    })

    it("does not hide a sheet that opens after its tab was left", async () => {
        const answer = deferred<Reply>()
        server.on(`POST /api/routines/drafts/${generated.routineDraftId}/finalize`, () => answer.promise)
        await open()
        await enter("회원 1", "루틴")
        await press("밀기")
        await press("AI 루틴 만들기")
        await settle()
        await press("루틴 저장")
        await press("식단")
        answer.resolve({ body: { routineFinalId: FINAL_ID, routineDraftId: generated.routineDraftId } })
        await settle()
        await settle()
        const dialog = all("DIALOG").find((el) => el.textContent.includes("서버에 저장된 제목"))!
        expect(placeOf(walk(dialog)[0])).toBe("sheet")
        // Inside `hidden` or `display: none` an open dialog blocks the whole page and cannot be seen.
        for (const el of walk(page.body).filter((item) => item !== dialog && item.contains(dialog))) {
            expect([el.attributes.has("hidden"), (attr(el, "class") ?? "").split(" ").includes("hidden")]).toEqual([false, false])
        }
    })

    it("reads the counts again when the diet tab is opened again, and keeps AI locked until they are here", async () => {
        await open()
        await enter("회원 1", "식단")
        await type("먹은 음식", "바나나")
        expect(panel().textContent).toContain("9회 남음")
        expect(find("AI로 분석").disabled).toBe(false)
        await press("PT")
        const answer = deferred<Reply>()
        server.on("GET /api/trainer/ai-budget/me", () => answer.promise)
        await press("식단")
        expect(find("AI로 분석").disabled).toBe(true)
        answer.resolve({ body: budget({ limits: [{ feature: "DIET", limit: 10, used: 4, remaining: 6 }] }) })
        await settle()
        expect(panel().textContent).toContain("6회 남음")
        expect(find("AI로 분석").disabled).toBe(false)
    })

    it("shows a new and a released link on the PT tab without a refresh", async () => {
        const [first, second] = trainerLinks
        server.on("GET /api/trainer/links", { body: [first] })
        server.on("POST /api/trainer/members/a2/approve", { body: membership("a2", "ACTIVE", "샌드박스 회원 2") })
        await open()
        await press("트레이너")
        await settle()
        expect(panel().textContent).toContain("PT 회원 1")
        expect(panel().textContent).not.toContain("PT 회원 2")
        await press("연결")
        await press("승인")
        server.on("GET /api/trainer/links", { body: [first, second] })
        await press("승인", "sheet")
        await press("PT")
        await settle()
        expect(panel().textContent).toContain("PT 회원 2")

        await press("연결")
        await press("연결 끊기")
        server.on("GET /api/trainer/links", { body: [] })
        await press("연결 끊기", "sheet")
        await press("PT")
        await settle()
        expect(panel().textContent).toContain("연결된 상대가 없어요")
    })
})

describe("leaving", () => {
    it("drops the role at once with a full page load, whatever the server does", async () => {
        await open()
        await enter("트레이너", "연결")
        expect(text()).toContain("샌드박스 회원")
        server.on("GET /api/trainer/members", () => new Promise<Reply>(() => {}))
        const exit = all("A").find((el) => el.textContent === "테스트 종료")!
        // Not a client-side link: nothing in memory survives the load.
        expect([attr(exit, "href"), exit.attributes.has("data-client-link")]).toEqual(["/admin/accounts", false])
        await act(async () => dispatch(exit, "click"))
        await settle()
        expect(text()).toContain("테스트를 끝냈어요")
        expect(text()).not.toContain("샌드박스 회원")
        const before = server.sent.length
        await settle()
        expect(server.sent).toHaveLength(before)
    })

    it("starts from nothing when the browser brings the page back", async () => {
        await open()
        await enter("트레이너", "연결")
        await press("참여 코드 만들기")
        await act(async () => fakeWindow.emit("pagehide", { persisted: true }))
        await settle()
        await settle()
        expect(text()).not.toMatch(/SYNTHETIC-CODE|샌드박스 회원/)
        expect(banner()).not.toContain("트레이너")
        expect(buttons()).toContain("회원 1")
    })

    it("has its own crash screen, which shows no error text and no link", () => {
        const markup = renderToStaticMarkup(<SandboxError error={new Error("SYNTHETIC-CODE")} unstable_retry={() => {}} />)
        expect(markup).toContain("테스트 화면을 닫았어요")
        expect(markup).not.toMatch(/SYNTHETIC-CODE|<a /)
    })
})
