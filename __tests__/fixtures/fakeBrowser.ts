import { act, type ReactElement } from "react"
import { vi } from "vitest"

/*
 * A browser just large enough for React and the native <dialog>, after trainer-draft-boundary.test.ts. What is inside a
 * closed dialog counts as not on the page. Call openBrowser() before importing a page: React DOM and the persisted stores
 * look for the browser while they load.
 */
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
        this.childNodes.splice(this.childNodes.indexOf(child), 1)
        child.parentNode = null
        return child
    }
    contains(node: FakeNode | null): boolean {
        return node !== null && (node === this || this.contains(node.parentNode))
    }
}

export class FakeElement extends FakeNode {
    namespaceURI = "http://www.w3.org/1999/xhtml"
    type = "text"
    value = ""
    defaultValue = ""
    style: Record<string, unknown> = { setProperty: () => {} }
    /** Only a <dialog> is ever opened. */
    open = false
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
    setAttributeNS(_namespace: string, name: string, value: unknown) {
        this.setAttribute(name, value)
    }
    removeAttribute(name: string) {
        this.attributes.delete(name.toLowerCase())
    }
    getAttribute(name: string) {
        return this.attributes.get(name.toLowerCase()) ?? null
    }
    focus() {}
    showModal() {
        this.open = true
    }
    close() {
        this.open = false
    }
}

class FakeDocument extends FakeNode {
    oninput = null
    visibilityState = "visible"
    cookie = ""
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
    get activeElement() {
        return this.body
    }
    getElementById() {
        return null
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

class FakeStorage {
    data = new Map<string, string>()
    get length() {
        return this.data.size
    }
    key = (index: number) => [...this.data.keys()][index] ?? null
    getItem = (key: string) => this.data.get(key) ?? null
    setItem = (key: string, value: string) => void this.data.set(key, value)
    removeItem = (key: string) => void this.data.delete(key)
}

const page = new FakeDocument()
export const storage = new FakeStorage()
export const location = { pathname: "/", search: "", hash: "", protocol: "http:", reload: () => {} }
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location,
    localStorage: storage,
    sessionStorage: new FakeStorage(),
    HTMLIFrameElement: class {},
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
})
page.defaultView = fakeWindow

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null

export async function openBrowser() {
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", storage)
    vi.stubGlobal("sessionStorage", fakeWindow.sessionStorage)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    createRoot = (await import("react-dom/client")).createRoot as unknown as typeof createRoot
}

export const settle = () =>
    act(async () => {
        for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve))
    })

export async function render(element: ReactElement) {
    root ??= createRoot(page.body.appendChild(page.createElement("div")) as unknown as Element)
    await act(async () => root!.render(element))
    await settle()
}

/** For a router that is called inside an event: React is flushed by whoever caused the event. */
export const rerender = (element: ReactElement) => root?.render(element)

export async function closePage() {
    await act(async () => root?.unmount())
    root = null
    page.body.textContent = ""
}

const shown = (node: FakeNode): FakeNode[] =>
    node.childNodes.filter((child) => child.nodeName !== "DIALOG" || (child as FakeElement).open).flatMap((child) => [child, ...shown(child)])

/** The words on the page. */
export const text = () =>
    shown(page.body)
        .map((node) => node.nodeValue ?? "")
        .join("")

const nameOf = (el: FakeElement) => el.getAttribute("aria-label") ?? el.textContent
/** What can be used: an open dialog makes the rest of the page inert. */
const usable = () => shown(shown(page.body).findLast((node) => node.nodeName === "DIALOG") ?? page.body)
export const buttons = () => usable().filter((node): node is FakeElement => node.nodeName === "BUTTON")

/** The one button with this name, or whose name starts with it when it ends in "…". */
export function button(name: string): FakeElement {
    const start = name.endsWith("…") ? name.slice(0, -1) : null
    const found = buttons().filter((el) => (start === null ? nameOf(el) === name : nameOf(el).startsWith(start)))
    if (found.length !== 1) throw new Error(`${found.length} × "${name}" among: ${buttons().map(nameOf).join(" | ")}`)
    return found[0]
}

export const isPressed = (name: string) => button(name).getAttribute("aria-pressed") === "true"

function dispatch(target: FakeNode, type: string) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    const event: FakeEvent = { type, target, bubbles: true, button: 0, timeStamp: 0, preventDefault: () => {}, stopPropagation: () => {} }
    const visit = (nodes: FakeNode[], capture: boolean) => {
        for (const node of nodes) for (const item of [...node.listeners]) if (item.type === type && item.capture === capture) item.run(event)
    }
    visit([...path].reverse(), true)
    visit(path, false)
}

export async function press(name: string) {
    const el = button(name)
    if (el.disabled) throw new Error(`"${name}" is disabled`)
    await act(async () => {
        dispatch(el, "click")
        if (el.getAttribute("type") !== "submit" && el.type !== "submit") return
        let form: FakeNode | null = el
        while (form && form.nodeName !== "FORM") form = form.parentNode
        if (form) dispatch(form, "submit")
    })
    await settle()
}

/** Types into the only text field on the page. */
export async function type(value: string) {
    const [field, ...others] = usable().filter((node): node is FakeElement => node.nodeName === "INPUT")
    if (!field || others.length > 0) throw new Error(`${others.length + (field ? 1 : 0)} text fields`)
    await act(async () => {
        field.value = value
        dispatch(field, "input")
    })
}
