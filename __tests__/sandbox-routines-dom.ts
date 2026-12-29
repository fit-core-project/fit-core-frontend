/** A DOM just large enough for React, as in admin-owner-roles.test.ts, plus typing into a field. */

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
    appendChild<T extends FakeNode>(child: T): T {
        return this.insertBefore(child, null)
    }
    insertBefore<T extends FakeNode>(child: T, before: FakeNode | null): T {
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

export class FakeElement extends FakeNode {
    namespaceURI = "http://www.w3.org/1999/xhtml"
    style = { setProperty: () => {} }
    value = ""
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
    focus() {
        this.ownerDocument!.focused.push(this)
    }
    showModal() {}
    close() {}
}

class FakeDocument extends FakeNode {
    oninput = null
    visibilityState = "visible"
    activeElement = null
    defaultView: unknown = null
    /** Every element that was given the focus, in order. */
    focused: FakeElement[] = []
    readonly documentElement: FakeElement
    readonly body: FakeElement
    constructor() {
        super(9, "#document", null)
        this.documentElement = this.appendChild(this.createElement("html"))
        this.body = this.documentElement.appendChild(this.createElement("body"))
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

export function fakePage(localStorage: object) {
    const page = new FakeDocument()
    const fakeWindow = Object.assign(new FakeTarget(), {
        document: page,
        location: { href: "https://app.example.invalid/admin/sandbox" },
        localStorage,
        HTMLIFrameElement: class {},
    })
    page.defaultView = fakeWindow
    return { page, fakeWindow }
}

export const walk = (node: FakeNode): FakeElement[] =>
    node.childNodes.flatMap((child) => (child instanceof FakeElement ? [child, ...walk(child)] : []))

/** Runs React's listeners for one event, first down to the target and then back up. */
export function dispatch(type: string, target: FakeElement) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    const event = { type, target, bubbles: true, button: 0, timeStamp: 0, preventDefault: () => {}, stopPropagation: () => {} }
    for (const capture of [true, false]) {
        for (const node of capture ? [...path].reverse() : path) {
            for (const item of [...node.listeners]) if (item.type === type && item.capture === capture) item.run(event)
        }
    }
}
