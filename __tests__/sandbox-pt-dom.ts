/**
 * A DOM just large enough to run the real screen and the real UI kit on the real React DOM, because the offline runner
 * has none. Same approach as trainer-pt-calendar.test.ts, plus <dialog>, checkboxes and SVG. While a dialog is open only
 * its content can be found and pressed, as in a browser.
 */
import { act, type ReactElement } from "react"
import { afterAll, afterEach, beforeAll, vi } from "vitest"

type FakeEvent = Record<string, unknown> & { type: string }
type Listener = { type: string; run: (event: FakeEvent) => void; capture: boolean }

class FakeTarget {
    listeners: Listener[] = []
    addEventListener(type: string, run: Listener["run"], options?: boolean | { capture?: boolean }) {
        const capture = typeof options === "object" ? options.capture === true : options === true
        this.listeners.push({ type, run, capture })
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

export class FakeElement extends FakeNode {
    namespaceURI = "http://www.w3.org/1999/xhtml"
    value = ""
    checked = false
    type = ""
    style = { setProperty: () => {} }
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
    getBoundingClientRect() {
        return { top: 0 }
    }
    showModal() {
        if (this.getAttribute("open") !== null) throw new Error("the dialog is already open")
        this.setAttribute("open", "")
    }
    close() {
        this.removeAttribute("open")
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
        const element = new FakeElement(1, tag.toUpperCase(), this)
        if (tag === "input") element.type = "text"
        return element
    }
    createElementNS(_namespace: string, tag: string) {
        return new FakeElement(1, tag, this)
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
    location: { protocol: "http:" },
    localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
    },
    HTMLIFrameElement: class {},
})
page.defaultView = fakeWindow

export const OWNER = { accountId: "owner@example.invalid", token: "" }
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
OWNER.token = `${encode({ alg: "none" })}.${encode({ sub: OWNER.accountId })}.sig`

export const signIn = (token = OWNER.token) => void storage.set("auth-storage", JSON.stringify({ state: { token } }))

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null

/** Call once per test file. No request may leave through the browser's own means. */
export function installDom() {
    const fetchSpy = vi.fn(() => {
        throw new Error("no network in this test")
    })
    beforeAll(async () => {
        vi.stubGlobal("window", fakeWindow)
        vi.stubGlobal("document", page)
        vi.stubGlobal("localStorage", fakeWindow.localStorage)
        vi.stubGlobal("fetch", fetchSpy)
        vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
        // React DOM looks for a document while it loads, so it must come after the globals.
        const client = await import("react-dom/client")
        createRoot = client.createRoot as unknown as typeof createRoot
        signIn()
    })
    afterEach(unmount)
    afterAll(() => vi.unstubAllGlobals())
    return { fetchSpy, storage }
}

export const settle = () =>
    act(async () => {
        for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve))
    })

export async function mount(element: ReactElement) {
    await unmount()
    const container = page.createElement("div")
    page.body.appendChild(container)
    root = createRoot(container as unknown as Element)
    await act(async () => root!.render(element))
    await settle()
}

export async function unmount() {
    if (!root) return
    await act(async () => root!.unmount())
    root = null
    page.body.textContent = ""
}

/** A closed dialog, or a tab that is not chosen: in the page, but out of reach. */
const isClosed = (node: FakeNode) =>
    node instanceof FakeElement &&
    ((node.tagName === "DIALOG" && node.getAttribute("open") === null) || node.getAttribute("inert") !== null)

const walk = (node: FakeNode): FakeElement[] =>
    node.childNodes.flatMap((child) => (child instanceof FakeElement && !isClosed(child) ? [child, ...walk(child)] : []))

const visibleText = (node: FakeNode): string =>
    node.nodeValue ?? node.childNodes.map((child) => (isClosed(child) ? "" : visibleText(child))).join(" ")

const tidy = (text: string) => text.replace(/\s+/g, " ").trim()

const openDialog = () => walk(page.body).find((el) => el.tagName === "DIALOG")

export const screen = () => tidy(visibleText(page.body))
export const dialog = () => {
    const open = openDialog()
    return open ? tidy(visibleText(open)) : null
}
/** Empty when nothing has focus: the body would answer with the whole screen. */
export const focused = () => (page.activeElement === page.body ? "" : tidy(page.activeElement.textContent))
export const all = (tag: string) => walk(page.body).filter((el) => el.tagName === tag)

function nameOf(el: FakeElement): string {
    const own = el.getAttribute("aria-label")
    if (own !== null) return own
    if (el.tagName !== "INPUT") return tidy(el.textContent)
    const id = el.getAttribute("id")
    const label = all("LABEL").find((item) => (id !== null && item.getAttribute("for") === id) || item.contains(el))
    return tidy(label?.textContent ?? "")
}

const reachable = (tag: string) => walk(openDialog() ?? page.body).filter((el) => el.tagName === tag)
export const names = (tag = "BUTTON") => reachable(tag).map(nameOf)
export const has = (name: string) => names().includes(name)

/** A name must be unique unless `nth` says which one is meant. */
function named(tag: string, name: string, nth?: number): FakeElement {
    const found = reachable(tag).filter((el) => nameOf(el) === name)
    if (nth !== undefined && found[nth]) return found[nth]
    if (found.length !== 1) throw new Error(`${found.length} ${tag} named "${name}" among: ${names(tag).join(" | ")}`)
    return found[0]
}
export const button = (name: string, nth?: number) => named("BUTTON", name, nth)
export const input = (name: string) => named("INPUT", name)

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
        for (const node of nodes)
            for (const item of [...node.listeners])
                if (!stopped && item.type === type && item.capture === capture) item.run(event)
    }
    visit([...path].reverse(), true)
    visit(path, false)
}

export function click(el: FakeElement) {
    if (el.disabled) throw new Error(`"${nameOf(el)}" is disabled`)
    dispatch(el, "click")
    if (el.getAttribute("type") !== "submit") return
    let form: FakeNode | null = el
    while (form && form.nodeName !== "FORM") form = form.parentNode
    if (form) dispatch(form, "submit")
}

export async function press(name: string, nth?: number) {
    const el = button(name, nth)
    await act(async () => click(el))
    await settle()
}

export async function type(label: string, value: string) {
    const el = input(label)
    await act(async () => {
        el.value = value
        dispatch(el, "input")
    })
    await settle()
}

/** Types into the only textarea on the screen. */
export async function write(value: string) {
    const [el, ...others] = all("TEXTAREA")
    if (!el || others.length > 0) throw new Error(`${others.length + (el ? 1 : 0)} textareas`)
    await act(async () => {
        el.value = value
        dispatch(el, "input")
    })
    await settle()
}

export async function check(label: string) {
    const el = input(label)
    if (el.disabled) throw new Error(`"${label}" is disabled`)
    await act(async () => {
        el.checked = !el.checked
        dispatch(el, "click")
    })
    await settle()
}
