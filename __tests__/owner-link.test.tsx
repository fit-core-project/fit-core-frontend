import { act, Fragment, StrictMode, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios"
import type { OwnerLinkOptions } from "@/app/my/profile/ownerLink/OwnerLinkBoundary"

/*
 * The account link in a page: real component, axios instance with its interceptors, auth store, route guard and React DOM.
 * Only the network adapter, the router and the toast are replaced, so nothing leaves the process. All data is synthetic.
 */
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), pathname: "/my" }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("next/link", () => ({
    default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}))
vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => nav.pathname }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("@/app/components/RoleMenu", () => ({ default: () => null }))
vi.mock("@/app/my/profile/AnalysisConsentLink", () => ({ default: () => null }))

const ME = "owner@example.invalid"
const OTHER = "other@example.invalid"
const TICKET = "0123456789abcdef".repeat(4)
const BACKEND = "https://backend.example.invalid"
const KEY = "fitcore_owner_link"
const INTENT = "fitcore_oauth_intent"
const API = "/api/v1/auth/owner-link"
const CONFIRM = "확인했어요, 연결하기"
const UNLINK = "확인했어요, 해제하기"
const TO_LOGIN = "로그인 화면으로 가기"
const ALL = ["kakao", "naver", "google"] as const
type Provider = (typeof ALL)[number]
const NAME: Record<Provider, string> = { kakao: "카카오", naver: "네이버", google: "구글" }
/** Every first login with every other provider. */
const ORDERS = ALL.flatMap((current) => ALL.filter((next) => next !== current).map((next) => [current, next] as const))
/** The text of the bare buttons below, when the boundary itself says nothing. */
const SILENT = ALL.map((provider) => `${provider}unlink ${provider}`).join("")

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (sub: string, extra: object = {}) => `${encode({ alg: "none" })}.${encode({ sub, auth: "ROLE_USER", ...extra })}.sig`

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
    remove() {
        this.parentNode?.removeChild(this)
    }
    contains(node: FakeNode | null): boolean {
        for (let current = node; current; current = current.parentNode) if (current === this) return true
        return false
    }
}

class FakeElement extends FakeNode {
    namespaceURI = "http://www.w3.org/1999/xhtml"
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
    setAttributeNS(_namespace: string, name: string, value: unknown) {
        this.setAttribute(name, value)
    }
    removeAttribute(name: string) {
        this.attributes.delete(name.toLowerCase())
    }
    getAttribute(name: string) {
        return this.attributes.get(name.toLowerCase()) ?? null
    }
    get allAttributes() {
        return [...this.attributes.values()]
    }
    focus() {
        this.ownerDocument!.focused = this
    }
}

type Submission = { method: string; action: string; enctype: string; target: string; body: string; attached: boolean }
let submissions: Submission[] = []
class FakeForm extends FakeElement {
    method = "get"
    action = ""
    enctype = ""
    target = ""
    submit() {
        const fields = this.childNodes as unknown as { name: string; value: string }[]
        const body = new URLSearchParams(fields.map(({ name, value }) => [name, value])).toString()
        const { method, action, enctype, target } = this
        submissions.push({ method, action, enctype, target, body, attached: page.contains(this) })
    }
}

class FakeDocument extends FakeNode {
    oninput = null
    visibilityState = "visible"
    cookie = ""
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
    createElement(tag: string): FakeElement {
        return tag === "form" ? new FakeForm(1, "FORM", this) : new FakeElement(1, tag.toUpperCase(), this)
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
    blocked = false
    get length() {
        return this.data.size
    }
    key = (index: number) => [...this.data.keys()][index] ?? null
    getItem = (key: string) => this.data.get(key) ?? null
    setItem = (key: string, value: string) => {
        if (this.blocked) throw new Error("QuotaExceededError")
        this.data.set(key, value)
    }
    removeItem = (key: string) => void this.data.delete(key)
}

const local = new FakeStorage()
const tab = new FakeStorage()
const page = new FakeDocument()
const location = {
    href: "",
    protocol: "https:",
    assign: vi.fn(),
    replace: vi.fn(),
    reload: vi.fn(),
    get pathname() {
        return new URL(this.href).pathname
    },
    get search() {
        return new URL(this.href).search
    },
}
const history = {
    state: { __NA: true },
    replaceState: vi.fn((_state: unknown, _unused: string, url: string) => void (location.href = new URL(url, location.href).href)),
}
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    location,
    history,
    localStorage: local,
    sessionStorage: tab,
    HTMLIFrameElement: class {},
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
})
page.defaultView = fakeWindow

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null
let OwnerLinkBoundary: typeof import("@/app/my/profile/ownerLink/OwnerLinkBoundary").default
let auth: typeof import("@/store/authStore").useAuthStore
let guard: typeof import("@/components/AuthProvider")
let http: typeof import("@/lib/axios/AxiosController").default

/* ---------- a server that answers when the test says so ---------- */

type Call = { method: string; url: string; body: unknown; authorization: unknown }
type Answer = { status: number; data?: unknown } | "offline" | "hold"
let calls: Call[]
let answers: Record<string, Answer>
let held: ((answer: Answer) => void)[]

const adapter: AxiosAdapter = (config: InternalAxiosRequestConfig) =>
    new Promise((resolve, reject) => {
        const url = config.url ?? ""
        calls.push({ method: config.method ?? "", url, body: config.data, authorization: config.headers.Authorization })
        const fail = (code: string, response?: object) =>
            reject(Object.assign(new Error(`failed ${String(config.data)}`), { isAxiosError: true, code, config, response }))
        const finish = (answer: Answer) => {
            if (answer === "hold") return void held.push(finish)
            if (answer === "offline") return fail("ERR_NETWORK")
            const response = { status: answer.status, data: answer.data ?? "", statusText: "", headers: {}, config }
            if (config.validateStatus?.(answer.status)) resolve(response)
            else fail("ERR_BAD_REQUEST", response)
        }
        config.signal?.addEventListener?.("abort", () => fail("ERR_CANCELED"))
        const step = url.slice(API.length)
        if (!url.startsWith(`${API}/`) || !(step in answers)) throw new Error(`unexpected request ${config.method} ${url}`)
        finish(answers[step])
    })

const posts = (step: string) => calls.filter((call) => call.method === "post" && call.url.endsWith(step))
const release = async (answer: Answer) => {
    const [next] = held.splice(0, 1)
    await act(async () => next(answer))
    await settle()
}

/* ---------- page helpers ---------- */

const settle = () =>
    act(async () => {
        for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve))
    })
const wait = async (ms: number) => {
    await act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
    await settle()
}
const walk = (node: FakeNode): FakeElement[] => node.childNodes.flatMap((child) => (child instanceof FakeElement ? [child, ...walk(child)] : []))
const text = () => page.body.textContent
const buttons = () => walk(page.body).filter((el) => el.tagName === "BUTTON")
const button = (name: string) => {
    const found = buttons().filter((el) => el.textContent === name)
    if (found.length !== 1) throw new Error(`${found.length} of ${name} among: ${buttons().map((el) => el.textContent).join(" | ")}`)
    return found[0]
}
/** From the target up, as the DOM does. */
function click(target: FakeNode) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    const event: FakeEvent = { type: "click", target, bubbles: true, button: 0, timeStamp: 0, preventDefault: () => {}, stopPropagation: () => {} }
    const visit = (nodes: FakeNode[], capture: boolean) => {
        for (const node of nodes) for (const item of [...node.listeners]) if (item.type === "click" && item.capture === capture) item.run(event)
    }
    visit([...path].reverse(), true)
    visit(path, false)
}
async function press(name: string) {
    const el = button(name)
    if (el.disabled) throw new Error(`"${name}" is disabled`)
    await act(async () => click(el))
    await settle()
}

let options: OwnerLinkOptions
/** Bare buttons that ignore `state` and `busy` on purpose: the two functions alone must be safe. */
const profile = (given: OwnerLinkOptions) => {
    options = given
    return (
        <>
            {given.links.map(({ provider }) => (
                <Fragment key={provider}>
                    <button onClick={() => given.startOwnerLink(provider)}>{provider}</button>
                    <button onClick={() => given.askUnlink(provider)}>{`unlink ${provider}`}</button>
                </Fragment>
            ))}
        </>
    )
}
const states = () => options.links.map(({ state }) => state)
const UNKNOWN = ["unknown", "unknown", "unknown"]
/** The server's answer to GET /providers. */
const status = (linked: readonly string[], current: string | null = linked[0] ?? null): Answer => ({
    status: 200,
    data: { providers: ALL.filter((provider) => !linked.includes(provider)), currentProvider: current, linkedProviders: linked },
})
const pressAll = async () => {
    for (const provider of ALL) {
        await press(provider)
        await press(`unlink ${provider}`)
    }
}
const changes = () => calls.filter((call) => call.method !== "get")

async function open(element: ReactElement = <OwnerLinkBoundary>{profile}</OwnerLinkBoundary>) {
    const container = page.createElement("div")
    page.body.appendChild(container)
    root = createRoot(container as unknown as Element)
    await act(async () => root!.render(element))
    await settle()
}
const close = async () => {
    await act(async () => root?.unmount())
    root = null
    page.body.textContent = ""
}
const pending = () => JSON.parse(tab.getItem(KEY) ?? "null")
const keep = (accountId = ME, provider: unknown = "google") => tab.setItem(KEY, JSON.stringify({ accountId, ticket: TICKET, provider }))
const signIn = (token: string) =>
    act(async () => {
        auth.getState().setToken(token)
        auth.getState().setIsLoading(false)
    })
/** Another tab signs in: this tab still shows the old account until the storage event arrives. */
const storeToken = (token: string | null) => local.setItem("auth-storage", JSON.stringify({ state: { token }, version: 0 }))

let logs: { mock: { calls: unknown[][] } }[]

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", `${BACKEND}/`)
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", local)
    vi.stubGlobal("sessionStorage", tab)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    // React DOM and the persisted store look for the browser while they load, so they come after the globals.
    createRoot = (await import("react-dom/client")).createRoot as unknown as typeof createRoot
    auth = (await import("@/store/authStore")).useAuthStore
    guard = await import("@/components/AuthProvider")
    http = (await import("@/lib/axios/AxiosController")).default
    OwnerLinkBoundary = (await import("@/app/my/profile/ownerLink/OwnerLinkBoundary")).default
    http.defaults.adapter = adapter
})
afterAll(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    for (const mock of [nav.replace, nav.push, toast.success, toast.error]) mock.mockClear()
    for (const mock of [location.assign, location.replace, location.reload, history.replaceState]) mock.mockClear()
    local.data.clear()
    tab.data.clear()
    tab.blocked = false
    location.href = "https://app.example.invalid/my"
    calls = []
    held = []
    submissions = []
    answers = {
        "/providers": status(["kakao"]),
        ...Object.fromEntries(
            ALL.flatMap((provider): [string, Answer][] => [
                [`/${provider}/start`, { status: 200, data: { ticket: TICKET } }],
                [`/${provider}/confirm`, { status: 204 }],
                [`/${provider}`, { status: 204 }],
            ]),
        ),
    }
    logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
    await signIn(tokenFor(ME))
})

afterEach(async () => {
    // Whatever happened, the ticket stays out of the page, the address, the history, long-lived storage and the console.
    const visible = [text(), ...walk(page.body).flatMap((el) => el.allAttributes)].join("\n")
    const elsewhere = JSON.stringify([
        visible,
        location.href,
        history.replaceState.mock.calls,
        location.assign.mock.calls,
        location.replace.mock.calls,
        nav.replace.mock.calls,
        toast.success.mock.calls,
        toast.error.mock.calls,
        [...local.data],
        calls.map((call) => call.url),
        submissions.map((form) => form.action),
    ])
    expect(elsewhere).not.toContain(TICKET)
    expect(elsewhere).not.toContain(encodeURIComponent(TICKET))
    for (const log of logs) expect(log.mock.calls).toEqual([])
    expect(walk(page.body).some((el) => el.tagName === "FORM")).toBe(false)
    await close()
    vi.useRealTimers()
})

describe("who may use it", () => {
    it("asks the server once and hands over exactly its status", async () => {
        answers["/providers"] = status(["google", "kakao"])
        await open()
        expect(calls).toEqual([{ method: "get", url: `${API}/providers`, body: undefined, authorization: `Bearer ${tokenFor(ME)}` }])
        expect(states()).toEqual(["linked", "available", "current"])
        expect(options.busy).toBe(false)
        expect(text()).toContain("네이버 버튼을 누르면")
        for (const fact of ["직접 로그인", "빈 계정", "이메일이 같다고 자동으로 연결하지 않아요", "5분이 지났다면 다시 로그인"]) {
            expect(text()).toContain(fact)
        }
    })

    it("has nothing to say once all three are linked", async () => {
        answers["/providers"] = status(ALL)
        await open()
        expect(states()).toEqual(["current", "linked", "linked"])
        expect(text()).toBe(SILENT)
    })

    it.each(["ROLE_USER", "ROLE_TRAINER", "ROLE_ADMIN"])("gives %s the same, and leaves the role alone", async (role) => {
        const token = tokenFor(ME, { auth: role })
        await signIn(token)
        await open()
        expect(states()).toEqual(["current", "available", "available"])
        await press("naver")
        expect(submissions).toHaveLength(1)
        expect(auth.getState()).toMatchObject({ token, user: { role } })
    })

    it.each<[string, string[], string | null, string[]]>([
        ["the only login", ["naver"], "naver", ["available", "current", "available"]],
        ["the only one, with this login unknown", ["naver"], null, ["available", "only", "available"]],
        ["the only one, listed twice", ["naver", "naver"], null, ["available", "only", "available"]],
        ["two, with this login unknown", ["naver", "google"], null, ["available", "locked", "locked"]],
        ["two, with this login unlinked meanwhile", ["naver", "google"], "kakao", ["available", "locked", "locked"]],
    ])("offers no unlink for %s", async (_name, linked, current, expected) => {
        answers["/providers"] = status(linked, current)
        await open()
        expect(states()).toEqual(expected)
        for (const provider of ALL) await press(`unlink ${provider}`)
        expect(text()).not.toContain(UNLINK)
        expect(changes()).toEqual([])
        expect(text().includes("지금 어떤 방법으로 로그인했는지 확인할 수 없어요")).toBe(!linked.includes(current ?? ""))
    })

    it("offers nothing for a provider the server does not mention", async () => {
        answers["/providers"] = { status: 200, data: { providers: ["google"], currentProvider: "kakao", linkedProviders: ["kakao"] } }
        await open()
        expect(states()).toEqual(["current", "unknown", "available"])
        await press("naver")
        await press("unlink naver")
        expect(changes()).toEqual([])
    })

    it.each<[string, Answer]>([
        ["offline", "offline"],
        ["403", { status: 403 }],
        ["404", { status: 404 }],
        ["500", { status: 500 }],
        ["an HTML page", { status: 200, data: "<html></html>" }],
        ["an unknown provider", { status: 200, data: { providers: ["GOOGLE"], currentProvider: "kakao", linkedProviders: ["kakao"] } }],
        ["an unknown linked provider", status(["kakao", "demo"])],
        ["an unknown current provider", status(["kakao"], "demo")],
        ["the old answer without the linked ones", { status: 200, data: { providers: ["google"] } }],
        ["no current provider field", { status: 200, data: { providers: ["google"], linkedProviders: ["kakao", "naver"] } }],
        ["a provider both linked and not", { status: 200, data: { providers: ["naver"], currentProvider: "kakao", linkedProviders: ["kakao", "naver"] } }],
        ["no list", { status: 200, data: {} }],
    ])("blocks everything while the answer is unusable (%s) and recovers on retry", async (_name, answer) => {
        answers["/providers"] = answer
        await open()
        expect([states(), options.busy]).toEqual([UNKNOWN, true])
        await pressAll()
        expect(changes()).toEqual([])
        expect(text()).toContain("소셜 계정 연결 상태를 확인하지 못했어요")

        answers["/providers"] = "hold"
        await press("다시 확인")
        expect(button("다시 확인").disabled).toBe(true)
        expect([states(), options.busy]).toEqual([UNKNOWN, true])
        await release(status(["kakao", "naver"]))
        expect([states(), options.busy]).toEqual([["current", "linked", "available"], false])
        expect(text()).not.toContain("다시 확인")
    })

    it("blocks everything until the first answer", async () => {
        answers["/providers"] = "hold"
        await open()
        await pressAll()
        expect(calls).toHaveLength(1)
        expect([states(), options.busy]).toEqual([UNKNOWN, true])
    })

    it.each<[string, () => void | Promise<void>]>([
        ["a left-over demo mode", () => local.setItem("fitcore_demo_mode", "true")],
        ["a left-over demo token", () => act(async () => auth.setState({ token: tokenFor(ME, { demo: true }) }))],
        ["nobody signed in", () => act(async () => auth.getState().logout())],
        ["another account in another tab", () => storeToken(tokenFor(OTHER))],
        ["a login that is still loading", () => act(async () => auth.getState().setIsLoading(true))],
    ])("asks and offers nothing with %s", async (_name, arrange) => {
        location.href += "?ownerLink=verified"
        keep(OTHER)
        await arrange()
        await open()
        await pressAll()
        expect(calls).toEqual([])
        expect([states(), options.busy]).toEqual([UNKNOWN, true])
        expect(text()).toBe(SILENT)
    })

    it("renders on a server without a browser", () => {
        vi.stubGlobal("window", undefined)
        try {
            expect(renderToStaticMarkup(<OwnerLinkBoundary>{profile}</OwnerLinkBoundary>)).toContain("naver")
        } finally {
            vi.stubGlobal("window", fakeWindow)
        }
        expect(options.busy).toBe(true)
    })
})

describe("leaving for the provider", () => {
    it.each(ORDERS)("signed in with %s, links %s: keeps three facts in this tab and posts the ticket as a form field", async (current, provider) => {
        answers["/providers"] = status([current])
        // Left over from a login that was not finished. It would let the OAuth callback switch accounts.
        tab.setItem(INTENT, "login")
        await open()
        await press(provider)
        // Asking for a ticket and leaving is all: nothing is confirmed before the user is back and says so.
        expect(changes()).toEqual([
            { method: "post", url: `${API}/${provider}/start`, body: undefined, authorization: `Bearer ${tokenFor(ME)}` },
        ])
        expect(pending()).toEqual({ accountId: ME, ticket: TICKET, provider })
        expect(tab.getItem(INTENT)).toBe("link")
        expect(submissions).toEqual([
            {
                method: "post",
                action: `${BACKEND}${API}/open`,
                enctype: "application/x-www-form-urlencoded",
                target: "_top",
                body: new URLSearchParams({ ticket: TICKET }).toString(),
                attached: true,
            },
        ])
        expect(options.busy).toBe(true)
        expect(text()).toContain(`${NAME[provider]} 확인 화면으로 이동하고 있어요`)
        expect(location.assign).not.toHaveBeenCalled()
        expect(auth.getState().token).toBe(tokenFor(ME))
    })

    it("does nothing for a provider that is linked already", async () => {
        answers["/providers"] = status(["kakao", "google"])
        await open()
        await press("kakao")
        await press("google")
        expect(changes()).toEqual([])
    })

    it("sends one request for a double click, also across providers", async () => {
        answers["/google/start"] = "hold"
        await open()
        await act(async () => {
            click(button("google"))
            click(button("google"))
            click(button("naver"))
        })
        await settle()
        expect(calls.filter((call) => call.method === "post")).toHaveLength(1)
        await release({ status: 200, data: { ticket: TICKET } })
        expect(submissions).toHaveLength(1)
    })

    it.each<[string, Answer, string]>([
        ["403", { status: 403 }, "연결을 시작할 수 없어요"],
        ["403 for an old login", { status: 403, data: { code: "REAUTH_REQUIRED" } }, "다시 로그인해 주세요"],
        ["409", { status: 409 }, "이 계정은 연결할 수 없어요"],
        ["409 for the other direction", { status: 409, data: { code: "REVERSE_REQUIRED" } }, "반대 방향으로 연결해야 해요"],
        ["500", { status: 500, data: { message: TICKET } }, "연결을 시작하지 못했어요"],
        ["offline", "offline", "연결을 시작하지 못했어요"],
        ["no ticket", { status: 200, data: { ticket: " " } }, "연결을 시작하지 못했어요"],
        ["a short ticket", { status: 200, data: { ticket: TICKET.slice(1) } }, "연결을 시작하지 못했어요"],
        ["an uppercase ticket", { status: 200, data: { ticket: TICKET.toUpperCase() } }, "연결을 시작하지 못했어요"],
    ])("stays after %s and can start again", async (_name, answer, title) => {
        answers["/google/start"] = answer
        await open()
        await press("google")
        expect(text()).toContain(title)
        expect(pending()).toBeNull()
        expect(submissions).toEqual([])
        expect(auth.getState().token).toBe(tokenFor(ME))
        answers["/google/start"] = { status: 200, data: { ticket: TICKET } }
        await press("google")
        expect(submissions).toHaveLength(1)
        expect(text()).not.toContain(title)
    })

    it("does not leave when this tab cannot keep the request", async () => {
        await open()
        tab.blocked = true
        await press("google")
        expect(submissions).toEqual([])
        expect(text()).toContain("임시 저장")
        expect(options.busy).toBe(false)
    })

    it.each<[string, () => Promise<unknown> | void]>([
        ["cancelled", () => press("취소")],
        ["the profile was closed", () => close()],
        ["another tab signed in", () => storeToken(tokenFor(OTHER))],
        ["this tab signed out", () => act(async () => auth.getState().logout())],
    ])("ignores a ticket that arrives after: %s", async (_name, change) => {
        answers["/google/start"] = "hold"
        await open()
        await press("google")
        await change()
        await release({ status: 200, data: { ticket: TICKET } })
        expect(pending()).toBeNull()
        expect(submissions).toEqual([])
    })

    it("can be cancelled while the browser is still leaving", async () => {
        await open()
        await press("google")
        await press("취소")
        expect(pending()).toBeNull()
        expect(text()).toContain("연결을 취소했어요")
        expect(options.busy).toBe(false)
    })

    it("frees the page that Back restores from the provider", async () => {
        await open()
        await press("google")
        await act(async () => fakeWindow.emit("pageshow", { persisted: true }))
        await settle()
        expect(pending()).toBeNull()
        expect(options.busy).toBe(false)
        expect(text()).toContain("마치지 않은 연결 요청을 지웠어요")
        await press("naver")
        expect(submissions).toHaveLength(2)
    })
})

describe("coming back", () => {
    const arrive = async (result: string, element?: ReactElement) => {
        location.href = `https://app.example.invalid/my?tab=profile&ownerLink=${result}`
        await open(element)
    }

    it("asks first: names what to check, moves the focus and sends nothing by itself", async () => {
        keep()
        await arrive(
            "verified",
            <StrictMode>
                <OwnerLinkBoundary>{profile}</OwnerLinkBoundary>
            </StrictMode>,
        )
        await wait(60_000)
        expect(posts("confirm")).toEqual([])
        expect(text()).toContain("구글 계정을 지금 프로필에 연결할까요?")
        for (const fact of ["본인 계정", "빈 계정인지 직접 확인", "이메일이 같은지는 비교하지 않아요", "지금 로그인과 기록, 권한은 그대로"]) {
            expect(text()).toContain(fact)
        }
        const focused = page.activeElement
        expect(focused.getAttribute("role")).toBe("group")
        const title = walk(page.body).find((el) => el.getAttribute("id") === focused.getAttribute("aria-labelledby"))
        expect(title?.textContent).toContain("연결할까요?")
        expect(options.busy).toBe(true)
        // Closing the profile and opening it again asks again.
        expect(location.search).toBe("?tab=profile&ownerLink=verified")
        await close()
        await open()
        expect(button(CONFIRM).disabled).toBe(false)
    })

    /** Nothing moved the page, by any road. */
    const expectNoMove = () => {
        for (const move of [location.replace, location.assign, location.reload, nav.replace, nav.push]) expect(move).not.toHaveBeenCalled()
    }

    it.each(ORDERS)("signed in with %s, links %s on the user's click, keeps the login and loads /my again", async (current, provider) => {
        const { default: AuthProvider, ProtectedContent } = guard
        answers["/providers"] = status([current])
        const stored = local.getItem("auth-storage")
        const { user } = auth.getState()
        keep(ME, provider)
        await arrive(
            "verified",
            <StrictMode>
                <AuthProvider>
                    <ProtectedContent>
                        <OwnerLinkBoundary>{profile}</OwnerLinkBoundary>
                    </ProtectedContent>
                </AuthProvider>
            </StrictMode>,
        )
        await wait(0)
        answers[`/${provider}/confirm`] = "hold"
        await act(async () => {
            click(button(CONFIRM))
            click(button(CONFIRM))
        })
        await settle()
        expect(button("연결하는 중").disabled).toBe(true)
        expect(button("취소").disabled).toBe(true)
        await wait(20_000)
        expectNoMove()

        await release({ status: 204 })
        expect(posts("confirm")).toEqual([
            { method: "post", url: `${API}/${provider}/confirm`, body: JSON.stringify({ ticket: TICKET }), authorization: `Bearer ${tokenFor(ME)}` },
        ])
        expect(toast.success.mock.calls).toEqual([[`${NAME[provider]} 계정을 연결했어요`, { id: "owner-link" }]])
        expect(text()).toContain("로그인은 그대로 두고 프로필을 새로 불러오고 있어요")
        expect(page.activeElement.getAttribute("role")).toBe("group")
        expect(location.search).toBe("?tab=profile")
        // Nothing is left in this tab, a manual-logout mark included, and the buttons wait for the fresh list.
        expect(tab.data.size).toBe(0)
        expect(options.busy).toBe(true)
        await pressAll()
        expect(changes()).toHaveLength(1)
        expectNoMove()

        await wait(20_000)
        expect(location.replace.mock.calls).toEqual([["/my"]])
        expect(location.assign).not.toHaveBeenCalled()
        expect(nav.replace).not.toHaveBeenCalled()
        expect(auth.getState()).toMatchObject({ token: tokenFor(ME), user })
        expect(local.getItem("auth-storage")).toBe(stored)
    })

    it("offers the next provider after the page has loaded again", async () => {
        keep()
        await arrive("verified")
        await press(CONFIRM)
        await wait(2000)
        expect(location.replace).toHaveBeenCalledTimes(1)
        await close()
        location.href = "https://app.example.invalid/my"
        answers["/providers"] = status(["kakao", "google"])
        await open()
        expect([states(), options.busy]).toEqual([["current", "available", "linked"], false])
        await press("naver")
        expect(pending()).toMatchObject({ accountId: ME, provider: "naver" })
        expect(submissions).toHaveLength(1)
    })

    it.each<[string, boolean]>([
        ["before the answer", true],
        ["after the answer", false],
    ])("leaves another view alone when the profile was closed %s, and refreshes once it is open again", async (_name, early) => {
        keep()
        answers["/google/confirm"] = "hold"
        await arrive("verified")
        await press(CONFIRM)
        if (early) await close()
        await release({ status: 204 })
        if (!early) await close()
        await wait(20_000)
        expectNoMove()
        expect(toast.success).toHaveBeenCalledTimes(1)
        expect(auth.getState().token).toBe(tokenFor(ME))

        await open()
        expect(options.busy).toBe(true)
        await wait(2000)
        expect(location.replace.mock.calls).toEqual([["/my"]])
    })

    it.each<[string, () => void | Promise<void>]>([
        ["another tab signed in, not noticed yet", () => storeToken(tokenFor(OTHER))],
        [
            "another tab signed in",
            async () => {
                storeToken(tokenFor(OTHER))
                await act(async () => fakeWindow.emit("storage", { key: "auth-storage" }))
            },
        ],
        ["another tab signed out", () => storeToken(null)],
        ["this tab signed in as someone else", () => signIn(tokenFor(OTHER))],
        ["this tab signed out", () => act(async () => auth.getState().logout())],
    ])("does not load the page again when, after the link, %s", async (_name, change) => {
        keep()
        await arrive("verified")
        await press(CONFIRM)
        expect(toast.success).toHaveBeenCalledTimes(1)
        await change()
        await wait(20_000)
        expectNoMove()
    })

    it.each<[string, Answer, string]>([
        ["403", { status: 403, data: { message: TICKET } }, "이 연결 요청을 쓸 수 없어요"],
        ["403 for an old login", { status: 403, data: { code: "REAUTH_REQUIRED" } }, "다시 로그인해 주세요"],
        ["409", { status: 409 }, "이 계정은 연결할 수 없어요"],
        ["409 for two accounts with records", { status: 409, data: { code: "LINK_CONFLICT" } }, "기록은 합치거나 지우지 않았고"],
        ["409 for the other direction", { status: 409, data: { code: "REVERSE_REQUIRED" } }, "네이버로 로그인한 뒤 그 프로필에서 지금 쓰는 계정을 연결"],
        ["410", { status: 410 }, "연결하지 못했어요"],
    ])("keeps the account after %s and starts over", async (_name, answer, title) => {
        keep(ME, "naver")
        answers["/naver/confirm"] = answer
        await arrive("verified")
        await press(CONFIRM)
        expect(text()).toContain(title)
        expect(pending()).toBeNull()
        expect(location.search).toBe("?tab=profile")
        expect(auth.getState().token).toBe(tokenFor(ME))
        expect(toast.success).not.toHaveBeenCalled()
        expect(options.busy).toBe(false)
        await press("naver")
        expect(submissions).toHaveLength(1)
    })

    it.each<[string, Answer]>([
        ["offline", "offline"],
        ["500", { status: 500 }],
        ["200 instead of 204", { status: 200, data: "<html></html>" }],
    ])("does not guess after a lost answer (%s): the user may ask again", async (_name, answer) => {
        keep()
        answers["/google/confirm"] = answer
        await arrive("verified")
        await press(CONFIRM)
        expect(text()).toContain("이미 연결됐을 수도 있어요")
        expect(auth.getState().token).toBe(tokenFor(ME))
        expect(pending()).not.toBeNull()
        // The first request may have worked, so a refusal now must not read as "nothing changed".
        answers["/google/confirm"] = { status: 409 }
        await press(CONFIRM)
        expect(text()).toContain("앞선 요청이 처리됐는지 확인하지 못했어요")
        expect(text()).not.toContain("그대로예요")
        expect(pending()).toBeNull()
        expect(posts("confirm")).toHaveLength(2)
    })

    it("drops the request on cancel, without a word to the server", async () => {
        keep()
        await arrive("verified")
        await press("취소")
        expect(pending()).toBeNull()
        expect(location.search).toBe("?tab=profile")
        expect(calls.map((call) => call.method)).toEqual(["get"])
        expect(text()).toContain("연결을 취소했어요")
        expect(options.busy).toBe(false)
    })

    it.each<[string, string, () => void, string]>([
        ["another account", "verified", () => keep(OTHER), "계정이 달라요"],
        ["no request", "verified", () => {}, "연결 요청을 찾지 못했어요"],
        ["a damaged request", "verified", () => keep(ME, "../../profile"), "연결 요청을 찾지 못했어요"],
        [
            "a damaged ticket",
            "verified",
            () => tab.setItem(KEY, JSON.stringify({ accountId: ME, ticket: "short", provider: "google" })),
            "연결 요청을 찾지 못했어요",
        ],
        ["a refusal", "failed", () => keep(), "계정 확인을 마치지 못했어요"],
        ["an unknown result", "linked", () => keep(), "마치지 않은 연결 요청을 지웠어요"],
    ])("never asks with %s", async (_name, result, arrange, message) => {
        arrange()
        await arrive(result)
        expect(text()).toContain(message)
        expect(text()).not.toContain(CONFIRM)
        expect(text()).not.toContain(OTHER)
        expect(tab.data.has(KEY)).toBe(false)
        expect(location.search).toBe("?tab=profile")
        expect(posts("confirm")).toEqual([])
    })

    it("clears a request that was left halfway, without taking the focus", async () => {
        keep()
        await open()
        expect(pending()).toBeNull()
        expect(page.activeElement).toBe(page.body)
    })

    it("forgets the request when this tab signs out or another account takes over", async () => {
        keep()
        await arrive("verified")
        await act(async () => auth.getState().logout())
        expect(pending()).toBeNull()

        await close()
        await signIn(tokenFor(ME))
        keep()
        await arrive("verified")
        storeToken(tokenFor(OTHER))
        await act(async () => fakeWindow.emit("storage", { key: "auth-storage" }))
        await settle()
        expect(pending()).toBeNull()
        expect(text()).toBe(SILENT)
    })

    it.each<[string, () => Promise<unknown>]>([
        ["this tab signs out", () => act(async () => auth.getState().logout())],
        ["this tab signs in as someone else", () => signIn(tokenFor(OTHER))],
        [
            "another tab signs in as someone else",
            async () => {
                storeToken(tokenFor(OTHER))
                fakeWindow.emit("storage", { key: "auth-storage" })
            },
        ],
    ])("forgets a request kept for a closed profile when %s", async (_name, change) => {
        keep()
        await arrive("verified")
        await close()
        expect(pending()).not.toBeNull()
        await change()
        expect(tab.data.has(KEY)).toBe(false)
    })

    it("does not touch an account that took over while the confirmation was on its way", async () => {
        keep()
        answers["/google/confirm"] = "hold"
        await arrive("verified")
        await press(CONFIRM)
        storeToken(tokenFor(OTHER))
        await release({ status: 204 })
        expect(local.getItem("auth-storage")).toContain(tokenFor(OTHER))
        expect(toast.success).not.toHaveBeenCalled()
        expect(pending()).toBeNull()
        await wait(20_000)
        expectNoMove()
    })

    it("finishes a confirmation whose profile was closed, and joins it when opened again", async () => {
        keep()
        answers["/google/confirm"] = "hold"
        await arrive("verified")
        await press(CONFIRM)
        await close()
        await open()
        expect(button("연결하는 중").disabled).toBe(true)
        await release({ status: 503 })
        expect(text()).toContain("이미 연결됐을 수도 있어요")
        await press(CONFIRM)
        await close()
        await release({ status: 204 })
        expect(posts("confirm")).toHaveLength(2)
        expect(auth.getState().token).toBe(tokenFor(ME))
        expect(pending()).toBeNull()
        await open()
        await wait(2000)
        expect(location.replace.mock.calls).toEqual([["/my"]])
    })

    it("leaves an expired login to the usual handling", async () => {
        keep()
        answers["/google/confirm"] = { status: 401 }
        await arrive("verified")
        await press(CONFIRM)
        expect(auth.getState().token).toBeNull()
        expect(pending()).toBeNull()
        expect(toast.success).not.toHaveBeenCalled()
        expect(toast.error).toHaveBeenCalledTimes(1)
        // The expiry handling runs once at a time and ends with this timer.
        await wait(2000)
    })
})

describe("unlinking", () => {
    const deletes = () => calls.filter((call) => call.method === "delete")
    const reads = () => calls.filter((call) => call.method === "get")

    it.each(ORDERS)("signed in with %s, unlinks %s only after the user confirms, and keeps the login", async (current, provider) => {
        answers["/providers"] = status([current, provider])
        await open()
        const stored = local.getItem("auth-storage")
        await press(`unlink ${provider}`)
        expect(text()).toContain(`${NAME[provider]} 연결을 해제할까요?`)
        expect(text()).toContain("이 프로필의 기록, 권한은 그대로예요")
        expect(page.activeElement.getAttribute("role")).toBe("group")
        expect(options.busy).toBe(true)
        await wait(60_000)
        expect(deletes()).toEqual([])

        answers["/providers"] = status([current])
        answers[`/${provider}`] = "hold"
        await act(async () => {
            click(button(UNLINK))
            click(button(UNLINK))
        })
        await settle()
        expect(button("해제하는 중").disabled).toBe(true)
        expect(button("취소").disabled).toBe(true)
        await pressAll()
        await release({ status: 204 })
        expect(changes()).toEqual([{ method: "delete", url: `${API}/${provider}`, body: undefined, authorization: `Bearer ${tokenFor(ME)}` }])
        // The new state comes from the server, not from a guess.
        expect(reads()).toHaveLength(2)
        expect(options.links.filter(({ state }) => state === "available")).toHaveLength(2)
        expect(options.links.find((link) => link.provider === current)?.state).toBe("current")
        expect(options.busy).toBe(false)
        expect(text()).toContain("연결을 해제했어요")
        expect(toast.success.mock.calls).toEqual([[`${NAME[provider]} 연결을 해제했어요`, { id: "owner-link" }]])
        expect(local.getItem("auth-storage")).toBe(stored)
        expect(location.replace).not.toHaveBeenCalled()
    })

    it("sends nothing when the user cancels", async () => {
        answers["/providers"] = status(["kakao", "google"])
        await open()
        await press("unlink google")
        await press("취소")
        expect(calls).toHaveLength(1)
        expect(text()).toContain("연결 해제를 취소했어요")
        expect(options.busy).toBe(false)
    })

    it.each<[string, Answer, string]>([
        ["403", { status: 403 }, "연결을 해제하지 못했어요"],
        ["403 for an old login", { status: 403, data: { code: "REAUTH_REQUIRED" } }, "다시 로그인해 주세요"],
        ["409", { status: 409 }, "하나뿐인 로그인 방법은 해제할 수 없어요"],
        ["404", { status: 404 }, "아래에서 연결 상태를 확인한 뒤"],
        ["500", { status: 500 }, "이미 해제됐을 수도 있어요"],
        ["offline", "offline", "이미 해제됐을 수도 있어요"],
        ["200 instead of 204", { status: 200, data: "<html></html>" }, "이미 해제됐을 수도 있어요"],
    ])("claims no success after %s and asks the server again", async (_name, answer, message) => {
        answers["/providers"] = status(["kakao", "google"])
        answers["/google"] = answer
        await open()
        await press("unlink google")
        answers["/providers"] = "hold"
        await press(UNLINK)
        expect(text()).toContain(message)
        expect(toast.success).not.toHaveBeenCalled()
        // Until the server has answered nothing can be pressed, not even what was linked a moment ago.
        expect([states(), options.busy]).toEqual([UNKNOWN, true])
        await pressAll()
        expect(changes()).toHaveLength(1)
        await release(status(["kakao", "google"]))
        expect(states()).toEqual(["current", "available", "linked"])
        expect(auth.getState().token).toBe(tokenFor(ME))
    })

    it("stays blocked when the status cannot be read afterwards", async () => {
        answers["/providers"] = status(["kakao", "google"])
        await open()
        await press("unlink google")
        answers["/providers"] = "offline"
        await press(UNLINK)
        expect([states(), options.busy]).toEqual([UNKNOWN, true])
        expect(text()).toContain("소셜 계정 연결 상태를 확인하지 못했어요")
    })

    it("waits for an unlink on its way when the profile is opened again", async () => {
        answers["/providers"] = status(["kakao", "google"])
        answers["/google"] = "hold"
        await open()
        await press("unlink google")
        await press(UNLINK)
        await close()
        answers["/providers"] = status(["kakao"])
        await open()
        expect(reads()).toHaveLength(1)
        expect(options.busy).toBe(true)
        await release({ status: 204 })
        expect(states()).toEqual(["current", "available", "available"])
        expect(toast.success).toHaveBeenCalledTimes(1)
    })

    it("tells another account nothing about it", async () => {
        answers["/providers"] = status(["kakao", "google"])
        answers["/google"] = "hold"
        await open()
        await press("unlink google")
        await press(UNLINK)
        storeToken(tokenFor(OTHER))
        await release({ status: 204 })
        expect(toast.success).not.toHaveBeenCalled()
        expect(local.getItem("auth-storage")).toContain(tokenFor(OTHER))
        expect(reads()).toHaveLength(1)
    })

    it("sends nothing as another account that signed in while the question was open", async () => {
        answers["/providers"] = status(["kakao", "google"])
        await open()
        await press("unlink google")
        storeToken(tokenFor(OTHER))
        await press(UNLINK)
        expect(deletes()).toEqual([])
    })

    it("leaves a revoked login to the usual handling", async () => {
        answers["/providers"] = status(["kakao", "google"])
        answers["/google"] = { status: 401 }
        await open()
        await press("unlink google")
        await press(UNLINK)
        expect(auth.getState().token).toBeNull()
        expect(toast.success).not.toHaveBeenCalled()
        expect([states(), options.busy]).toEqual([UNKNOWN, true])
        await wait(2000)
    })
})

describe("the way to the login page", () => {
    const OLD: Answer = { status: 403, data: { code: "REAUTH_REQUIRED" } }
    const expectLogin = async () => {
        await press(TO_LOGIN)
        // No `?next=`: with it the login page sends a signed-in user straight back.
        expect(location.assign.mock.calls).toEqual([["/login"]])
        expect(tab.getItem("fitcore_auth_return_to")).toBe("/my")
        expect(pending()).toBeNull()
        // The login in use stays until a new one replaces it.
        expect(auth.getState().token).toBe(tokenFor(ME))
    }

    it("is offered when the login is too old to start", async () => {
        answers["/google/start"] = OLD
        await open()
        await press("google")
        expect(submissions).toEqual([])
        await expectLogin()
    })

    it("is offered when the login is too old to confirm, and the ticket is gone", async () => {
        keep()
        location.href = "https://app.example.invalid/my?ownerLink=verified"
        answers["/google/confirm"] = OLD
        await open()
        await press(CONFIRM)
        await expectLogin()
    })

    it("is offered when the login is too old to unlink", async () => {
        answers["/providers"] = status(["kakao", "google"])
        answers["/google"] = OLD
        await open()
        await press("unlink google")
        await press(UNLINK)
        await expectLogin()
    })

    it("is offered when the other account has to start, and when this login is not known", async () => {
        answers["/google/start"] = { status: 409, data: { code: "REVERSE_REQUIRED" } }
        await open()
        await press("google")
        await expectLogin()
        await close()
        location.assign.mockClear()
        answers["/providers"] = status(["kakao", "google"], null)
        await open()
        await expectLogin()
    })

    it("is not offered for a refusal that a new login would not change", async () => {
        answers["/google/start"] = { status: 409, data: { code: "LINK_CONFLICT" } }
        await open()
        await press("google")
        expect(text()).not.toContain(TO_LOGIN)
    })
})

describe("in the real profile", () => {
    const openProfile = async () => {
        const { default: Profile } = await import("@/app/my/profile/Profile")
        // The profile's own list is out of date on purpose: only the server's status counts.
        const person = { name: "이름", nickname: "별명", email: ME, profileImageUrl: null, linkedProviders: [...ALL, "email"] }
        await open(<Profile profile={person as never} logout={() => {}} onEdit={() => {}} />)
    }

    it("names each state, locks what may not be unlinked and links by ticket", async () => {
        answers["/providers"] = status(["naver", "google"])
        await openProfile()
        expect(button("네이버 연동됨").disabled).toBe(true)
        expect(button("네이버 연결 해제").disabled).toBe(true)
        expect(button("구글 연동됨").disabled).toBe(true)
        expect(button("구글 연결 해제").disabled).toBe(false)
        for (const line of ["지금 로그인한 방법이에요", "이 방법으로도 지금 프로필에 로그인할 수 있어요", "연결할 수 있어요"]) expect(text()).toContain(line)
        expect(buttons().some((el) => el.textContent === "카카오 연결 해제")).toBe(false)
        await press("카카오 연결하기")
        expect(posts("start").map((call) => call.url)).toEqual([`${API}/kakao/start`])
        expect(submissions).toHaveLength(1)
        expect(location.href).toBe("https://app.example.invalid/my")
        expect(button("구글 연결 해제").disabled).toBe(true)
    })

    it("asks before it unlinks", async () => {
        answers["/providers"] = status(["naver", "google"])
        await openProfile()
        await press("구글 연결 해제")
        expect(changes()).toEqual([])
        answers["/providers"] = status(["naver"])
        await press(UNLINK)
        expect(changes().map((call) => [call.method, call.url])).toEqual([["delete", `${API}/google`]])
        expect(button("구글 연결하기").disabled).toBe(false)
    })

    it("locks every button while the status is unknown", async () => {
        answers["/providers"] = { status: 500 }
        await openProfile()
        for (const provider of ALL) expect(button(`${NAME[provider]} 연결하기`).disabled).toBe(true)
        expect(text()).toContain("연결 상태가 확인되면 쓸 수 있어요")
        expect(text()).not.toContain("연결 해제")
    })
})
