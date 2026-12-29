import { act, StrictMode, type ReactElement } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { PRIVACY_VERSION, TERMS_VERSION } from "@/app/terms/version"

/*
 * The two OAuth callbacks: `#code=` (exchanged once, 30 days) and the older `?token=` (one hour, never exchanged).
 * The handler, session code, stores and React DOM in StrictMode are real. The network, router, toast and DOM are fake,
 * and all data is synthetic.
 */
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: http }))

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const now = Math.floor(Date.now() / 1000)
const tokenFor = (name: string, digit: string, extra: object = {}) => {
    const uid = `${digit.repeat(8)}-0000-4000-8000-${digit.repeat(12)}`
    return `${encode({ alg: "none" })}.${encode({ sub: `${name}@example.invalid`, uid, auth: "ROLE_USER", iat: now, exp: now + 3600, ...extra })}.sig`
}
const A = tokenFor("a", "a")
const A_AGAIN = tokenFor("a", "a", { exp: now + 3601 })
const B = tokenFor("b", "b")
const C = tokenFor("c", "c")
const CODE = "Ab0_-".repeat(8) + "xyz"

/* ---------- a DOM just large enough for React ---------- */

class FakeNode {
    childNodes: FakeNode[] = []
    parentNode: FakeNode | null = null
    nodeValue: string | null = null
    namespaceURI = "http://www.w3.org/1999/xhtml"
    style = {}
    cookie = ""
    defaultView: unknown = null
    constructor(
        readonly nodeType: number,
        readonly nodeName: string,
        readonly ownerDocument: FakeNode | null,
    ) {}
    get tagName() {
        return this.nodeName
    }
    get firstChild() {
        return this.childNodes[0] ?? null
    }
    get lastChild() {
        return this.childNodes[this.childNodes.length - 1] ?? null
    }
    set textContent(value: string) {
        this.childNodes = []
        this.nodeValue = value
    }
    addEventListener() {}
    removeEventListener() {}
    setAttribute() {}
    removeAttribute() {}
    createElement(tag: string) {
        return new FakeNode(1, tag.toUpperCase(), this)
    }
    createTextNode() {
        return new FakeNode(3, "#text", this)
    }
    appendChild(child: FakeNode) {
        this.childNodes.push(child)
        child.parentNode = this
        return child
    }
    insertBefore(child: FakeNode) {
        return this.appendChild(child)
    }
    removeChild(child: FakeNode) {
        this.childNodes = this.childNodes.filter((item) => item !== child)
        return child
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
const page = new FakeNode(9, "#document", null)
let address = new URL("https://app.example.invalid/")
/** The address at the time of every session call. */
let addressAtCall: string[] = []
const replaceState = vi.fn((_state: unknown, _title: string, url: string) => void (address = new URL(url, address)))
const fakeWindow = {
    document: page,
    localStorage: local,
    sessionStorage: tab,
    HTMLIFrameElement: class {},
    addEventListener: () => {},
    removeEventListener: () => {},
    history: { state: { kept: true }, replaceState },
    location: {
        get pathname() {
            return address.pathname
        },
        get search() {
            return address.search
        },
        get hash() {
            return address.hash
        },
    },
}
page.defaultView = fakeWindow

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let root: Root | null = null
let Handler: () => ReactElement
let auth: typeof import("@/store/authStore").useAuthStore
let agreement: typeof import("@/store/agreementStore")
let signup: typeof import("@/store/signupState")
let intent: typeof import("@/utils/oauthIntent")

beforeAll(async () => {
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", local)
    vi.stubGlobal("sessionStorage", tab)
    // Without `locks`, so the session calls wait for each other in this page only.
    vi.stubGlobal("navigator", { userAgent: "" })
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    // React DOM and the persisted store look for the browser while they load, so they come after the globals.
    createRoot = (await import("react-dom/client")).createRoot as unknown as typeof createRoot
    auth = (await import("@/store/authStore")).useAuthStore
    agreement = await import("@/store/agreementStore")
    signup = await import("@/store/signupState")
    intent = await import("@/utils/oauthIntent")
    Handler = (await import("@/components/OAuth2RedirectHandler")).default
})
afterAll(() => vi.unstubAllGlobals())

/* ---------- the server and the member ---------- */

const answer = (status: number, body: unknown = null) => ({ status, ok: status < 300, json: async () => body }) as Response
const granted = (accessToken: string) => answer(200, { accessToken, expiresIn: 3600, sessionExpiresAt: "2027-01-28T03:00:00Z" })
const USED = answer(409, { code: "LOGIN_PROOF_USED" })

let onExchange: () => Response | Promise<Response>
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async (url) => {
    addressAtCall.push(address.href)
    return url === "/api/session/exchange" ? onExchange() : answer(204)
})
const calls = (action: string) => fetchMock.mock.calls.filter(([url]) => url === `/api/session/${action}`)

const flush = () =>
    act(async () => {
        for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve))
    })
async function open(rest: string) {
    address = new URL(`/oauth2/redirect${rest}`, address)
    root = createRoot(page.createElement("div") as unknown as Element)
    await act(async () =>
        root!.render(
            <StrictMode>
                <Handler />
            </StrictMode>,
        ),
    )
    await flush()
}
const leave = async () => {
    await act(async () => root?.unmount())
    root = null
}
/** An exchange that is answered later. */
function slowExchange() {
    let respond!: (response: Response) => void
    onExchange = () => new Promise<Response>((resolve) => (respond = resolve))
    return async (response: Response) => {
        respond(response)
        await flush()
    }
}
const login = () => [auth.getState().token, auth.getState().renewable]
const stored = () => {
    const { token, renewable } = JSON.parse(local.getItem("auth-storage") ?? "null")?.state ?? {}
    return [token ?? null, renewable ?? false]
}
const goesTo = () => router.replace.mock.calls.map(([path]) => path)
const says = () => toast.error.mock.calls.map(([title]) => title)
/** Everything the page left somewhere, apart from the session call itself. */
const traces = () =>
    JSON.stringify([
        address.href,
        replaceState.mock.calls,
        [...local.data],
        [...tab.data],
        page.cookie,
        router.replace.mock.calls,
        toast.error.mock.calls,
        toast.success.mock.calls,
        fetchMock.mock.calls.map(([url, init]) => [url, init.body ?? null]),
        (["log", "info", "warn", "error"] as const).map((level) => vi.mocked(console[level]).mock.calls),
    ])

beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock)
    for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {})
    auth.setState({ token: null, user: null, renewable: false, isLoading: false })
    agreement.useAgreementStore.setState({ login: null, phase: "checking", notice: null, round: 0 })
    local.data.clear()
    tab.data.clear()
    vi.clearAllMocks()
    addressAtCall = []
    onExchange = () => granted(A)
})
afterEach(async () => {
    vi.useRealTimers()
    await leave()
    vi.restoreAllMocks()
})

describe("#code", () => {
    it("is exchanged once, after it left the address, and gives a login that can be renewed", async () => {
        await open(`#code=${CODE}`)

        expect([login(), stored(), goesTo(), says()]).toEqual([[A, true], [A, true], ["/"], []])
        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [url, init] = fetchMock.mock.calls[0]
        expect([url, init.method, init.headers, init.body]).toEqual(["/api/session/exchange", "POST", { Authorization: `Bearer ${CODE}` }, undefined])
        expect(addressAtCall).toEqual(["https://app.example.invalid/oauth2/redirect"])
        expect(replaceState.mock.calls).toEqual([[{ kept: true }, "", "/oauth2/redirect"]])
        expect(traces()).not.toContain(CODE)
    })

    it("returns to the remembered page once, and an admin without one goes to /admin", async () => {
        tab.setItem("fitcore_auth_return_to", "/nutrition?tab=meal")
        await open(`#code=${CODE}`)
        expect([goesTo(), tab.getItem("fitcore_auth_return_to")]).toEqual([["/nutrition?tab=meal"], null])

        await leave()
        auth.setState({ token: null, user: null, renewable: false })
        local.data.clear()
        router.replace.mockClear()
        onExchange = () => granted(tokenFor("d", "d", { auth: "ROLE_ADMIN" }))
        await open(`#code=${CODE}`)
        expect(goesTo()).toEqual(["/admin"])
    })

    it.each(["//evil.example.invalid", "https://evil.example.invalid", "/\\evil.example.invalid", "/oauth2/redirect"])(
        "never returns to %s",
        async (path) => {
            tab.setItem("fitcore_auth_return_to", path)
            await open(`#code=${CODE}`)
            expect(goesTo()).toEqual(["/"])
        },
    )

    it.each([
        [true, 1],
        [false, 0],
    ])("carries the ticked consent to the new account (ticked: %s)", async (ticked, sent) => {
        const versions = { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION }
        http.get.mockResolvedValue({ ...versions, accepted: false })
        http.post.mockResolvedValue({ ...versions, accepted: true })
        if (ticked) signup.rememberPendingConsent()
        await open(`#code=${CODE}`)
        await agreement.checkAgreement(A)
        expect([http.post.mock.calls.length, agreement.isAgreementAccepted(A), signup.takePendingConsent()]).toEqual([sent, ticked, false])
    })

    it("may switch accounts only when the login was started in this tab", async () => {
        auth.getState().setToken(B, { renewable: true })
        await open(`#code=${CODE}`)
        // Refused before the exchange, which would have cost B its cookie.
        expect([fetchMock.mock.calls.length, login(), goesTo(), says()]).toEqual([0, [B, true], ["/my"], ["쓰던 계정을 그대로 유지했어요"]])

        await leave()
        intent.rememberOAuthIntent("login")
        await open(`#code=${CODE}`)
        expect([calls("exchange").length, login(), goesTo().at(-1)]).toEqual([1, [A, true], "/"])
    })
})

describe("a callback without exactly one good code", () => {
    it.each<[string, string]>([
        ["a short code", `#code=${CODE.slice(1)}`],
        ["a long code", `#code=${CODE}x`],
        ["another alphabet", `#code=${CODE.slice(1)}+`],
        ["padding", `#code=${CODE.slice(1)}=`],
        ["an access token", `#code=${A}`],
        ["an empty code", "#code="],
        ["the same code twice", `#code=${CODE}&code=${CODE}`],
        ["something behind it", `#code=${CODE}&mode=link`],
        ["something before it", `#state=1&code=${CODE}`],
        ["an encoded name", `#%63ode=${CODE}`],
        ["a code in the query", `?code=${CODE}`],
        ["a code in the query too", `?code=${CODE}#code=${CODE}`],
        ["an access token next to it", `?token=${A}#code=${CODE}`],
        ["an access token next to a bad code", `?token=${A}#code=broken`],
        ["an empty token next to it", `?token=#code=${CODE}`],
        ["an error next to it", `?error=denied#code=${CODE}`],
        ["nothing", ""],
    ])("%s: no session call and nobody signed in", async (_name, rest) => {
        tab.setItem("fitcore_auth_return_to", "/my")
        await open(rest)
        expect([fetchMock.mock.calls.length, login(), goesTo(), says()]).toEqual([0, [null, false], ["/login"], ["로그인하지 못했어요"]])
        expect([address.href, tab.getItem("fitcore_auth_return_to")]).toEqual(["https://app.example.invalid/oauth2/redirect", "/my"])
        expect(traces()).not.toContain(CODE.slice(1))
        expect(traces()).not.toContain(A)
    })

    it("leaves the login in use and its cookie alone", async () => {
        auth.getState().setToken(B, { renewable: true })
        intent.rememberOAuthIntent("login")
        await open(`?token=${A}#code=${CODE}`)
        expect([fetchMock.mock.calls.length, login(), stored()]).toEqual([0, [B, true], [B, true]])
    })
})

describe("an exchange that gives no login", () => {
    it.each<[string, () => Response]>([
        ["409 LOGIN_PROOF_USED", () => USED],
        ["401", () => answer(401, { code: "LOGIN_PROOF_INVALID" })],
    ])("%s: asked once, and the login in use stays as it was", async (_name, respond) => {
        onExchange = respond
        auth.getState().setToken(B, { renewable: true })
        intent.rememberOAuthIntent("login")
        await open(`#code=${CODE}`)
        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/session/exchange"])
        expect([login(), stored(), goesTo(), says()]).toEqual([[B, true], [B, true], ["/login"], ["로그인하지 못했어요"]])
        expect(traces()).not.toContain(CODE)
    })

    it("409 signed out: the cookie that is there signs nobody in", async () => {
        onExchange = () => USED
        await open(`#code=${CODE}`)
        expect([calls("exchange").length, calls("refresh").length, login(), goesTo()]).toEqual([1, 0, [null, false], ["/login"]])
    })

    it("no certain answer, then 409: does not go on after it", async () => {
        const responses = [answer(503), USED]
        onExchange = () => responses.shift() ?? granted(A)
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
        await open(`#code=${CODE}`)
        await act(async () => void (await vi.advanceTimersByTimeAsync(120_000)))
        expect([calls("exchange").length, login(), goesTo(), says()]).toEqual([2, [null, false], ["/login"], ["로그인하지 못했어요"]])
    })

    it.each<[string, Response]>([
        ["without a token", answer(200, {})],
        ["with a demo token", granted(tokenFor("d", "d", { demo: true }))],
    ])("200 %s: nobody is signed in and the new cookie is ended", async (_name, response) => {
        onExchange = () => response
        await open(`#code=${CODE}`)
        expect([login(), goesTo(), calls("logout").length]).toEqual([[null, false], ["/login"], 1])
    })
})

describe("an answer that comes too late", () => {
    it("after leaving the page: no login, no message, no navigation, and the new cookie is ended", async () => {
        const respond = slowExchange()
        await open(`#code=${CODE}`)
        await leave()
        await respond(granted(A))
        expect([login(), stored(), goesTo(), says(), calls("logout").length]).toEqual([[null, false], [null, false], [], [], 1])
    })

    it("after a logout: the logout wins", async () => {
        auth.getState().setToken(B)
        intent.rememberOAuthIntent("login")
        const respond = slowExchange()
        await open(`#code=${CODE}`)
        auth.setState({ token: null, user: null })
        await respond(granted(A))
        expect([login(), goesTo(), says()]).toEqual([[null, false], ["/login"], ["로그인하지 못했어요"]])
    })

    it("after another account signed in in this browser: that account stays", async () => {
        intent.rememberOAuthIntent("login")
        const respond = slowExchange()
        await open(`#code=${CODE}`)
        auth.getState().setToken(C, { renewable: true })
        await respond(granted(A))
        // C has lost its cookie to the exchange, so it only keeps its hour.
        expect([login(), goesTo(), says()]).toEqual([[C, false], ["/my"], ["쓰던 계정을 그대로 유지했어요"]])
    })

    it("after another tab stored another account that this one has not seen yet: does not replace it", async () => {
        const respond = slowExchange()
        await open(`#code=${CODE}`)
        local.setItem("auth-storage", JSON.stringify({ state: { token: C, user: null, renewable: true }, version: 0 }))
        await respond(granted(A))
        expect([login(), stored()[0]]).toEqual([[null, false], C])
    })
})

describe("?mode=link#code", () => {
    beforeEach(() => auth.getState().setToken(A, { renewable: true }))

    it("connects the same account and does not carry consent", async () => {
        intent.rememberOAuthIntent("link")
        signup.rememberPendingConsent()
        onExchange = () => granted(A_AGAIN)
        await open(`?mode=link#code=${CODE}`)
        expect([login(), goesTo(), calls("exchange").length]).toEqual([[A_AGAIN, true], ["/my"], 1])
        expect(toast.success).toHaveBeenCalledWith("계정을 연결했어요")

        http.get.mockResolvedValue({ termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, accepted: false })
        await agreement.checkAgreement(A_AGAIN)
        expect(http.post).not.toHaveBeenCalled()
    })

    it("never signs another account in", async () => {
        intent.rememberOAuthIntent("link")
        onExchange = () => granted(B)
        await open(`?mode=link#code=${CODE}`)
        // The exchange has ended A's session and access token on the server, and B's new session is ended here.
        expect([login(), stored(), goesTo(), says()]).toEqual([[null, false], [null, false], ["/login"], ["계정을 연결하지 못했어요"]])
        expect([calls("exchange").length, calls("logout").length, toast.success.mock.calls]).toEqual([1, 1, []])
    })

    it.each<[string, string, () => void]>([
        ["the server lost the link", `#code=${CODE}`, () => intent.rememberOAuthIntent("link")],
        ["an error", `?mode=link&error=denied#code=${CODE}`, () => intent.rememberOAuthIntent("link")],
        ["a bad code", "?mode=link#code=broken", () => intent.rememberOAuthIntent("link")],
        ["signed out", `?mode=link#code=${CODE}`, () => auth.setState({ token: null, user: null, renewable: false })],
    ])("is refused before the exchange: %s", async (_name, rest, arrange) => {
        arrange()
        const before = login()
        await open(rest)
        expect([fetchMock.mock.calls.length, login(), says()]).toEqual([0, before, ["계정을 연결하지 못했어요"]])
        expect(goesTo()).toEqual([before[0] ? "/my" : "/login"])
    })
})

describe("a provider that came back without an account", () => {
    const VISIT = "fitcore_invite_visit"

    it.each([
        ["INVITATION_REQUIRED", "inviteRequired", "/signup"],
        ["INVITATION_INVALID", "inviteInvalid", "/signup"],
        ["INVITATION_UNAVAILABLE", "inviteUnavailable", "/signup"],
        ["SOCIAL_SIGNUP_FAILED", "signupFailed", "/signup"],
        ["EXPLICIT_LINK_REQUIRED", "linkRequired", "/login"],
    ])("%s: the page where something can be done about it says why", async (error, notice, path) => {
        intent.rememberOAuthIntent("login")
        signup.rememberPendingConsent()
        tab.setItem(VISIT, "signup:MEMBER")
        await open(`?error=${error}`)
        expect([goesTo(), signup.readSignInNotice(), says()]).toEqual([[path], notice, []])
        // Without a new account the invitation page has nothing to go on with, and the ticks were for that account.
        expect([tab.getItem(VISIT), signup.takePendingConsent()]).toEqual([null, false])
        expect([fetchMock.mock.calls.length, login(), address.search]).toEqual([0, [null, false], ""])
    })

    it.each(["INVITATION_REQUIRED", "EXPLICIT_LINK_REQUIRED"])("%s: the login in use stays, and the reason is on the login page", async (error) => {
        auth.getState().setToken(B, { renewable: true })
        intent.rememberOAuthIntent("login")
        await open(`?error=${error}`)
        expect([login(), stored(), goesTo(), fetchMock.mock.calls.length]).toEqual([[B, true], [B, true], ["/login"], 0])
        expect(signup.readSignInNotice()).not.toBeNull()
    })

    it.each(["access_denied", "constructor", "invitation_required", "INVITATION_REQUIRED%20"])("%s is no reason this app knows", async (error) => {
        await open(`?error=${error}`)
        expect([goesTo(), says(), signup.readSignInNotice()]).toEqual([["/login"], ["로그인하지 못했어요"], null])
    })

    it("a failed link stays a failed link", async () => {
        auth.getState().setToken(B, { renewable: true })
        intent.rememberOAuthIntent("link")
        await open("?mode=link&error=EXPLICIT_LINK_REQUIRED")
        expect([goesTo(), says(), signup.readSignInNotice()]).toEqual([["/my"], ["계정을 연결하지 못했어요"], null])
    })

    it("forgets the reason with the next login that works", async () => {
        signup.rememberSignInNotice("inviteRequired")
        await open(`#code=${CODE}`)
        expect([login(), signup.readSignInNotice()]).toEqual([[A, true], null])
    })
})

describe("?token from a server without codes", () => {
    it("signs in for its hour only, without any session call", async () => {
        tab.setItem("fitcore_auth_return_to", "/workout")
        await open(`?token=${A}`)
        expect([login(), stored(), goesTo(), fetchMock.mock.calls.length]).toEqual([[A, false], [A, false], ["/workout"], 0])
        expect(address.href).toBe("https://app.example.invalid/oauth2/redirect")
    })

    it("connects the same account with mode=link and refuses another one", async () => {
        auth.getState().setToken(A)
        intent.rememberOAuthIntent("link")
        await open(`?token=${A_AGAIN}&mode=link`)
        await leave()
        await open(`?token=${B}&mode=link`)
        expect([login(), goesTo(), toast.success.mock.calls.length, says()]).toEqual([[A_AGAIN, false], ["/my", "/my"], 1, ["계정을 연결하지 못했어요"]])
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it("is not exchanged when it takes over from a login with a cookie: that session is ended", async () => {
        auth.getState().setToken(B, { renewable: true })
        intent.rememberOAuthIntent("login")
        await open(`?token=${A}`)
        expect([login(), fetchMock.mock.calls.map(([url]) => url)]).toEqual([[A, false], ["/api/session/logout"]])
    })
})
