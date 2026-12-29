import { act, type ReactElement } from "react"
import { CanceledError, type InternalAxiosRequestConfig } from "axios"
import { vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import { getKstToday } from "@/utils/date"

/*
 * Runs whole pages with the real axios instance (its AI gate included) and React DOM. Only the network adapter and the
 * health `fetch` are replaced, and a request without an answer here fails, so nothing leaves the process.
 */

export const ME = "me@example.invalid"
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
export const TOKEN = `${encode({ alg: "none" })}.${encode({ sub: ME, auth: "ROLE_USER" })}.sig`

/* ---------- a server ---------- */

type Answer = (config: InternalAxiosRequestConfig) => unknown

export const BUDGET = "get /api/trainer/ai-budget/me"
export const READINESS = "get /api/v1/ai/readiness"
export const server: Record<string, Answer> = {}
/** Every request, as "post /api/...". */
export const sent: InternalAxiosRequestConfig[] = []
const keyOf = (config: InternalAxiosRequestConfig) => `${config.method} ${config.url?.split("?")[0]}`
export const countOf = (key: string) => sent.filter((config) => keyOf(config) === key).length
export const bodiesOf = (key: string) => sent.filter((config) => keyOf(config) === key).map((config) => JSON.parse(config.data as string) as unknown)

export const status = (code: number, data: object = {}) => Object.assign(new Error(`http ${code}`), { isAxiosError: true, response: { status: code, data } })
export const timeout = () => Object.assign(new Error("timeout of 90000ms exceeded"), { isAxiosError: true, code: "ECONNABORTED", request: {} })

/** Answers one after the other; the last one stays. An Error is thrown. */
export function inTurn(...answers: unknown[]): Answer {
    let turn = 0
    return () => {
        const answer = answers[Math.min(turn++, answers.length - 1)]
        if (answer instanceof Error) throw answer
        return answer
    }
}

export function held() {
    let resolve!: (value: unknown) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<unknown>((onResolve, onReject) => {
        resolve = onResolve
        reject = onReject
    })
    return { answer: () => promise, resolve, reject }
}

const DAILY = { ROUTINE: 5, DIET: 10, WORKOUT: 15, SUPPLEMENT: 10 }

/** What the server says is left. `used` counts up only when a test says so. */
export const allowance = (used = 0) => ({
    approved: true,
    enabled: true,
    dayKst: getKstToday(),
    limits: Object.entries(DAILY).map(([feature, limit]) => ({ feature, limit, used, remaining: limit - used })),
    blockReason: null,
})

/** The server's answer about the private AI host. Without features it is the one it gives for every kind of "no". */
export const readiness = (...readyFeatures: string[]) => ({ paidReady: readyFeatures.length > 0, readyFeatures })

export const health = vi.fn()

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
    type = "text"
    value = ""
    checked = false
    defaultValue = ""
    options: FakeElement[] = []
    style: Record<string, unknown> & { setProperty: () => void } = { setProperty: () => {} }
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
    /** Only `[name="value"]`. */
    querySelector(selector: string) {
        const [, name, value] = /^\[([\w-]+)="([^"]*)"\]$/.exec(selector)!
        return walk(this).find((el) => el.getAttribute(name) === value) ?? null
    }
    scrollIntoView() {}
    scrollTo() {}
    showModal() {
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
    getElementById(id: string) {
        return walk(this).find((el) => el.getAttribute("id") === id) ?? null
    }
    createElement(tag: string) {
        return new FakeElement(1, tag.toUpperCase(), this)
    }
    createElementNS(_: string, tag: string) {
        return new FakeElement(1, tag, this)
    }
    createTextNode(value: string) {
        const node = new FakeNode(3, "#text", this)
        node.nodeValue = value
        return node
    }
}

const storageOf = (map: Map<string, string>) => ({
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
})

export const local = new Map<string, string>()
export const session = new Map<string, string>()
const page = new FakeDocument()
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location: { protocol: "http:", pathname: "/test", search: "", hash: "", assign: () => {} },
    history: { length: 1 },
    localStorage: storageOf(local),
    sessionStorage: storageOf(session),
    HTMLIFrameElement: class {},
    matchMedia: () => ({ matches: false }),
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
})
page.defaultView = fakeWindow

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null

export async function installDom() {
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", fakeWindow.localStorage)
    vi.stubGlobal("sessionStorage", fakeWindow.sessionStorage)
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 0))
    vi.stubGlobal("fetch", health)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    // React DOM looks for a document while it loads, so it must come after the globals.
    const client = await import("react-dom/client")
    createRoot = client.createRoot as unknown as typeof createRoot
}

/** Signed in, AI allowed and healthy, and no page data yet. */
export function resetServer() {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://backend.example.invalid")
    vi.spyOn(console, "error").mockImplementation(() => {})
    local.clear()
    session.clear()
    local.set("auth-storage", JSON.stringify({ state: { token: TOKEN } }))
    sent.length = 0
    for (const key of Object.keys(server)) delete server[key]
    server["get /api/trainer/me"] = () => ({ role: "MEMBER", applicationStatus: "NONE" })
    server[BUDGET] = () => allowance()
    server[READINESS] = () => readiness(...Object.keys(DAILY))
    health.mockReset().mockImplementation(async () => ({ ok: true, json: async () => ({ ai: "up", llm: "up" }) }))
    AxiosController.defaults.adapter = async (config) => {
        sent.push(config)
        const answer = server[keyOf(config)]
        if (!answer) throw new Error(`no answer for ${keyOf(config)}`)
        const signal = config.signal as AbortSignal | undefined
        const aborted = new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new CanceledError())))
        const data = await Promise.race([Promise.resolve().then(() => answer(config)), aborted])
        return { data, status: 200, statusText: "", headers: {}, config }
    }
}

/* ---------- a user ---------- */

const walk = (node: FakeNode): FakeElement[] => node.childNodes.flatMap((child) => (child instanceof FakeElement ? [child, ...walk(child)] : []))

/** A closed dialog stays in the DOM, but nobody sees it. */
const isHidden = (el: FakeNode): boolean => {
    for (let node: FakeNode | null = el; node; node = node.parentNode) {
        if (node.nodeName === "DIALOG" && (node as FakeElement).getAttribute("open") === null) return true
    }
    return false
}
const visibleText = (node: FakeNode): string => {
    if (node.nodeName === "DIALOG" && (node as FakeElement).getAttribute("open") === null) return ""
    return node.nodeValue ?? node.childNodes.map(visibleText).join("")
}

export const text = () => visibleText(page.body)
const nameOf = (el: FakeElement) => el.getAttribute("aria-label") ?? el.textContent
export const buttons = (name: string) => walk(page.body).filter((el) => el.nodeName === "BUTTON" && nameOf(el) === name && !isHidden(el))

export function button(name: string): FakeElement {
    const found = buttons(name)
    if (found.length !== 1) throw new Error(`${found.length} buttons "${name}" on: ${text()}`)
    return found[0]
}

export const settle = () =>
    act(async () => {
        // Timers for the budget's delayed first load, immediates for everything that only waits for promises.
        for (let round = 0; round < 3; round++) {
            await new Promise((resolve) => setTimeout(resolve, 0))
            for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve))
        }
    })

export async function render(element: ReactElement) {
    await act(async () => root!.render(element))
    await settle()
}

export async function mount(element: ReactElement) {
    const container = page.createElement("div")
    page.body.appendChild(container)
    root = createRoot(container as unknown as Element)
    await render(element)
}

export async function unmount() {
    if (!root) return
    await act(async () => root!.unmount())
    root = null
    page.body.textContent = ""
    page.focused = null
}

function dispatch(target: FakeNode, type: string, init: object = {}) {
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
        preventDefault: () => {},
        stopPropagation: () => void (stopped = true),
        ...init,
    }
    const visit = (nodes: FakeNode[], capture: boolean) => {
        for (const node of nodes) for (const item of [...node.listeners]) if (!stopped && item.type === type && item.capture === capture) item.run(event)
    }
    visit([...path].reverse(), true)
    visit(path, false)
}

/** Back to this tab, which makes the page refresh its counts. */
export async function showTab() {
    await act(async () => dispatch(page, "visibilitychange"))
    await settle()
}

/** `times` presses land before React can render in between, like a double tap. */
export async function press(name: string, times = 1) {
    const el = button(name)
    if (el.disabled) throw new Error(`"${name}" is disabled on: ${text()}`)
    await act(async () => {
        for (let i = 0; i < times; i++) dispatch(el, "click")
    })
    await settle()
}

/** Presses a submit button. A browser tells the form around it, not the button. */
export async function submit(name?: string, times = 1) {
    if (name === undefined) return submitSingleForm()
    const el = button(name)
    if (el.disabled) throw new Error(`"${name}" is disabled on: ${text()}`)
    let form: FakeNode | null = el
    while (form && form.nodeName !== "FORM") form = form.parentNode
    if (!form) throw new Error(`"${name}" is in no form`)
    await act(async () => {
        for (let i = 0; i < times; i++) dispatch(form, "submit")
    })
    await settle()
}

/** Ticks the one box whose label contains `label`, or takes the tick away. */
export async function tick(label: string, checked = true) {
    const found = walk(page.body).filter((el) => el.nodeName === "LABEL" && el.textContent.includes(label))
    const box = found.length === 1 ? walk(found[0]).find((el) => el.type === "checkbox") : undefined
    if (!box || box.disabled) throw new Error(`no box "${label}" on: ${text()}`)
    await act(async () => {
        box.checked = checked
        dispatch(box, "click")
    })
    await settle()
}

export async function type(id: string, value: string) {
    const el = page.getElementById(id)
    if (!el || el.disabled) throw new Error(`cannot type into ${id} on: ${text()}`)
    await act(async () => {
        el.value = value
        dispatch(el, "input")
    })
}

/** For fields whose id React generates. */
export async function typeInto(label: string, value: string) {
    const found = walk(page.body).find((el) => el.nodeName === "LABEL" && el.textContent.startsWith(label))
    await type(found!.getAttribute("for")!, value)
}

/** A checkbox inside its label. */
export async function check(label: string, on = true) {
    const found = walk(page.body).filter((el) => el.nodeName === "LABEL" && el.textContent.startsWith(label) && !isHidden(el))
    const box = found.length === 1 ? walk(found[0]).find((el) => el.nodeName === "INPUT") : undefined
    if (!box) throw new Error(`${found.length} checkboxes "${label}" on: ${text()}`)
    await act(async () => {
        Object.assign(box, { checked: on })
        dispatch(box, "click")
    })
    await settle()
}

/** The one form on the page, as its submit button or Enter would send it. */
async function submitSingleForm() {
    const forms = walk(page.body).filter((el) => el.nodeName === "FORM")
    if (forms.length !== 1) throw new Error(`${forms.length} forms on: ${text()}`)
    await act(async () => dispatch(forms[0], "submit"))
    await settle()
}

const details = (label: string) => walk(page.body).find((el) => el.nodeName === "DETAILS" && el.textContent.startsWith(label))!
export const isUnfolded = (label: string) => details(label).getAttribute("open") !== null
export async function fold(label: string, open: boolean) {
    await act(async () => dispatch(Object.assign(details(label), { open }), "toggle"))
}

export const focusedField = () => (page.activeElement as unknown as { name?: string }).name
export const fieldValue = (id: string) => page.getElementById(id)!.value
export const valueOf = (label: string) =>
    fieldValue(walk(page.body).find((el) => el.nodeName === "LABEL" && el.textContent.startsWith(label))!.getAttribute("for")!)

export const focusedName = () => nameOf(page.activeElement)
/** For what the browser announces to the window, such as "beforeinstallprompt". */
export async function announce(type: string, event: object = {}) {
    await act(async () => fakeWindow.listeners.filter((item) => item.type === type).forEach((item) => item.run({ type, preventDefault: () => {}, ...event })))
}
