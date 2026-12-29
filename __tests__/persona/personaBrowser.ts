import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios"
import { vi } from "vitest"
import type { Persona } from "@/lib/persona/persona"
import { ACCOUNT_CUTOVER_KEY } from "@/utils/accountCutover"
import { A, AUTH_KEY, FakeDocument, FakeStorage, FakeTarget, HOUR, MINUTE, SessionServer, tokenFor, uidOf } from "../auth/sessionHarness"
import { READY } from "../admin-sandbox-server"

/*
 * One browser for the pages of the test roles, and a backend that follows ROLE-contract.md. A page load is a fresh set of
 * modules on the same storage, as in a browser; `went` is where the page asked to go. Nothing reaches a network. All
 * accounts and tokens are synthetic.
 */

export const API = "https://backend.example.invalid"
export const HEADER = "X-FitCore-Sandbox"
export const OWNER = A
export const UID: Record<Persona, string> = {
    TRAINER: "11111111-aaaa-4aaa-8aaa-000000000001",
    MEMBER_1: "22222222-aaaa-4aaa-8aaa-000000000002",
    MEMBER_2: "33333333-aaaa-4aaa-8aaa-000000000003",
    MEMBER_3: "44444444-aaaa-4aaa-8aaa-000000000004",
    MEMBER_4: "55555555-aaaa-4aaa-8aaa-000000000005",
    MEMBER_5: "66666666-aaaa-4aaa-8aaa-000000000006",
    MEMBER_6: "77777777-aaaa-4aaa-8aaa-000000000007",
    MEMBER_7: "88888888-aaaa-4aaa-8aaa-000000000008",
    MEMBER_8: "99999999-aaaa-4aaa-8aaa-000000000009",
    MEMBER_9: "aaaaaaaa-aaaa-4aaa-8aaa-00000000000a",
    MEMBER_10: "bbbbbbbb-aaaa-4aaa-8aaa-00000000000b",
}
export const ENTER = "POST /api/v1/admin/sandbox/enter"
export const RESET = "POST /api/v1/admin/sandbox/reset"
export const PERSONA_KEY = "fitcore_persona"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const claims = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as { uid: string; exp: number }
const isOver = (token: string) => claims(token).exp * 1000 <= Date.now()
let issued = 0
export const roleToken = (persona: Persona, { uid = UID[persona], lifetime = 15 * MINUTE, sandbox = persona as string | null } = {}) => {
    const now = Date.now()
    const body = { sub: uid, uid, aep: 1, sandbox, iat: Math.floor(now / 1000), exp: Math.floor((now + lifetime) / 1000), ref: `r${++issued}` }
    return `${encode({ alg: "none" })}.${encode(body)}.sig`
}

/** GET /api/profile/me. The app does not accept one without an email (utils/responseGuard). */
export const profileOf = (userId: string, patch: object = {}) => ({
    userId,
    email: `${userId.slice(0, 4)}@example.invalid`,
    nickname: "닉네임",
    goalType: "muscle_gain",
    profileImageUrl: null,
    ...patch,
})

/* ---------- the server ---------- */

export interface Sent {
    /** "METHOD /path?query" */
    call: string
    /** Whose token it carried: a role, "OWNER", or "NOBODY". */
    as: Persona | "OWNER" | "NOBODY"
    token: string
    /** The sandbox request header, which no page of a role may send. */
    header: string | null
    cookies: boolean
    body: unknown
}
export interface Reply {
    status?: number
    data?: unknown
    /** What the response header says; null for none. */
    echo?: string | null
}
type Answer = Reply | ((sent: Sent) => Reply | Promise<Reply>)
type EnterAnswer = { accessToken: string; persona: string; userId: string; expiresAt: string }

export class RoleServer {
    readonly session = new SessionServer()
    /** Requests of the app's HTTP client. */
    sent: Sent[] = []
    /** Requests to the sandbox controls. */
    controls: Sent[] = []
    /** Owner tokens the server turns down although they look good. */
    refusedOwner = new Set<string>()
    uids = { ...UID }
    lifetime = 15 * MINUTE
    /** Instead of the real answer of /enter. */
    onEnter: ((answer: EnterAnswer, persona: Persona) => unknown) | null = null
    /** For requests nobody gave an answer for. Without it they get a text that names the asking account. */
    elsewhere: Reply | null = null
    private answers = new Map<string, Answer>()
    private roles = new Map<string, Persona>()

    on = (call: string, answer: Answer) => void this.answers.set(call, answer)
    /** Ends all tokens of the roles, as a reset or the end of the owner's session does. */
    endRoles = () => this.roles.clear()
    entered = () => this.controls.filter(({ call }) => call === ENTER)
    calls = () => this.sent.map(({ call }) => call)

    private whose(token: string): Sent["as"] {
        const role = this.roles.get(token)
        if (role) return role
        return token && uidOf(token) === OWNER ? "OWNER" : "NOBODY"
    }
    private record(list: Sent[], method: string, url: string, headers: { get: (name: string) => unknown }, cookies: boolean, body: unknown): Sent {
        const token = String(headers.get("Authorization") ?? "").replace("Bearer ", "")
        const header = headers.get(HEADER)
        const sent = { call: `${method.toUpperCase()} ${url}`, as: this.whose(token), token, header: header == null ? null : String(header), cookies, body }
        list.push(sent)
        return sent
    }

    fetch = async (url: string, init: RequestInit): Promise<unknown> => {
        if (url.startsWith("/api/session/")) return this.session.fetch(url, init)
        if (!url.startsWith(`${API}/api/v1/admin/sandbox`)) throw new Error(`unexpected request ${url}`)
        const body: unknown = init.body === undefined ? undefined : JSON.parse(String(init.body))
        const sent = this.record(this.controls, init.method!, url.slice(API.length), new Headers(init.headers), init.credentials !== "omit", body)
        await Promise.resolve()
        const answer = this.answers.get(sent.call)
        const reply = typeof answer === "function" ? await answer(sent) : (answer ?? this.control(sent))
        if (init.signal?.aborted) throw new DOMException("aborted", "AbortError")
        const { status = 200, data } = reply
        return new Response(data === undefined ? null : JSON.stringify(data), { status })
    }
    private control({ call, as, token, header, body }: Sent): Reply {
        if (as !== "OWNER" || header !== null) return { status: 403, data: { code: "SANDBOX_ROUTE_BLOCKED" } }
        if (this.refusedOwner.has(token) || isOver(token)) return { status: 401 }
        if (call === RESET) this.endRoles()
        if (call !== ENTER) return { data: READY }
        const { persona } = body as { persona: Persona }
        const lifetime = Math.min(this.lifetime, claims(token).exp * 1000 - Date.now())
        const accessToken = roleToken(persona, { uid: this.uids[persona], lifetime })
        this.roles.set(accessToken, persona)
        const answer = { accessToken, persona, userId: this.uids[persona], expiresAt: new Date(claims(accessToken).exp * 1000).toISOString() }
        return { data: this.onEnter ? this.onEnter(answer, persona) : answer }
    }

    adapter = async (config: InternalAxiosRequestConfig) => {
        const sent = this.record(this.sent, config.method ?? "get", config.url ?? "", config.headers, config.withCredentials === true, config.data)
        await Promise.resolve()
        const { status = 200, data, echo = sent.as } = await this.answer(sent)
        const headers = new AxiosHeaders(echo === null || echo === "OWNER" || echo === "NOBODY" ? {} : { [HEADER.toLowerCase()]: echo })
        const response = { data, status, statusText: "", headers, config }
        if (status >= 300) throw new AxiosError(`status ${status}`, "ERR_BAD_REQUEST", config, null, response)
        return response
    }
    private async answer(sent: Sent): Promise<Reply> {
        if (sent.header !== null) return { status: 403, data: { code: "SANDBOX_HEADER_MIXED" } }
        if (sent.as === "NOBODY" || isOver(sent.token)) return { status: 401, data: { code: "SANDBOX_TOKEN_INVALID" } }
        const answer = this.answers.get(sent.call) ?? this.answers.get(sent.call.split("?")[0])
        if (answer) return typeof answer === "function" ? answer(sent) : answer
        const { as } = sent
        if (sent.call === "GET /api/trainer/me") {
            return { data: { role: as === "OWNER" ? "ADMIN" : as === "TRAINER" ? "TRAINER" : "MEMBER", applicationStatus: "NONE", owner: as === "OWNER" } }
        }
        if (sent.call === "GET /api/profile/me") {
            return { data: profileOf(as === "OWNER" ? OWNER : this.uids[as as Persona], { nickname: `${as} 닉네임` }) }
        }
        return this.elsewhere ?? { data: `${as} data` }
    }
}

/* ---------- the browser ---------- */

/** Web Locks with names, shared locks and `ifAvailable`. */
class FakeLocks {
    private held = new Map<string, ("shared" | "exclusive")[]>()
    private waiting: { name: string; mode: "shared" | "exclusive"; start: () => void }[] = []

    private free(name: string, mode: "shared" | "exclusive") {
        const held = this.held.get(name) ?? []
        return held.length === 0 || (mode === "shared" && !held.includes("exclusive"))
    }
    request = async (
        name: string,
        options: { mode?: "shared" | "exclusive"; ifAvailable?: boolean; signal?: AbortSignal },
        run: (lock: object | null) => unknown,
    ) => {
        const { mode = "exclusive", ifAvailable, signal } = options
        if (!this.free(name, mode)) {
            if (ifAvailable) return run(null)
            await new Promise<void>((start, reject) => {
                const item = { name, mode, start }
                this.waiting.push(item)
                signal?.addEventListener("abort", () => {
                    this.waiting = this.waiting.filter((other) => other !== item)
                    reject(new DOMException("aborted", "AbortError"))
                })
            })
        }
        this.held.set(name, [...(this.held.get(name) ?? []), mode])
        try {
            return await run({ name })
        } finally {
            const held = this.held.get(name)!
            held.splice(held.indexOf(mode), 1)
            const next = this.waiting.findIndex((item) => this.free(item.name, item.mode))
            if (next >= 0) this.waiting.splice(next, 1)[0].start()
        }
    }
}

type FakeWindow = FakeTarget & Record<string, unknown>
type Target = Pick<FakeTarget, "listeners">

export function openPersonaBrowser(given: { window?: FakeWindow; document?: Target } = {}) {
    const local = new FakeStorage()
    // The one-time reset of the device (utils/accountCutover) has been. It would drop the login of these tests.
    local.setItem(ACCOUNT_CUTOVER_KEY, "done")
    const server = new RoleServer()
    const document = (given.document ?? new FakeDocument()) as FakeDocument
    /** Where the page asked to go, in this order. It runs on until `follow` loads the next one. */
    const went: string[] = []
    const go = vi.fn((path: string) => void went.push(path))
    const location = {
        origin: "https://app.example.invalid",
        protocol: "https:",
        host: "app.example.invalid",
        pathname: "/admin/sandbox",
        search: "",
        hash: "",
        href: "https://app.example.invalid/admin/sandbox",
        assign: go,
        replace: go,
        reload: vi.fn(() => void went.push("reload")),
    }
    const window = Object.assign(given.window ?? (new FakeTarget() as FakeWindow), {
        document,
        location,
        localStorage: local,
        sessionStorage: new FakeStorage(),
        history: { state: null, replaceState: () => {} },
        setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
        clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
        setInterval: (run: () => void, ms: number) => setInterval(run, ms),
        clearInterval: (timer: ReturnType<typeof setInterval>) => clearInterval(timer),
    })
    vi.stubGlobal("window", window)
    vi.stubGlobal("document", document)
    vi.stubGlobal("localStorage", local)
    vi.stubGlobal("sessionStorage", window.sessionStorage)
    vi.stubGlobal("navigator", { userAgent: "", onLine: true, locks: new FakeLocks() })
    vi.stubGlobal("fetch", server.fetch)

    const emit = (target: Target, type: string, data: object = {}) => {
        const event = { type, target, defaultPrevented: false, preventDefault: () => void (event.defaultPrevented = true), stopPropagation: () => {}, ...data }
        for (const item of [...target.listeners]) if (item.type === type) item.run(event)
        return event
    }

    /** One page load at `path`, in the tab that is in front. */
    const load = async (path: string) => {
        window.listeners = []
        document.listeners = []
        const { pathname, search } = new URL(path, location.origin)
        Object.assign(location, { pathname, search, href: `${location.origin}${path}` })
        vi.resetModules()
        const page = await import("@/lib/persona/page")
        const enter = await import("@/lib/persona/enter")
        const storage = await import("@/lib/persona/storage")
        const token = await import("@/lib/session/token")
        const session = await import("@/lib/session/sessionApi")
        const renewal = await import("@/lib/session/renewal")
        const store = (await import("@/store/authStore")).useAuthStore
        const api = (await import("@/lib/axios/AxiosController")).default
        api.defaults.adapter = server.adapter as never
        return { ...page, ...enter, ...storage, ...token, ...session, ...renewal, store, api, login: () => store.getState() }
    }

    return {
        local,
        server,
        window,
        document,
        location,
        went,
        load,
        emit: (type: string, data?: object) => emit(window, type, data),
        emitOnDocument: (type: string, data?: object) => emit(document, type, data),
        /** The page load that the current page asked for. */
        follow: async () => {
            const path = went.at(-1)
            if (!path) throw new Error("the page did not go anywhere")
            went.length = 0
            return load(path === "reload" ? location.pathname : path)
        },
        tab: () => window.sessionStorage,
        /** Puts another tab in front: a new one, or one that `tab` returned. The page of the last one is not used any more. */
        showTab: (storage = new FakeStorage()) => {
            Object.assign(window, { sessionStorage: storage })
            vi.stubGlobal("sessionStorage", storage)
        },
        /** The other tabs hear of a change of localStorage; this one is told as one of them. */
        tell: (key: string | null) => emit(window, "storage", { key, oldValue: null, newValue: key && local.getItem(key) }),
        /** The saved login of the real owner, with a session behind the cookie. */
        signInOwner: ({ uid = OWNER, renewable = true, lifetime = HOUR } = {}) => {
            const token = tokenFor(uid, { lifetime })
            local.setItem(AUTH_KEY, JSON.stringify({ state: { token, user: null, renewable }, version: 0 }))
            if (renewable) server.session.plantCookie(uid)
            return token
        },
        /** Everything in localStorage, to compare byte by byte. */
        shared: () => JSON.stringify([...local.data.entries()].sort()),
        record: () => JSON.parse(window.sessionStorage.getItem(PERSONA_KEY) ?? "null") as Record<string, unknown> | null,
        /** What the app keeps for a role in this tab. */
        roleData: () => [...window.sessionStorage.data.keys()].filter((key) => key.startsWith("fitcore_persona_data:")),
    }
}

export type PersonaBrowser = ReturnType<typeof openPersonaBrowser>
export type LoadedPage = Awaited<ReturnType<PersonaBrowser["load"]>>
