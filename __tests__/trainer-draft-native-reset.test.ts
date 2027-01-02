import { act, createElement, type ReactElement, type ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import type { TrainerLink } from "@/app/trainer/contract"
import HelpClient from "@/app/trainer/help/HelpClient"
import { POLL_MS } from "@/app/trainer/help/helpSession"

/*
 * What the browser itself remembers about an unsent question. Undo history and an open Korean composition belong to the
 * input element, not to React: emptying the value leaves both, so Ctrl+Z or the next syllable brought the words back.
 * Screen, session, store and React DOM are the real ones. The undo history and the composition are a MODEL of what was
 * seen in Chrome (see NativeInput below), so this file proves which element is on the page, not how Chrome behaves.
 * All data is synthetic.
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
const http = AxiosController as unknown as Record<"get" | "post", ReturnType<typeof vi.fn>>

const ME = "me@example.invalid"
const DRAFT = "하늘 이번 달 운동 며칠 했어?"
const PRIVATE = /하늘 이|며칠/
const SEND = "질문하기"

const link = (linkId: string, partnerAlias: string, createdAt = "2026-12-01T01:00:00.000Z"): TrainerLink => ({ linkId, partnerAlias, createdAt })
const A = link("link-a", "하늘")
const B = link("link-b", "바다", "2026-12-20T01:00:00.000Z")
const RENAMED = [link("link-a", "새벽"), B]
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

/** The member list, or an HTTP status to fail with. */
let links: TrainerLink[] | number
let storage: Map<string, string>
let logs: { mock: { calls: unknown[][] } }[]

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: Date.UTC(2026, 11, 29, 1, 0) })
    for (const flag of ["TRAINER", "TRAINER_HELP"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "true")
    for (const flag of ["TRAINER_PT", "TRAINER_PT_SESSIONS"]) vi.stubEnv(`NEXT_PUBLIC_${flag}_ENABLED`, "")
    vi.resetAllMocks()
    storage = new Map([["auth-storage", JSON.stringify({ state: { token: tokenFor(ME) } })]])
    auth.token = tokenFor(ME)
    page.visibilityState = "visible"
    page.focused = null
    links = [A, B]
    http.get.mockImplementation(async (url: string) => {
        if (url === "/api/trainer/me") return { role: "TRAINER", applicationStatus: "APPROVED" }
        if (url !== "/api/trainer/links") return [GUIDE]
        if (typeof links === "number") throw Object.assign(new Error("http"), { response: { status: links } })
        return links
    })
    http.post.mockImplementation(async () => ({ results: [GUIDE] }))
    logs = (["log", "info", "warn", "error"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
    await mount(h(HelpClient))
})
afterEach(async () => {
    await act(async () => root!.unmount())
    page.body.textContent = ""
    for (const log of logs) expect(log.mock.calls).toEqual([])
    expect([...storage.keys()]).toEqual(["auth-storage"])
    vi.useRealTimers()
    vi.unstubAllEnvs()
})

const poll = async (answer: typeof links) => {
    links = answer
    await wait(POLL_MS)
}

/** What takes the names away, with what has to be on the screen before it. */
const CAUSES: [string, () => Promise<void>, () => Promise<void>][] = [
    ["a member was renamed", async () => {}, () => poll(RENAMED)],
    ["two members swapped names", async () => {}, () => poll([link("link-a", "바다"), link("link-b", "하늘", B.createdAt)])],
    ["a link was revoked", async () => {}, () => poll([B])],
    ["the last link was revoked", async () => {}, () => poll([])],
    ["the check failed (503)", async () => {}, () => poll(503)],
    ["the tab was hidden", async () => {}, () => tab("hidden")],
    ["the list was missing and a new check failed too", () => poll(503), () => press("다시 확인")],
    ["the list was missing and came back", () => poll(503), async () => ((links = [A, B]), press("다시 확인"))],
]

describe("a dropped question is gone from the browser as well", () => {
    it.each(CAUSES)("when %s: another input, and Ctrl+Z finds nothing", async (_name, before, cause) => {
        await before()
        const old = box()
        old.focus()
        await type(DRAFT)
        await cause()
        expect([page.contains(old), box() === old]).toEqual([false, false])
        // A trainer who was typing can go on typing.
        expect(page.activeElement === box()).toBe(true)
        await undo()
        expect([box().value, button(SEND).disabled]).toEqual(["", true])
        expect(onPage()).not.toMatch(PRIVATE)
    })

    it.each(CAUSES)("when %s: a Korean composition that was open cannot write any more", async (_name, before, cause) => {
        await before()
        const old = box()
        old.focus()
        await compose(old, "하늘 이버")
        await cause()
        await compose(old, "하늘 이번")
        await endComposition(old, "하늘 이번")
        expect([box().value, button(SEND).disabled]).toEqual(["", true])
        expect(onPage()).not.toMatch(PRIVATE)
    })

    it("when the last syllable arrives after the tab was hidden but before React drew it", async () => {
        const old = box()
        old.focus()
        await compose(old, "하늘 이버")
        await act(async () => {
            page.visibilityState = "hidden"
            page.emit("visibilitychange")
            old.value = "하늘 이번"
            dispatch(old, "input", { isComposing: true })
        })
        expect([page.contains(old), box().value, button(SEND).disabled]).toEqual([false, "", true])
        await undo()
        expect(onPage()).not.toMatch(PRIVATE)
    })

    it("when the tab was hidden and shown again with the same names", async () => {
        box().focus()
        await type(DRAFT)
        await tab("hidden")
        await tab("visible")
        await undo()
        expect([box().value, button(SEND).disabled]).toEqual(["", true])
    })

    it.each<[string, () => Promise<void>]>([
        ["sent", () => press(SEND)],
        ["deleted by hand", () => type("")],
    ])("also if the box was already empty because the words were %s", async (_name, empty) => {
        const old = box()
        old.focus()
        await type(DRAFT)
        await empty()
        expect(box().value).toBe("")
        await poll(RENAMED)
        expect(page.contains(old)).toBe(false)
        await undo()
        expect([box().value, button(SEND).disabled]).toEqual(["", true])
        expect(onPage()).not.toMatch(PRIVATE)
    })

    it("and the new box takes, keeps and sends the next question", async () => {
        box().focus()
        await type(DRAFT)
        await poll(RENAMED)
        const fresh = box()
        await type("승인은 어디서")
        await poll(RENAMED)
        expect([box() === fresh, box().value, button(SEND).disabled]).toEqual([true, "승인은 어디서", false])
        await undo()
        expect(box().value).toBe("")
        await type("승인은 어디서 해?")
        await press(SEND)
        expect(chat()).toContain("승인은 어디서 해?")
    })

    it("without taking the focus from somewhere else", async () => {
        await type(DRAFT)
        const elsewhere = button(GUIDE.title)
        elsewhere.focus()
        const old = box()
        await poll(RENAMED)
        expect([page.contains(old), page.activeElement === elsewhere]).toEqual([false, true])
    })
})

describe("nothing is replaced while the names stay", () => {
    it.each<[string, TrainerLink[]]>([
        ["nothing changed", [{ ...A }, { ...B }]],
        ["the order changed", [B, A]],
        ["someone joined", [link("link-c", "새벽", "2026-12-29T00:30:00.000Z"), A, B]],
    ])("through checks where %s: same input, focus, words, undo and composition", async (_name, answer) => {
        const input = box()
        input.focus()
        await type("하늘 이번 달")
        await compose(input, "하늘 이번 달 우")
        await poll(answer)
        await poll(answer)
        await act(async () => fakeWindow.emit("focus"))
        await settle()
        expect([box() === input, page.activeElement === input, input.value]).toEqual([true, true, "하늘 이번 달 우"])
        await compose(input, "하늘 이번 달 운")
        await endComposition(input, "하늘 이번 달 운")
        expect([box().value, button(SEND).disabled]).toEqual(["하늘 이번 달 운", false])
        await undo()
        expect(box().value).toBe("하늘 이번 달")
    })

    it("through typing and parent renders", async () => {
        const input = box()
        input.focus()
        for (const words of ["하", "하늘", DRAFT]) {
            await type(words)
            await render(h(HelpClient))
            expect([box() === input, page.activeElement === input, input.value]).toEqual([true, true, words])
        }
    })

    it("and no key is intercepted for the whole page", async () => {
        await type(DRAFT)
        await poll(RENAMED)
        const global = [...page.listeners, ...page.body.listeners, ...fakeWindow.listeners].map((item) => item.type)
        expect(global.filter((name) => /^(key|beforeinput|input|composition)/.test(name))).toEqual([])
    })
})

/* ---------- a DOM just large enough for React, as in trainer-draft-boundary.test.ts ---------- */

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
    type = "text"
    value = ""
    defaultValue = ""
    style = {}
    /**
     * The model of the native undo history: every text the USER entered here. A script that sets `value` does not touch
     * it, as reported from Chrome, and it lives and dies with the element.
     */
    entered: string[] = [""]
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

const localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
}
const page = new FakeDocument()
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location: { protocol: "http:", hash: "", reload: () => {} },
    localStorage,
    sessionStorage: localStorage,
    HTMLIFrameElement: class {},
})
page.defaultView = fakeWindow

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null

beforeAll(async () => {
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", localStorage)
    vi.stubGlobal("sessionStorage", localStorage)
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

const walk = (node: FakeNode): FakeElement[] => node.childNodes.flatMap((child) => (child instanceof FakeElement ? [child, ...walk(child)] : []))
const onPage = () => page.body.textContent + walk(page.body).map((el) => `${el.value}\n${el.defaultValue}`).join("\n")
const chat = () => walk(page.body).find((el) => el.getAttribute("role") === "log")!.textContent
const buttons = () => walk(page.body).filter((el) => el.tagName === "BUTTON")

function only(found: FakeElement[], what: string): FakeElement {
    if (found.length !== 1) throw new Error(`${found.length} of ${what} among: ${buttons().map((el) => el.textContent).join(" | ")}`)
    return found[0]
}
const button = (name: string) => only(buttons().filter((el) => el.textContent === name), name)
const box = () => only(walk(page.body).filter((el) => el.tagName === "TEXTAREA"), "question box")

/** From the target up, as the DOM does: an element that left the page no longer reaches React's root. */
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
}

async function press(name: string) {
    const el = button(name)
    if (el.disabled) throw new Error(`"${name}" is disabled`)
    await act(async () => {
        dispatch(el, "click")
        if (el.getAttribute("type") !== "submit") return
        let form: FakeNode | null = el
        while (form && form.nodeName !== "FORM") form = form.parentNode
        if (form) dispatch(form, "submit")
    })
    await settle()
}

async function type(value: string) {
    const el = box()
    await act(async () => {
        el.entered.push(value)
        el.value = value
        dispatch(el, "input")
    })
}

/** Ctrl+Z in the focused input: back to the last text the user entered that is not the one shown. */
async function undo() {
    const el = page.activeElement
    if (el.tagName !== "TEXTAREA") throw new Error("the question box has not the focus")
    while (el.entered.at(-1) === el.value) el.entered.pop()
    const back = el.entered.at(-1)
    if (back === undefined) return
    await act(async () => {
        el.value = back
        dispatch(el, "input", { inputType: "historyUndo" })
    })
}

/** One step of an IME. It keeps writing to the element it started in, wherever that element is now. */
async function compose(el: FakeElement, value: string) {
    await act(async () => {
        dispatch(el, "compositionupdate", { data: value })
        el.value = value
        dispatch(el, "input", { isComposing: true })
    })
}

async function endComposition(el: FakeElement, value: string) {
    await act(async () => {
        dispatch(el, "compositionend", { data: value })
        el.entered.push(value)
        el.value = value
        dispatch(el, "input", { isComposing: false })
    })
}

async function tab(visibilityState: "visible" | "hidden") {
    page.visibilityState = visibilityState
    await act(async () => page.emit("visibilitychange"))
    await settle()
}
