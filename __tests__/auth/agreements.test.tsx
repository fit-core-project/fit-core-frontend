import { act, type ReactElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from "axios"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { PRIVACY_VERSION, TERMS_VERSION } from "@/app/terms/version"
import { onboardingFlagKey } from "@/lib/api/profile/onboardingFlag"

/*
 * Consent from the login page to the first private screen: the real session check, gates, OAuth callback, onboarding page,
 * stores and React DOM. Only the network, the router, the toast, the setup steps and the drawing of the two boxes are
 * replaced. All data is synthetic.
 */
const nav = vi.hoisted(() => ({ pathname: "/", search: "", replace: vi.fn(), push: vi.fn() }))
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const boxes = vi.hoisted(() => ({ value: null as { terms: boolean; privacy: boolean } | null, set: (() => {}) as (value: object) => void }))

vi.mock("next/navigation", () => ({ useRouter: () => nav, usePathname: () => nav.pathname }))
vi.mock("next/link", () => ({ default: () => null }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: http }))
vi.mock("@/app/components/Wordmark", () => ({ default: () => null }))
vi.mock("@/app/onboarding/StepProfile", () => ({ default: () => "SETUP" }))
vi.mock("@/app/onboarding/StepWorkout", () => ({ default: () => null }))
vi.mock("@/app/onboarding/StepBody", () => ({ default: () => null }))
vi.mock("@/app/onboarding/StepNutrition", () => ({ default: () => null }))
vi.mock("@/app/onboarding/StepDone", () => ({ default: () => null }))
vi.mock("@/app/login/ConsentFields", async (original) => ({
    ...(await original<typeof import("@/app/login/ConsentFields")>()),
    default: function Boxes({ value, onChange }: { value: NonNullable<typeof boxes.value>; onChange: typeof boxes.set }) {
        boxes.value = value
        boxes.set = onChange
        return "BOXES"
    },
}))

const URL_AGREEMENTS = "/api/v1/auth/agreements"
const URL_ME = "/api/profile/me"
const EMAIL = "member@example.invalid"
const UID = "0b6f1c1e-3a52-4c0e-9d0a-5b1f0f6c7a01"
const OTHER_UID = "7f2d9b34-11aa-4e6b-8c55-2f7f3f0d9b02"
const VERSIONS = { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION }
const NEWER = { termsVersion: "2027-01-05.1", privacyVersion: PRIVACY_VERSION }
const SET_UP = { userId: UID, email: EMAIL, nickname: "회원", goalType: "strength" }

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (uid: string, extra: object = {}) =>
    `${encode({ alg: "none" })}.${encode({ sub: EMAIL, uid, auth: "ROLE_USER", exp: Math.floor(Date.now() / 1000) + 3600, ...extra })}.sig`
const ME = tokenFor(UID)

/* ---------- a DOM just large enough for React, shortened from owner-link.test.tsx ---------- */

type Listener = { type: string; run: (event: Record<string, unknown>) => void; capture: boolean }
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
    namespaceURI = "http://www.w3.org/1999/xhtml"
    style = { setProperty: () => {} }
    attributes = new Map<string, string>()
    constructor(
        readonly nodeType: number,
        readonly nodeName: string,
        readonly ownerDocument: FakeDocument | null,
    ) {
        super()
    }
    get tagName() {
        return this.nodeName
    }
    get firstChild() {
        return this.childNodes[0] ?? null
    }
    get lastChild() {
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
    setAttribute(name: string, value: unknown) {
        this.attributes.set(name.toLowerCase(), String(value))
    }
    setAttributeNS(_namespace: string, name: string, value: unknown) {
        this.setAttribute(name, value)
    }
    removeAttribute(name: string) {
        this.attributes.delete(name.toLowerCase())
    }
    querySelector() {
        return null
    }
}
class FakeDocument extends FakeNode {
    oninput = null
    cookie = ""
    defaultView: unknown = null
    documentElement: FakeNode
    body: FakeNode
    constructor() {
        super(9, "#document", null)
        this.documentElement = this.appendChild(this.createElement("html"))
        this.body = this.documentElement.appendChild(this.createElement("body"))
    }
    get activeElement() {
        return this.body
    }
    createElement(tag: string) {
        return new FakeNode(1, tag.toUpperCase(), this)
    }
    createElementNS(_namespace: string, tag: string) {
        return this.createElement(tag)
    }
    createTextNode(value: string) {
        const node = new FakeNode(3, "#text", this)
        node.nodeValue = value
        return node
    }
    getElementById() {
        return null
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

const local = new FakeStorage()
const tab = new FakeStorage()
const page = new FakeDocument()
const reload = vi.fn()
const fakeWindow = Object.assign(new FakeTarget(), {
    document: page,
    localStorage: local,
    sessionStorage: tab,
    HTMLIFrameElement: class {},
    history: { state: null, replaceState: vi.fn(() => void (nav.search = "")) },
    location: {
        reload,
        hash: "",
        get pathname() {
            return nav.pathname
        },
        get search() {
            return nav.search
        },
    },
})
page.defaultView = fakeWindow

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null
let auth: typeof import("@/store/authStore").useAuthStore
let agreement: typeof import("@/store/agreementStore")
let signup: typeof import("@/store/signupState")
let App: () => ReactElement

beforeAll(async () => {
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", local)
    vi.stubGlobal("sessionStorage", tab)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    // React DOM and the persisted store look for the browser while they load, so they come after the globals.
    createRoot = (await import("react-dom/client")).createRoot as unknown as typeof createRoot
    auth = (await import("@/store/authStore")).useAuthStore
    agreement = await import("@/store/agreementStore")
    signup = await import("@/store/signupState")
    const { default: AuthInitializer } = await import("@/app/components/AuthInitializer")
    const { default: AgreementGate } = await import("@/components/AgreementGate")
    const { default: OnboardingGate } = await import("@/components/OnboardingGate")
    const { default: OAuth2RedirectHandler } = await import("@/components/OAuth2RedirectHandler")
    const { default: OnboardingPage } = await import("@/app/onboarding/page")
    const Private = () => <p>PRIVATE</p>
    App = function App() {
        const Screen = nav.pathname === "/onboarding" ? OnboardingPage : nav.pathname === "/oauth2/redirect" ? OAuth2RedirectHandler : Private
        return (
            <>
                <OnboardingGate />
                <AuthInitializer />
                <AgreementGate>
                    <Screen />
                </AgreementGate>
            </>
        )
    }
})
afterAll(() => vi.unstubAllGlobals())

/* ---------- the server ---------- */

type Answer = object | number | "offline"
let server: { agreements: Answer; accept: Answer; me: Answer }
const reply = async (answer: Answer) => {
    if (typeof answer === "object") return answer
    if (answer === "offline") throw new AxiosError("offline", "ERR_NETWORK")
    throw new AxiosError("refused", "ERR_BAD_REQUEST", {} as InternalAxiosRequestConfig, null, { status: answer } as AxiosResponse)
}
const posts = () => http.post.mock.calls
const profileReads = () => http.get.mock.calls.filter(([url]) => url === URL_ME).length

/* ---------- the member ---------- */

const settle = () =>
    act(async () => {
        for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve))
    })
const text = () => page.body.textContent
const buttons = (node: FakeNode = page.body): FakeNode[] => node.childNodes.flatMap((child) => [...(child.tagName === "BUTTON" ? [child] : []), ...buttons(child)])

async function open(pathname: string, search = "") {
    Object.assign(nav, { pathname, search })
    root ??= createRoot(page.body.appendChild(page.createElement("div")) as unknown as Element)
    await act(async () => root!.render(<App />))
    await settle()
}
const signIn = (token: string) => auth.setState({ token: null, user: null, isLoading: true }) ?? auth.getState().setToken(token)
async function press(name: string) {
    const target = buttons().find((el) => el.textContent === name)
    if (!target) throw new Error(`no "${name}" in: ${text()}`)
    const path: FakeNode[] = []
    for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
    const event = { type: "click", target, bubbles: true, button: 0, timeStamp: 0, preventDefault: () => {}, stopPropagation: () => {} }
    await act(async () => {
        for (const node of [...path].reverse()) for (const item of [...node.listeners]) if (item.type === "click" && item.capture) item.run(event)
        for (const node of path) for (const item of [...node.listeners]) if (item.type === "click" && !item.capture) item.run(event)
    })
    await settle()
}
const tick = (value: { terms: boolean; privacy: boolean }) => act(async () => boxes.set(value))
const BOTH = { terms: true, privacy: true }
const NONE = { terms: false, privacy: false }
const AGREE = "동의하고 계속하기"

beforeEach(() => {
    vi.clearAllMocks()
    local.data.clear()
    tab.data.clear()
    boxes.value = null
    server = { agreements: { ...VERSIONS, accepted: false }, accept: { ...VERSIONS, accepted: true }, me: SET_UP }
    http.get.mockImplementation((url: string) => reply(url === URL_AGREEMENTS ? server.agreements : url === URL_ME ? server.me : 500))
    http.post.mockImplementation(() => reply(server.accept))
    nav.replace.mockImplementation((path: string) => {
        const [pathname, search = ""] = path.split("?")
        Object.assign(nav, { pathname, search: search && `?${search}` })
        root?.render(<App />)
    })
    agreement.useAgreementStore.setState({ login: null, phase: "checking", notice: null, round: 0 })
    vi.spyOn(console, "warn").mockImplementation(() => {})
    signIn(ME)
})
afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    page.body.textContent = ""
})

describe("an account without consent on the server", () => {
    it.each(["/", "/my", "/admin", "/ai_routine/player", "/trainer"])("never opens %s, however complete its profile is", async (path) => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        const seen: string[] = []
        const unsubscribe = agreement.useAgreementStore.subscribe(() => seen.push(text()))
        await open(path)
        unsubscribe()
        vi.unstubAllEnvs()
        expect(nav.pathname).toBe("/onboarding")
        expect(text()).toContain("동의가 필요해요")
        expect(seen.join()).not.toContain("PRIVATE")
        expect([profileReads(), posts().length]).toEqual([0, 0])
    })

    it("is not opened by anything stored in the browser", async () => {
        local.setItem(`fitcore_signup_consent:${EMAIL}`, JSON.stringify({ version: TERMS_VERSION }))
        local.setItem("fitcore_joined_here", "1")
        local.setItem(onboardingFlagKey(UID), "1")
        await open("/")
        expect([nav.pathname, boxes.value]).toEqual(["/onboarding", NONE])
    })

    it("still opens the documents it has to read", async () => {
        await open("/terms")
        expect(text()).toBe("PRIVATE")
    })

    it("sends consent only after both boxes were ticked, once, and then opens the account", async () => {
        await open("/")
        await press(AGREE)
        await tick({ terms: true, privacy: false })
        await press(AGREE)
        expect(posts()).toEqual([])
        await tick(BOTH)
        await press(AGREE)
        expect(posts()).toEqual([[URL_AGREEMENTS, { termsVersion: "2026-12-30.1", privacyVersion: "2026-12-30.1", accepted: true }]])
        expect([nav.pathname, text()]).toEqual(["/", "PRIVATE"])
        expect(local.getItem(onboardingFlagKey(UID))).toBe("1")
        expect(local.getItem(onboardingFlagKey(EMAIL))).toBeNull()
    })

    it("goes on to the setup steps when the profile is new", async () => {
        server.me = { ...SET_UP, nickname: "", goalType: null }
        await open("/")
        await tick(BOTH)
        await press(AGREE)
        expect([nav.pathname, text().includes("SETUP")]).toEqual(["/onboarding", true])
    })

    it("returns to /admin without asking for the setup steps", async () => {
        server.me = { ...SET_UP, nickname: "", goalType: null }
        await open("/admin")
        await tick(BOTH)
        await press(AGREE)
        expect([nav.pathname, text()]).toEqual(["/admin", "PRIVATE"])
    })

    it("can refuse, which signs out and sends nothing", async () => {
        await open("/")
        await press("동의하지 않고 로그아웃")
        expect([auth.getState().token, posts().length]).toEqual([null, 0])
    })
})

describe("a version conflict (409)", () => {
    it("with the same texts asks again with empty boxes and sends nothing by itself", async () => {
        server.accept = 409
        await open("/")
        await tick(BOTH)
        await press(AGREE)
        expect(posts()).toHaveLength(1)
        expect(boxes.value).toEqual(NONE)
        expect(text()).toContain("약관을 다시 확인해 주세요")
        await press(AGREE)
        expect(posts()).toHaveLength(1)
        server.accept = { ...VERSIONS, accepted: true }
        await tick(BOTH)
        await press(AGREE)
        expect(text()).toBe("PRIVATE")
    })

    it("with newer texts offers only to load them", async () => {
        await open("/")
        await tick(BOTH)
        Object.assign(server, { accept: 409, agreements: { ...NEWER, accepted: false } })
        await press(AGREE)
        expect(text()).toContain("약관이 새로 바뀌었어요")
        expect(text()).not.toContain("BOXES")
        expect(buttons().map((el) => el.textContent)).toEqual(["새로 불러오기", "동의하지 않고 로그아웃"])
        await press("새로 불러오기")
        expect([reload.mock.calls.length, posts().length]).toEqual([1, 1])
    })
})

describe("no certain answer", () => {
    it.each<[string, Answer]>([
        ["the network is down", "offline"],
        ["the server fails", 503],
        ["the endpoint is missing but the account works", 404],
        ["the answer is not the agreed shape", { ...VERSIONS, accepted: "true" }],
        ["the answer is empty", {}],
    ])("keeps private screens closed and the login when %s", async (_name, answer) => {
        server.agreements = answer
        await open("/my")
        expect(text()).toContain("약관 동의를 확인하지 못했어요")
        expect([auth.getState().token, posts().length, nav.pathname]).toEqual([ME, 0, "/my"])
        server.agreements = { ...VERSIONS, accepted: true }
        await press("다시 확인")
        expect(text()).toBe("PRIVATE")
    })

    it("keeps the ticks and says so when consent could not be saved", async () => {
        server.accept = "offline"
        await open("/")
        await tick(BOTH)
        await press(AGREE)
        expect([boxes.value, nav.pathname]).toEqual([BOTH, "/onboarding"])
        expect(text()).toContain("동의를 저장하지 못했어요")
    })

    it("ends the login when the account itself is gone", async () => {
        Object.assign(server, { agreements: 404, me: 404 })
        await open("/my")
        expect([auth.getState().token, nav.pathname]).toEqual([null, "/login"])
    })
})

describe("whose consent it is", () => {
    it("sends nothing when another tab signed in as someone else", async () => {
        await open("/")
        await tick(BOTH)
        local.setItem("auth-storage", JSON.stringify({ state: { token: tokenFor(OTHER_UID) }, version: 0 }))
        await press(AGREE)
        expect(posts()).toEqual([])
    })

    it("an answer for one login does not open another with the same address", async () => {
        server.agreements = { ...VERSIONS, accepted: true }
        await open("/")
        expect(text()).toBe("PRIVATE")
        server.agreements = { ...VERSIONS, accepted: false }
        await act(async () => auth.getState().setToken(tokenFor(OTHER_UID)))
        await settle()
        expect([nav.pathname, text().includes("PRIVATE")]).toEqual(["/onboarding", false])
    })
})

describe("ticks on the login page before the provider", () => {
    const comeBack = async (query = `token=${ME}`) => {
        auth.getState().logout()
        await open("/oauth2/redirect", `?${query}`)
    }

    it("are sent for the account that comes back, without asking twice", async () => {
        signup.rememberPendingConsent()
        await comeBack()
        expect(posts()).toEqual([[URL_AGREEMENTS, { ...VERSIONS, accepted: true }]])
        expect([nav.pathname, text()]).toEqual(["/", "PRIVATE"])
        expect(tab.data.has("fitcore_signup_consent_pending")).toBe(false)
    })

    it.each<[string, () => void]>([
        ["there were none (login mode)", () => {}],
        ["they were for older texts", () => tab.setItem("fitcore_signup_consent_pending", "2026-12-29.1|2026-12-29.1")],
        ["the server asks for newer texts", () => (signup.rememberPendingConsent(), void (server.agreements = { ...NEWER, accepted: false }))],
    ])("are not sent when %s", async (_name, arrange) => {
        arrange()
        await comeBack()
        expect([posts().length, nav.pathname]).toEqual([0, "/onboarding"])
    })

    it("are not needed by an account that accepted already", async () => {
        signup.rememberPendingConsent()
        server.agreements = { ...VERSIONS, accepted: true }
        await comeBack()
        expect([posts().length, text()]).toEqual([0, "PRIVATE"])
    })

    it("are used up by a failed login", async () => {
        signup.rememberPendingConsent()
        await comeBack("error=failed")
        await comeBack()
        expect([posts().length, nav.pathname]).toEqual([0, "/onboarding"])
    })

    it("are asked again when the server did not take them", async () => {
        signup.rememberPendingConsent()
        server.accept = 409
        await comeBack()
        expect([posts().length, nav.pathname, boxes.value]).toEqual([1, "/onboarding", NONE])
    })
})

it("starts with nothing ticked and names the optional choices as off", async () => {
    const { default: ConsentFields, NO_CONSENT } = await vi.importActual<typeof import("@/app/login/ConsentFields")>("@/app/login/ConsentFields")
    const html = renderToStaticMarkup(<ConsentFields value={NO_CONSENT} onChange={() => {}} showError={false} />)
    expect(html).not.toContain("checked")
    expect(html).toContain("AI 품질 개선 참여와 트레이너 공유는 선택이고 꺼진 채로 시작해요")
})
