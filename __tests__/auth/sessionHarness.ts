import { vi } from "vitest"

/*
 * One browser for the session tests: storage, cookie and lock shared by all tabs, and a session server that follows
 * session-contract.md (one-time codes, a credential replaced on every refresh, 60 seconds of grace, an end after 30 days).
 * Nothing reaches a network. All accounts, tokens and codes are synthetic.
 */

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const A = "0b6f1c1e-3a52-4c0e-9d0a-5b1f0f6c7a01"
export const B = "7f2d9b34-11aa-4e6b-8c55-2f7f3f0d9b02"
export const AUTH_KEY = "auth-storage"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
let issued = 0
export const tokenFor = (uid: string, { lifetime = HOUR, role = "ROLE_USER", now = Date.now() } = {}) =>
    `${encode({ alg: "none" })}.${encode({
        sub: `${uid.slice(0, 4)}@example.invalid`,
        uid,
        auth: role,
        iat: Math.floor(now / 1000),
        exp: Math.floor((now + lifetime) / 1000),
        jti: ++issued,
    })}.sig`
export const uidOf = (token: string | null) => (token ? (JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).uid as string) : null)

/* ---------- the server ---------- */

type Action = "exchange" | "refresh" | "logout"
/**
 * - "offline": the request never arrives. "lost": it is carried out, but its answer never comes back.
 * - a status: refused without being carried out. "page": 200 with something that is not JSON.
 * - `after`: carried out at once, answered later.
 */
export type Behaviour = "offline" | "lost" | "page" | { status: number; code?: string } | { after: number }
type Answer = { status: number; body?: object; cookie?: string | null }

export class SessionServer {
    /** The browser's cookie jar. JavaScript has no way to read it here either. */
    cookie: string | null = null
    calls: { action: Action; init: RequestInit; at: number }[] = []
    /** For the next calls, in this order. Afterwards `always`, then the real answer. */
    next: Partial<Record<Action, Behaviour[]>> = {}
    always: Partial<Record<Action, Behaviour>> = {}
    /** How far the server's clock is ahead of the device's. */
    ahead = 0
    private codes = new Map<string, { uid: string; used: boolean }>()
    private sessions = new Map<string, { uid: string; endsAt: number }>()
    private credentials = new Map<string, { session: string; next?: string; replacedAt: number }>()
    private count = 0

    private now = () => Date.now() + this.ahead
    private name = (kind: string) => `${kind}${++this.count}`.padEnd(43, "_")

    /** What the callback of a fresh social login brings. */
    code(uid: string): string {
        const code = this.name("code")
        this.codes.set(code, { uid, used: false })
        return code
    }
    /** Ends every session of the account, as a suspension or a logout on another device does. */
    revoke(uid: string) {
        for (const [id, session] of this.sessions) if (session.uid === uid) this.sessions.delete(id)
    }
    /** Another account's session behind the cookie of this browser. */
    plantCookie(uid: string) {
        this.cookie = this.start(uid)
    }
    /** Whose session the cookie opens, or null. */
    owner = () => this.sessionOf(this.cookie)?.uid ?? null
    times = (action: Action) => this.calls.filter((call) => call.action === action).length
    actions = () => this.calls.map((call) => call.action)

    private sessionOf(credential: string | null) {
        return this.sessions.get(this.credentials.get(credential ?? "")?.session ?? "")
    }
    private issue(session: string): string {
        const credential = this.name("cookie")
        this.credentials.set(credential, { session, replacedAt: 0 })
        return credential
    }
    private start(uid: string): string {
        const session = this.name("session")
        this.sessions.set(session, { uid, endsAt: this.now() + 30 * DAY })
        return this.issue(session)
    }
    private grant(credential: string): Answer {
        const { uid, endsAt } = this.sessionOf(credential)!
        const lifetime = Math.min(HOUR, endsAt - this.now())
        return {
            status: 200,
            body: { accessToken: tokenFor(uid, { lifetime, now: this.now() }), expiresIn: lifetime / 1000, sessionExpiresAt: new Date(endsAt).toISOString() },
            cookie: credential,
        }
    }

    private carryOut(action: Action, init: RequestInit, cookie: string | null): Answer {
        const credential = this.credentials.get(cookie ?? "")
        if (action === "logout") {
            if (credential) this.sessions.delete(credential.session)
            return { status: 204, cookie: null }
        }
        if (action === "exchange") {
            const code = this.codes.get(String((init.headers as Record<string, string>).Authorization).replace("Bearer ", ""))
            if (!code) return { status: 401, body: { code: "LOGIN_PROOF_INVALID" } }
            if (code.used) return { status: 409, body: { code: "LOGIN_PROOF_USED" } }
            code.used = true
            return this.grant(this.start(code.uid))
        }
        const session = this.sessionOf(cookie)
        if (!credential || !session || session.endsAt <= this.now()) return { status: 401, body: { code: "SESSION_INVALID" } }
        if (credential.next === undefined) {
            Object.assign(credential, { next: this.issue(credential.session), replacedAt: this.now() })
        } else if (this.now() - credential.replacedAt > MINUTE) {
            // Reused after the grace: taken for a stolen one.
            this.sessions.delete(credential.session)
            return { status: 401, body: { code: "SESSION_INVALID" } }
        }
        return this.grant(credential.next!)
    }

    fetch = async (url: string, init: RequestInit): Promise<unknown> => {
        const action = /^\/api\/session\/(exchange|refresh|logout)$/.exec(url)?.[1] as Action | undefined
        if (!action) throw new Error(`unexpected request ${url}`)
        this.calls.push({ action, init, at: Date.now() })
        const aborted = new Promise<never>((_, reject) =>
            init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
        )
        const how = this.next[action]?.shift() ?? this.always[action]
        await Promise.resolve()
        if (how === "offline") throw new TypeError("Failed to fetch")
        if (how === "page") return { ok: true, status: 200, json: async () => JSON.parse("<html>") }
        if (typeof how === "object" && "status" in how) {
            return { ok: how.status < 300, status: how.status, json: async () => ({ code: how.code }) }
        }
        const answer = this.carryOut(action, init, this.cookie)
        if (how === "lost") return aborted
        if (typeof how === "object") await Promise.race([aborted, new Promise((resolve) => setTimeout(resolve, how.after))])
        // The browser takes the new cookie when the answer arrives.
        if (answer.cookie !== undefined) this.cookie = answer.cookie
        return { ok: answer.status < 300, status: answer.status, json: async () => answer.body }
    }
}

/* ---------- the browser ---------- */

type Listener = { type: string; run: (event: Record<string, unknown>) => void; capture: boolean }
export class FakeTarget {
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

/** A DOM just large enough for React, as in agreements.test.tsx. */
export class FakeNode extends FakeTarget {
    childNodes: FakeNode[] = []
    parentNode: FakeNode | null = null
    nodeValue: string | null = null
    namespaceURI = "http://www.w3.org/1999/xhtml"
    style: Record<string, unknown> = { setProperty: () => {} }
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
    setAttribute() {}
    setAttributeNS() {}
    removeAttribute() {}
}
export class FakeDocument extends FakeNode {
    oninput = null
    cookie = ""
    visibilityState = "visible"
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
}

export class FakeStorage {
    data = new Map<string, string>()
    get length() {
        return this.data.size
    }
    key = (index: number) => [...this.data.keys()][index] ?? null
    getItem = (key: string) => this.data.get(key) ?? null
    setItem = (key: string, value: string) => void this.data.set(key, value)
    removeItem = (key: string) => void this.data.delete(key)
}

class FakeLocks {
    private held = false
    private waiting: (() => void)[] = []
    request = async (_name: string, { signal }: { signal: AbortSignal }, run: () => Promise<unknown>) => {
        await new Promise<void>((resolve, reject) => {
            const enter = () => {
                this.held = true
                resolve()
            }
            if (!this.held) return enter()
            this.waiting.push(enter)
            signal.addEventListener("abort", () => {
                this.waiting = this.waiting.filter((item) => item !== enter)
                reject(new DOMException("aborted", "AbortError"))
            })
        })
        try {
            return await run()
        } finally {
            this.held = false
            this.waiting.shift()?.()
        }
    }
}

export function openBrowser({ webLocks = true } = {}) {
    const local = new FakeStorage()
    const tab = new FakeStorage()
    const page = new FakeDocument()
    const server = new SessionServer()
    const location = {
        pathname: "/my",
        search: "",
        hash: "",
        reload: vi.fn(),
        assign: vi.fn(),
    }
    const window = Object.assign(new FakeTarget(), {
        document: page,
        localStorage: local,
        sessionStorage: tab,
        location,
        history: {
            state: { __NA: true } as unknown,
            replaceState: vi.fn((state: unknown, _title: string, url: string) => {
                Object.assign(location, { pathname: url, search: "", hash: "" })
                window.history.state = state
            }),
        },
        HTMLIFrameElement: class {},
        setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
        clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
    })
    page.defaultView = window
    vi.stubGlobal("window", window)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", local)
    vi.stubGlobal("sessionStorage", tab)
    vi.stubGlobal("navigator", { userAgent: "", ...(webLocks ? { locks: new FakeLocks() } : {}) })
    vi.stubGlobal("fetch", server.fetch)

    return {
        local,
        tab,
        page,
        window,
        location,
        server,
        stored: () => (JSON.parse(local.getItem(AUTH_KEY) ?? "null")?.state ?? {}) as { token?: string | null; renewable?: boolean },
        /** The storage event that the other tabs get, with what was there before. */
        tell: (oldValue: string | null, newValue = local.getItem(AUTH_KEY)) => window.emit("storage", { key: AUTH_KEY, oldValue, newValue }),
        /** A page of its own: its modules share nothing with the other tabs but the browser. Loading again is a new tab too. */
        openTab: async () => {
            vi.resetModules()
            const store = (await import("@/store/authStore")).useAuthStore
            const renewal = await import("@/lib/session/renewal")
            const session = await import("@/lib/session/sessionApi")
            const token = await import("@/lib/session/token")
            return {
                ...renewal,
                ...session,
                ...token,
                store,
                login: () => store.getState(),
                signIn: (uid: string) => renewal.signInWithCode(server.code(uid), (value) => {
                    store.getState().setToken(value, { renewable: true })
                    return true
                }),
            }
        },
    }
}

/** The clock moves, but no timer runs: the device was asleep. */
export const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms)
export const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/** Lets the timers run that `promise` waits for. */
export async function finish<T>(promise: Promise<T>, within = 2 * MINUTE): Promise<T> {
    let done = false
    const settled = promise.finally(() => (done = true))
    settled.catch(() => {})
    for (let spent = 0; !done && spent <= within; spent += 500) await pass(spent === 0 ? 0 : 500)
    if (!done) throw new Error(`still waiting after ${within} ms`)
    return settled
}
