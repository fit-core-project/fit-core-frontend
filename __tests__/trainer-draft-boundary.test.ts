import { act, createElement, type ReactElement, type ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import type { TrainerLink } from "@/app/trainer/contract"
import { HelpChat } from "@/app/trainer/help/HelpChat"
import HelpClient from "@/app/trainer/help/HelpClient"
import { type HelpSession, type HelpState, POLL_MS } from "@/app/trainer/help/helpSession"

/*
 * How long a question that was typed but not sent may stay in the box. It can name a member just like a sent one, so it
 * has to leave with the names it was typed next to, and an ordinary check that changed nothing must not take it away.
 * Screen, session and React DOM are the real ones. Only the HTTP client, icons, design parts and modules this copy does
 * not contain are stand-ins. All data is synthetic.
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

const ME = "me@example.invalid"
const OTHER = "other@example.invalid"
const DRAFT = "하늘 이번 달 운동 며칠 했어?"
const NO_LIST = "연결된 회원을 확인하지 못했어요"

const link = (linkId: string, partnerAlias: string, createdAt = "2026-12-01T01:00:00.000Z"): TrainerLink => ({ linkId, partnerAlias, createdAt })
const A = link("link-a", "하늘")
const B = link("link-b", "바다", "2026-12-20T01:00:00.000Z")
/** Both links go on. Only the names moved: "하늘" is another person now. */
const SWAPPED = [link("link-a", "바다"), link("link-b", "하늘", B.createdAt)]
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

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (sub: string) => `${encode({ alg: "none" })}.${encode({ sub })}.sig`

/** A value, a promise of one, or an HTTP status to fail with. */
let server: { links: unknown; search: unknown; insight: unknown }
let storage: Map<string, string>
let tabStorage: Map<string, string>
let logs: { mock: { calls: unknown[][] } }[]

const login = (account: string) => void storage.set("auth-storage", JSON.stringify({ state: { token: tokenFor(account) } }))

async function reply(value: unknown): Promise<unknown> {
    const answer = await value
    if (typeof answer === "number") throw Object.assign(new Error("http"), { response: { status: answer } })
    return answer
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: Date.UTC(2026, 11, 29, 1, 0) })
    for (const flag of ["TRAINER", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    for (const flag of ["TRAINER_PT", "TRAINER_PT_SESSIONS"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "")
    vi.resetAllMocks()
    storage = new Map()
    tabStorage = new Map()
    login(ME)
    auth.token = tokenFor(ME)
    page.visibilityState = "visible"
    server = { links: [A, B], search: { results: [GUIDE] }, insight: 403 }
    http.get.mockImplementation((url: string) => {
        if (url === "/api/trainer/me") return reply({ role: "TRAINER", applicationStatus: "APPROVED" })
        return reply(url === "/api/trainer/links" ? server.links : [GUIDE])
    })
    http.post.mockImplementation((url: string) => reply(url.endsWith("/search") ? server.search : server.insight))
    logs = (["log", "info", "warn", "error"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
})
afterEach(async () => {
    await unmount()
    // In every test: what was typed is neither logged, nor stored, nor sent.
    for (const log of logs) expect(log.mock.calls).toEqual([])
    expect([[...storage.keys()], [...tabStorage.keys()]]).toEqual([["auth-storage"], []])
    const sent = [...http.get.mock.calls, ...http.post.mock.calls].map(([url, body]) => [url, body?.question, body?.topic])
    expect(JSON.stringify(sent)).not.toMatch(/하늘|바다|며칠/)
    vi.useRealTimers()
    vi.unstubAllEnvs()
})

/** Opens the helper and types without sending. */
async function draft(words = DRAFT) {
    await mount(h(HelpClient))
    await type(words)
    expect(box().value).toBe(words)
}

/** The check fails while the screen is open, and the trainer types again below the notice. */
async function draftWithoutList(words = DRAFT) {
    server.links = 500
    await wait(POLL_MS)
    expect(page.body.textContent).toContain(NO_LIST)
    await type(words)
    expect(box().value).toBe(words)
}

describe("an unsent question leaves the box", () => {
    it.each<[string, TrainerLink[]]>([
        ["two members swapped names", SWAPPED],
        ["the named member was renamed", [link("link-a", "새벽"), B]],
        ["the named member's link ended", [B]],
        ["the last link ended", []],
        ["a link ended and began again under the same id", [link("link-a", "하늘", "2026-12-29T00:59:00.000Z"), B]],
    ])("when %s", async (_name, links) => {
        await draft()
        const input = box()
        input.focus()
        server.links = links
        await wait(POLL_MS)
        expect(onPage()).not.toContain(DRAFT)
        // Discard the old input and its undo history while keeping focus on the replacement.
        expect([box().value, page.contains(input), page.activeElement === box()]).toEqual(["", false, true])
        expect(button("질문하기").disabled).toBe(true)
    })

    it("as soon as the tab is hidden, and does not come back with the same names", async () => {
        await draft()
        await tab("hidden")
        expect(onPage()).not.toMatch(/하늘|며칠/)
        await tab("visible")
        expect(onPage()).toContain("하늘 · ")
        expect(box().value).toBe("")
    })

    it.each<[string, unknown]>([
        ["404", 404],
        ["429", 429],
        ["500", 500],
        ["an answer that is no list", {}],
    ])("when the member list cannot be confirmed (%s)", async (_name, answer) => {
        await draft()
        server.links = answer
        await wait(POLL_MS)
        expect(onPage()).toContain(NO_LIST)
        expect(onPage()).not.toMatch(/하늘|며칠/)
    })

    it("when it was typed without a list and the names come back moved", async () => {
        await draft()
        await draftWithoutList()
        server.links = SWAPPED
        await press("다시 확인")
        expect(onPage()).toContain("하늘 · ")
        expect(box().value).toBe("")
    })

    it.each<[string, boolean, () => Promise<void>]>([
        ["the window gets the focus", false, () => emit(fakeWindow, "focus")],
        ["the window gets the focus, below a sent question", true, () => emit(fakeWindow, "focus")],
        ["the trainer asks for it", true, () => press("다시 확인")],
        ["the tab is hidden", true, () => tab("hidden")],
    ])("when the list was already missing and is not confirmed again (%s)", async (_name, sent, again) => {
        await mount(h(HelpClient))
        if (sent) {
            await type(DRAFT)
            await press("질문하기")
        }
        await draftWithoutList()
        await again()
        expect(onPage()).not.toMatch(/하늘|며칠/)
    })

    it("when an assistant answer stays on the screen, the list is missing and the tab is hidden", async () => {
        server.insight = { answer: "회원 관리에서 승인해요.", topic: "GUIDE", period: "TODAY", mode: "GUIDE", sources: [], rows: [], suggestions: [] }
        await mount(h(HelpClient))
        await type("승인은 어디서 해?")
        await press("질문하기")
        expect(chat()).toContain("회원 관리에서 승인해요.")
        await draftWithoutList()
        await tab("hidden")
        expect(chat()).toContain("회원 관리에서 승인해요.")
        expect(onPage()).not.toMatch(/하늘|며칠/)
    })

    it("when another account signs in, also if it has the same members", async () => {
        await draft()
        login(OTHER)
        await emit(fakeWindow, "storage", { key: "auth-storage" })
        expect(onPage()).not.toMatch(/하늘|며칠/)
        auth.token = tokenFor(OTHER)
        await render(h(HelpClient))
        expect(onPage()).toContain("하늘 · ")
        expect(box().value).toBe("")
    })

    it("when the chat itself is given another account's session", async () => {
        await mount(h(HelpChat, { state: READY, session: sessionOf(ME) }))
        await type(DRAFT)
        await render(h(HelpChat, { state: READY, session: sessionOf(OTHER) }))
        expect(box().value).toBe("")
    })

    it.each([401, 403])("when the login or the trainer role ended (%d)", async (status) => {
        await draft()
        server.links = status
        await wait(POLL_MS)
        expect(onPage()).not.toMatch(/하늘|며칠/)
        server.links = [A, B]
        await press("다시 확인")
        expect(box().value).toBe("")
    })
})

describe("an unsent question stays in the box", () => {
    it.each<[string, TrainerLink[]]>([
        ["nothing changed", [{ ...A }, { ...B }]],
        ["the server lists the same members in another order", [B, A]],
        ["someone joined", [link("link-c", "새벽", "2026-12-29T00:30:00.000Z"), A, B]],
    ])("through checks where %s", async (_name, links) => {
        await draft()
        const input = box()
        input.focus()
        server.links = links
        const before = http.get.mock.calls.length
        await wait(POLL_MS)
        await wait(POLL_MS)
        await emit(fakeWindow, "focus")
        // Three rounds of role and links, and the guides once more with the focus.
        expect(http.get.mock.calls.length - before).toBe(7)
        expect([box().value, box() === input, page.activeElement === input]).toEqual([DRAFT, true, true])
        await press("질문하기")
        expect(chat()).toContain(DRAFT)
        expect(box().value).toBe("")
    })

    it("discards unsent words on a change of question target", async () => {
        const session = sessionOf(ME)
        await mount(h(HelpChat, { state: { ...READY, member: A }, session }))
        await type(DRAFT)
        await render(h(HelpChat, { state: { ...READY, member: B }, session }))
        expect(box().value).toBe("")
    })

    it("when the parent renders again, also with an equal copy of the state", async () => {
        const session = sessionOf(ME)
        await mount(h(HelpChat, { state: READY, session }))
        await type(DRAFT)
        await render(h(HelpChat, { state: READY, session }))
        await render(h(HelpChat, { state: { ...READY, links: [{ ...A }, { ...B }], turns: [] }, session: { ...session } }))
        expect(box().value).toBe(DRAFT)
    })

    it("when a member's answer is refused and the check then finds every link unchanged", async () => {
        await mount(h(HelpClient))
        await click(buttons().find((el) => el.textContent.startsWith("하늘 · "))!)
        const late = deferred()
        server.insight = late.promise
        await press("이번 달 공유된 운동한 날")
        await type(DRAFT)
        late.resolve(403)
        await settle()
        expect(chat()).toContain("지금은 볼 수 없어요")
        expect(box().value).toBe(DRAFT)
    })

    it("when a guide answer arrives, with or without a member list", async () => {
        await mount(h(HelpClient))
        for (const withList of [true, false]) {
            if (!withList) await draftWithoutList("")
            const late = deferred()
            server.search = late.promise
            await click(buttons().find((el) => el.textContent === GUIDE.title)!)
            await type("승인은 어디서 해?")
            late.resolve({ results: [GUIDE] })
            await settle()
            expect(chat()).toContain("안내를 원문 그대로 옮겼어요")
            expect(box().value).toBe("승인은 어디서 해?")
        }
    })
})

/* ---------- the chat without its session, for what only its parent decides ---------- */

const READY: HelpState = {
    access: "ready",
    accessError: null,
    links: [A, B],
    guides: [],
    withheld: 0,
    guidesError: null,
    member: null,
    turns: [],
    ended: false,
    cleared: false,
    unlisted: false,
    followUp: null,
    wordsEpoch: 0,
}
const sessionOf = (accountId: string): HelpSession => ({
    accountId,
    getState: () => READY,
    subscribe: () => () => {},
    start: () => () => {},
    recheck: () => {},
    ask: () => {},
    retry: () => {},
    askAbout: () => {},
    askAboutNobody: () => {},
    askAsTyped: () => {},
    stopAsking: () => {},
    dropFollowUp: () => {},
    askGuide: () => {},
    reloadGuides: () => {},
    pickMember: () => {},
    leaveMember: () => {},
    askMember: () => {},
    clear: () => {},
})

function deferred() {
    let resolve!: (value: unknown) => void
    const promise = new Promise<unknown>((onResolve) => {
        resolve = onResolve
    })
    return { promise, resolve }
}

/* ---------- a DOM just large enough for React, as in trainer-coach-boundaries.test.ts ---------- */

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
    /** React mirrors the words here as well. */
    defaultValue = ""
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
    /** The guide list looks for the guide named in the address. */
    getElementById(id: string) {
        return walk(this).find((el) => el.getAttribute("id") === id) ?? null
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

const storageOf = (read: () => Map<string, string>) => ({
    getItem: (key: string) => read().get(key) ?? null,
    setItem: (key: string, value: string) => void read().set(key, value),
    removeItem: (key: string) => void read().delete(key),
})
const page = new FakeDocument()
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location: { protocol: "http:", hash: "", reload: () => {} },
    localStorage: storageOf(() => storage),
    sessionStorage: storageOf(() => tabStorage),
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
    vi.stubGlobal("sessionStorage", fakeWindow.sessionStorage)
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

async function render(element: ReactElement) {
    await act(async () => root!.render(element))
    await settle()
}

async function mount(element: ReactElement) {
    const container = page.createElement("div")
    page.body.appendChild(container)
    root = createRoot(container as unknown as Element)
    await render(element)
}

async function unmount() {
    if (!root) return
    await act(async () => root!.unmount())
    root = null
    page.body.textContent = ""
}

const walk = (node: FakeNode): FakeElement[] => node.childNodes.flatMap((child) => (child instanceof FakeElement ? [child, ...walk(child)] : []))
/** Everything the document holds: text, and what is in the input. */
const onPage = () => page.body.textContent + walk(page.body).map((el) => `${el.value}\n${el.defaultValue}`).join("\n")
const chat = () => walk(page.body).find((el) => el.getAttribute("role") === "log")!.textContent
const buttons = () => walk(page.body).filter((el) => el.tagName === "BUTTON")

function only(found: FakeElement[], what: string): FakeElement {
    if (found.length !== 1) throw new Error(`${found.length} of ${what} among: ${buttons().map((el) => el.textContent).join(" | ")}`)
    return found[0]
}
const button = (name: string) => only(buttons().filter((el) => el.textContent === name), name)
const box = () => only(walk(page.body).filter((el) => el.tagName === "TEXTAREA"), "question box")

function dispatch(target: FakeNode, type: string) {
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
    }
    const visit = (nodes: FakeNode[], capture: boolean) => {
        for (const node of nodes) for (const item of [...node.listeners]) if (!stopped && item.type === type && item.capture === capture) item.run(event)
    }
    visit([...path].reverse(), true)
    visit(path, false)
}

async function click(el: FakeElement) {
    if (el.disabled) throw new Error(`"${el.textContent}" is disabled`)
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

async function type(value: string) {
    const el = box()
    await act(async () => {
        el.value = value
        dispatch(el, "input")
    })
}

async function emit(target: FakeTarget, event: string, init?: Record<string, unknown>) {
    await act(async () => target.emit(event, init))
    await settle()
}

async function tab(visibilityState: "visible" | "hidden") {
    page.visibilityState = visibilityState
    await emit(page, "visibilitychange")
}
