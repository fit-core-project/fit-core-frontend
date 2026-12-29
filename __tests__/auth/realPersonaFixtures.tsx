/*
 * The real app in one simulated browser, in front of an API that follows ROLE-contract.md. Nothing here knows how the app
 * switches roles: it only sees requests, the screen, the storage and the session server. All accounts are synthetic.
 *
 * - One API stands behind both ways out of the app (axios and fetch). It tells who is asking by the Bearer token alone.
 * - A persona's token opens exactly the routes of the contract. Everything else is refused and noted in `blocked`.
 * - The page is the real root layout. A full page load starts new modules, a router move keeps them.
 */
import { act, useMemo, useSyncExternalStore, type ComponentType, type ReactElement, type ReactNode } from "react"
import axios, { AxiosError, AxiosHeaders, CanceledError, type InternalAxiosRequestConfig } from "axios"
import { vi } from "vitest"
import { PRIVACY_VERSION, TERMS_VERSION } from "@/app/terms/version"
import { getKstToday } from "@/utils/date"
import { A, B, FakeDocument, FakeNode, FakeStorage, MINUTE, openBrowser } from "./sessionHarness"

export const BASE = "https://backend.example.invalid"
export const APP = "https://app.example.invalid"
export const SANDBOX = "X-FitCore-Sandbox"

/* ---------- who there is ---------- */

export const PERSONAS = ["TRAINER", "MEMBER_1", "MEMBER_2"] as const
export type Persona = (typeof PERSONAS)[number]
export type Who = "OWNER" | "STRANGER" | Persona
export const LABEL: Record<Persona, string> = { TRAINER: "트레이너", MEMBER_1: "회원 1", MEMBER_2: "회원 2" }

/** What only this person's own data contains. None of it is part of another one or of a label of the app. */
export const PERSON: Record<Who, { uid: string; nickname: string; email: string; image: string | null }> = {
    OWNER: { uid: A, nickname: "실소유자닉", email: "owner@example.invalid", image: "https://img.example.invalid/owner.png" },
    STRANGER: { uid: B, nickname: "다른실계정닉", email: "stranger@example.invalid", image: null },
    TRAINER: { uid: "11111111-0000-4000-8000-00000000000a", nickname: "합성코치닉", email: "trainer@sandbox.invalid", image: null },
    MEMBER_1: { uid: "11111111-0000-4000-8000-00000000000b", nickname: "합성하나닉", email: "one@sandbox.invalid", image: "https://img.example.invalid/one.png" },
    MEMBER_2: { uid: "11111111-0000-4000-8000-00000000000c", nickname: "합성둘닉", email: "two@sandbox.invalid", image: null },
}
export const isPersona = (who: Who | null): who is Persona => PERSONAS.some((persona) => persona === who)
export const others = (who: Who) => (Object.keys(PERSON) as Who[]).filter((other) => other !== who)

/* ---------- tokens ---------- */

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
export const claimsOf = (token: string): Record<string, unknown> => {
    try {
        return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as Record<string, unknown>
    } catch {
        return {}
    }
}
const withClaims = (token: string, claims: object) => `${token.split(".")[0]}.${encode({ ...claimsOf(token), ...claims })}.sig`
/** The session server knows no pictures. The real one puts the picture of the account into its token. */
const withPicture = (token: string) => {
    const person = Object.values(PERSON).find(({ uid }) => uid === claimsOf(token).uid)
    return withClaims(token, { profileImage: person?.image ?? null })
}

/* ---------- the API ---------- */

export interface Sent {
    /** "METHOD /path", without the query. */
    call: string
    query: string
    who: Who | null
    token: string | null
    /** The value of X-FitCore-Sandbox, or null when it was not sent. */
    header: string | null
    headers: Record<string, string>
    body: unknown
    at: number
    aborted: () => boolean
}
export interface Reply {
    status?: number
    body?: unknown
    /** What the answer says about the applied persona. The one that asked unless given; null for no such header. */
    echo?: string | null
    /** Never arrives, although the server may have done it. */
    lost?: true
}
type Answer = Reply | ((sent: Sent) => Reply | Promise<Reply>)

const under = (...roots: string[]) => new RegExp(`^/api/(${roots.join("|")})(/|$)`)
/** The routes of ROLE-contract.md. Whole areas for every method, then the single routes. */
const AREAS = under("diet-logs", "nutrition-targets", "programs", "routines", "workouts", "ai", "trainer", "weight")
const ROUTES = [
    /^(GET|PUT) \/api\/profile\/me$/,
    /^GET \/api\/profile\/check-nickname\/[^/]+$/,
    /^GET \/api\/users\//,
    /^GET \/api\/exercises\//,
    /^GET \/api\/v1\/ai\/readiness$/,
]
export const isContractRoute = (call: string) => {
    const [, path] = call.split(" ")
    return AREAS.test(path) || ROUTES.some((route) => route.test(call))
}

const page = (content: unknown[]) => ({ content, number: 0, size: 20, totalPages: 1, totalElements: content.length, last: true, first: true })
/** The answer to GET /api/workouts/recent. */
export const workoutsOf = (who: Who) =>
    page([{ sessionId: `s-${who}`, workoutDate: getKstToday(), routineName: `${PERSON[who].nickname}의 운동`, durationMin: 30, sets: [] }])
const READY_STATE = {
    ready: true,
    personas: PERSONAS.map((key) => ({ key, role: key === "TRAINER" ? "TRAINER" : "MEMBER", nickname: PERSON[key].nickname })),
}
export const membership = (applicationId: string, status: string, partnerAlias: string) => ({
    applicationId,
    status,
    partnerAlias,
    linkId: status === "ACTIVE" ? `link-${applicationId}` : null,
    createdAt: "2026-12-29T03:00:00Z",
})

export class Api {
    sent: Sent[] = []
    /** What a persona's token asked for outside of the contract, and paths that this API does not have. */
    blocked: string[] = []
    unknown: string[] = []
    ready = true
    /** The account behind each persona. The server decides, so it can change. */
    uid: Record<Persona, string> = { TRAINER: PERSON.TRAINER.uid, MEMBER_1: PERSON.MEMBER_1.uid, MEMBER_2: PERSON.MEMBER_2.uid }
    /** Tokens the server no longer takes. */
    refused = new Set<string>()
    private issued = new Map<string, { persona: Persona; endsAt: number }>()
    private answers = new Map<string, Answer>()
    private profiles = new Map<Who, Record<string, unknown>>()
    private count = 0

    /** Replaces the answer to "METHOD /path" from now on, for everybody or for `who`. Null brings the usual one back. */
    on(call: string, answer: Answer | null, who?: Who) {
        const key = who ? `${who} ${call}` : call
        if (answer) this.answers.set(key, answer)
        else this.answers.delete(key)
    }
    /** Holds an answer back until the returned function is called. Without a reply it is the usual one. */
    hold(call: string, who?: Who) {
        const key = who ? `${who} ${call}` : call
        let release!: (reply: Reply | null) => void
        const reply = new Promise<Reply | null>((resolve) => (release = resolve))
        this.answers.set(key, async (sent) => (await reply) ?? this.usual(sent))
        return (late: Reply | null = null) => {
            this.answers.delete(key)
            release(late)
        }
    }
    /** A good token of `persona`, as the server gives it out. */
    issue(persona: Persona, lifetime = 15 * MINUTE): string {
        const now = Date.now()
        const exp = Math.floor((now + lifetime) / 1000)
        // Only the claims that the contract names: no picture, no address and no role of the app.
        const token = `${encode({ alg: "none" })}.${encode({
            sub: this.uid[persona],
            uid: this.uid[persona],
            aep: 1,
            sandbox: persona,
            iat: Math.floor(now / 1000),
            exp,
            ref: `reference-${++this.count}`,
        })}.sig`
        this.issued.set(token, { persona, endsAt: exp * 1000 })
        return token
    }
    isPersonaToken = (token: string | null) => token !== null && this.issued.has(token)
    /** A token of a persona, old or new, is somewhere in `text`. */
    namesPersonaToken = (text: string) => [...this.issued.keys()].some((token) => text.includes(token))
    /** Ends every token of the personas, as a reset does. */
    revokePersonas() {
        for (const token of this.issued.keys()) this.refused.add(token)
    }

    /** Who a token stands for right now. The claims of a persona's token are not enough: it must have been given out. */
    identify(token: string | null): Who | null {
        if (!token || this.refused.has(token)) return null
        const given = this.issued.get(token)
        if (given) return given.endsAt > Date.now() ? given.persona : null
        const { uid, exp } = claimsOf(token)
        if (typeof exp !== "number" || exp * 1000 <= Date.now()) return null
        return uid === A ? "OWNER" : uid === B ? "STRANGER" : null
    }

    calls = (who?: Who | null) => this.sent.filter((sent) => who === undefined || sent.who === who).map(({ call }) => call)
    of = (call: string) => this.sent.filter((sent) => sent.call === call)
    enters = () => this.of("POST /api/v1/admin/sandbox/enter")
    /** Starts the record anew. */
    forget() {
        this.sent = []
    }

    async handle(method: string, url: URL, headers: Record<string, string>, body: unknown, signal?: AbortSignal | null) {
        const named = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), String(value)]))
        const token = /^Bearer (.+)$/.exec(named.authorization ?? "")?.[1] ?? null
        const sent: Sent = {
            call: `${method.toUpperCase()} ${url.pathname}`,
            query: url.search,
            who: this.identify(token),
            token,
            header: named[SANDBOX.toLowerCase()] ?? null,
            headers: named,
            body,
            at: Date.now(),
            aborted: () => signal?.aborted === true,
        }
        this.sent.push(sent)
        await Promise.resolve()
        const answer = this.answers.get(`${sent.who} ${sent.call}`) ?? this.answers.get(sent.call)
        const reply = answer === undefined ? this.usual(sent) : typeof answer === "function" ? await answer(sent) : answer
        const applied = isPersona(sent.who) ? sent.who : sent.who === "OWNER" ? sent.header : null
        return { status: 200, ...reply, echo: reply.echo === undefined ? applied : reply.echo }
    }

    private usual(sent: Sent): Reply {
        const { call, who, header, token } = sent
        // An ended token of a persona is refused on public routes as well.
        if (who === null && this.isPersonaToken(token)) return { status: 401, body: { code: "SANDBOX_TOKEN_INVALID" }, echo: null }
        if (call === "GET /api/ai/health") return { body: { ai: "up", llm: "up" } }
        if (who === null) return { status: 401, body: { code: "UNAUTHORIZED" }, echo: null }
        if (isPersona(who)) {
            const refusal = header !== null ? "SANDBOX_HEADER_MIXED" : isContractRoute(call) ? null : "SANDBOX_ROUTE_BLOCKED"
            if (!refusal) return this.data(who, sent)
            this.blocked.push(`${who} ${call}`)
            return { status: 403, body: { code: refusal }, echo: null }
        }
        if (call.includes(" /api/v1/admin/sandbox")) return this.control(sent)
        // The old panel: the owner's token with the header.
        if (who === "OWNER" && header !== null) {
            return isPersona(header as Who) ? this.data(header as Persona, sent) : { status: 400, body: { code: "SANDBOX_HEADER_INVALID" }, echo: null }
        }
        return this.data(who, sent)
    }

    private control({ call, who, token, header, headers, body }: Sent): Reply {
        if (who !== "OWNER" || header !== null) return { status: 403, body: { code: "FORBIDDEN" }, echo: null }
        const state = () => ({ body: this.ready ? READY_STATE : { ready: false, personas: [] } })
        switch (call) {
            case "GET /api/v1/admin/sandbox":
                return state()
            case "POST /api/v1/admin/sandbox":
                this.ready = true
                return state()
            case "POST /api/v1/admin/sandbox/reset":
                if ((body as { confirmed?: unknown } | null)?.confirmed !== true) return { status: 400 }
                this.revokePersonas()
                this.profiles.clear()
                return state()
            case "POST /api/v1/admin/sandbox/enter": {
                const { persona, ...more } = (body ?? {}) as { persona?: Persona }
                if (!(headers["content-type"] ?? "").startsWith("application/json") || !isPersona(persona ?? null) || Object.keys(more).length > 0) {
                    return { status: 400, body: { code: "C001" } }
                }
                if (!this.ready) return { status: 409, body: { code: "SANDBOX_NOT_READY" } }
                // It never outlives the owner's token that asked for it.
                return this.entered(persona!, Math.min(15 * MINUTE, Number(claimsOf(token!).exp) * 1000 - Date.now()))
            }
        }
        this.unknown.push(call)
        return { status: 404 }
    }
    /**
     * The answer to an accepted enter request. The contract promises the name of the role in the header only for what is
     * asked with the token itself, so this one goes without.
     */
    entered(persona: Persona, lifetime = 15 * MINUTE): Reply & { body: Record<string, string> } {
        const accessToken = this.issue(persona, lifetime)
        const expiresAt = new Date(this.issued.get(accessToken)!.endsAt).toISOString()
        return { body: { accessToken, persona, userId: this.uid[persona], expiresAt }, echo: null }
    }

    private profile(who: Who) {
        const { uid, nickname, email, image } = PERSON[who]
        const id = isPersona(who) ? this.uid[who] : uid
        const usual = { userId: id, email, name: `${nickname}이름`, nickname, profileImageUrl: image, goalType: "strength", bodyCompositionSnapshot: [], notes: "" }
        return { ...usual, ...this.profiles.get(who) }
    }

    private data(who: Who, { call, body }: Sent): Reply {
        const { nickname } = PERSON[who]
        const trainer = who === "TRAINER"
        switch (call) {
            case "GET /api/profile/me":
                return { body: this.profile(who) }
            case "PUT /api/profile/me":
                this.profiles.set(who, { ...this.profiles.get(who), ...(body as object) })
                return { body: this.profile(who) }
            case "GET /api/trainer/me":
                return { body: { role: who === "OWNER" ? "ADMIN" : trainer ? "TRAINER" : "MEMBER", applicationStatus: "NONE", owner: who === "OWNER" } }
            case "GET /api/trainer/relationships":
                return who === "OWNER" ? { status: 403 } : { body: { role: trainer ? "TRAINER" : "MEMBER", relationships: [], transfers: [] } }
            case "GET /api/trainer/members":
                return trainer ? { body: [membership("a1", "PENDING", `${nickname}의 신청자`)] } : { status: 403 }
            case "GET /api/trainer/members/capacity":
                return trainer ? { body: { maxMembers: 10, activeCount: 1, remaining: 9 } } : { status: 403 }
            case "GET /api/trainer/care":
                return trainer ? { body: { today: getKstToday(), members: [] } } : { status: 403 }
            case "POST /api/trainer/members/code":
                return trainer ? { body: { code: `CODE-${++this.count}`, expiresAt: "2026-12-30T03:00:00Z" } } : { status: 403 }
            case "GET /api/trainer/members/applications":
                return trainer ? { status: 403 } : { body: [membership("b1", "PENDING", `${nickname}의 담당`)] }
            case "GET /api/trainer/links":
            case "GET /api/trainer/invites":
                return { body: [] }
            case "GET /api/trainer/ai-budget/me":
                return {
                    body: {
                        approved: true, enabled: true, dayKst: getKstToday(), blockReason: null,
                        quotaScope: isPersona(who) ? "SANDBOX" : "ACCOUNT", limits: [{ feature: "DIET", limit: 10, used: 1, remaining: 9 }],
                    },
                }
            case "GET /api/workouts/recent":
                return { body: workoutsOf(who) }
            case "GET /api/workouts/attendance":
            case "GET /api/workouts/prs":
            case "GET /api/diet-logs/daily-summary":
                return { body: [] }
            case "GET /api/v1/ai/readiness":
                return { body: { paidReady: true, readyFeatures: ["ROUTINE", "DIET", "WORKOUT", "SUPPLEMENT"] } }
            case "GET /api/routines/finals":
                return { body: page([]) }
            case "GET /api/diet-logs/summary":
                return { body: { date: getKstToday(), items: [] } }
            case "GET /api/nutrition-targets/me":
                return { body: { kcalGoal: 2000 } }
            case "GET /api/programs/active":
                return { body: null }
        }
        if (!isPersona(who)) {
            switch (call) {
                case "GET /api/v1/auth/agreements":
                    return { body: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, accepted: true } }
                // Closed to a persona like the rest of /api/v1/auth, so one that asks ends up in `blocked`.
                case "GET /api/v1/auth/mode": {
                    const owner = who === "OWNER"
                    return {
                        body: {
                            mode: owner ? "ADMIN" : "MEMBER", availableModes: owner ? ["MEMBER", "TRAINER", "ADMIN"] : ["MEMBER"],
                            accountRole: owner ? "ADMIN" : "MEMBER", owner, grants: [], mfa: { required: false, verified: false, verifiedUntil: null },
                            access: { trainer: false, admin: owner, operator: false, research: false },
                        },
                    }
                }
                case "GET /api/v1/auth/owner-link/providers":
                    return { body: { providers: ["google"], linkedProviders: ["kakao", "naver", "email"], currentProvider: "kakao", owner: who === "OWNER" } }
                // A role never gets here: the call would be unknown, which fails the test.
                case "GET /api/v1/auth/email/link":
                    return { body: { email: PERSON[who].email } }
                case "POST /api/admin/accounts/search":
                    return who === "OWNER" ? { body: page([]) } : { status: 403 }
            }
        }
        this.unknown.push(`${who} ${call}`)
        return { status: 404 }
    }
}

/* ---------- the page ---------- */

type Grant = { mode: "exclusive" | "shared"; start: () => void }
/** Web Locks by name, shared or not. The one of sessionHarness is a single lock for all names. */
class Locks {
    private held = new Map<string, Grant["mode"][]>()
    private waiting = new Map<string, Grant[]>()

    private admit(name: string) {
        const queue = this.waiting.get(name) ?? []
        const held = this.held.get(name) ?? []
        while (queue.length > 0 && (held.length === 0 || (queue[0].mode === "shared" && held[0] === "shared"))) {
            const { mode, start } = queue.shift()!
            held.push(mode)
            start()
        }
        this.held.set(name, held)
        this.waiting.set(name, queue)
    }
    request = async (name: string, options: LockOptions | LockGrantedCallback<unknown>, run?: LockGrantedCallback<unknown>): Promise<unknown> => {
        const { mode = "exclusive", signal, ifAvailable = false } = typeof options === "function" ? {} : options
        const work = typeof options === "function" ? options : run!
        if (signal?.aborted) throw new DOMException("aborted", "AbortError")
        const granted = await new Promise<boolean>((resolve, reject) => {
            const grant: Grant = { mode, start: () => resolve(true) }
            this.waiting.set(name, [...(this.waiting.get(name) ?? []), grant])
            this.admit(name)
            const leave = () => {
                const queue = this.waiting.get(name)!
                if (!queue.includes(grant)) return false
                this.waiting.set(name, queue.filter((item) => item !== grant))
                return true
            }
            if (ifAvailable && leave()) resolve(false)
            signal?.addEventListener("abort", () => leave() && reject(new DOMException("aborted", "AbortError")))
        })
        if (!granted) return work(null)
        try {
            return await work({ name, mode })
        } finally {
            const held = this.held.get(name)!
            held.splice(held.indexOf(mode), 1)
            this.admit(name)
        }
    }
}

export class El extends FakeNode {
    value = ""
    checked = false
    selected = false
    type = ""
    private attributes = new Map<string, string>()
    get disabled() {
        return this.attributes.has("disabled")
    }
    get id() {
        return this.getAttribute("id") ?? ""
    }
    get options() {
        return walk(this, true).filter((el) => el.tagName === "OPTION")
    }
    setAttribute(name = "", value: unknown = "") {
        this.attributes.set(name.toLowerCase(), String(value))
    }
    removeAttribute(name = "") {
        this.attributes.delete(name.toLowerCase())
    }
    getAttribute(name: string) {
        return this.attributes.get(name.toLowerCase()) ?? null
    }
    hasAttribute = (name: string) => this.attributes.has(name.toLowerCase())
    focus() {
        ;(this.ownerDocument as Page).focused = this
    }
    blur() {}
    scrollIntoView() {}
    getBoundingClientRect() {
        return { top: 0, left: 0, width: 0, height: 0 }
    }
    showModal() {
        this.setAttribute("open")
    }
    close() {
        this.removeAttribute("open")
    }
}

/** In the page, but nobody can see or reach it. */
const isShut = (node: FakeNode) => node instanceof El && ((node.tagName === "DIALOG" && !node.hasAttribute("open")) || node.hasAttribute("inert"))
/** With `hidden`, also what is shut. */
function walk(node: FakeNode, hidden = false): El[] {
    return node.childNodes.flatMap((child) => (child instanceof El && (hidden || !isShut(child)) ? [child, ...walk(child, hidden)] : []))
}

export class Page extends FakeDocument {
    focused: El | null = null
    readonly cookies = new Map<string, string>()
    constructor() {
        super()
        Object.defineProperty(this, "cookie", {
            get: () => [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
            set: (text: string) => {
                const [pair, ...rest] = text.split(";")
                const [name, value = ""] = pair.trim().split("=")
                if (rest.some((item) => /^\s*max-age=0\s*$/i.test(item))) this.cookies.delete(name)
                else this.cookies.set(name, value)
            },
        })
    }
    get activeElement() {
        return this.focused && this.contains(this.focused) ? this.focused : this.body
    }
    createElement(tag: string) {
        const element = new El(1, tag.toUpperCase(), this)
        if (tag === "input") element.type = "text"
        return element
    }
    getElementById = (id: string) => walk(this, true).find((el) => el.id === id) ?? null
    querySelector = () => null
    querySelectorAll = () => []
}

const tidy = (value: string) => value.replace(/\s+/g, " ").trim()
const visibleText = (node: FakeNode): string => node.nodeValue ?? node.childNodes.map((child) => (isShut(child) ? "" : visibleText(child))).join(" ")

/** What the app gets from next/navigation. The test file hands these on, because mocks have to be named there. */
export interface Navigation {
    useRouter: () => { push: (url: string) => void; replace: (url: string) => void; refresh: () => void; back: () => void; prefetch: () => void }
    usePathname: () => string
    useSearchParams: () => URLSearchParams
}
export interface Toasts {
    error: ReturnType<typeof vi.fn>
    success: ReturnType<typeof vi.fn>
    info: ReturnType<typeof vi.fn>
    message: ReturnType<typeof vi.fn>
}

type Root = { render: (element: ReactElement) => void; unmount: () => void }
type Module = { default: ComponentType<{ children?: ReactNode }> }
/** The screens the tests open, each with its nested layout. Any other address shows the shell alone. */
const SCREENS: Record<string, { page: () => Promise<Module>; layout?: () => Promise<Module> }> = {
    "/": { page: () => import("@/app/page") as Promise<Module> },
    "/my": { page: () => import("@/app/my/page") as Promise<Module> },
    "/trainer/members": { page: () => import("@/app/trainer/members/page") as Promise<Module> },
    "/admin/accounts": { page: () => import("@/app/admin/accounts/page") as Promise<Module>, layout: () => import("@/app/admin/accounts/layout") as Promise<Module> },
    "/admin/sandbox": { page: () => import("@/app/admin/sandbox/page") as Promise<Module>, layout: () => import("@/app/admin/sandbox/layout") as Promise<Module> },
}

const noop = () => {}

/** Lets due timers and answers run, `ms` later. */
export const run = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
/** Several rounds: an answer starts the next question only once it has been drawn. */
export async function settle() {
    for (let round = 0; round < 6; round++) await run()
}

let createRoot: ((container: Element) => Root) | null = null

/** Opens an empty browser. The caller stubs the time first and calls `close` at the end. */
export async function openApp(navigation: { current: Navigation | null }) {
    const browser = openBrowser()
    const api = new Api()
    const document = new Page()
    const moves = new Set<() => void>()
    const address = { pathname: "/", search: "", hash: "" }
    /** Full page loads the app asked for that have not been followed yet. */
    const leaving: string[] = []
    let state: unknown = null

    const move = (url: string) => {
        const { pathname, search, hash } = new URL(url, `${APP}${address.pathname}${address.search}`)
        Object.assign(address, { pathname, search, hash })
        for (const tell of [...moves]) tell()
    }
    const location = {
        origin: APP,
        protocol: "https:",
        host: "app.example.invalid",
        hostname: "app.example.invalid",
        get pathname() {
            return address.pathname
        },
        get search() {
            return address.search
        },
        get hash() {
            return address.hash
        },
        get href() {
            return `${APP}${address.pathname}${address.search}${address.hash}`
        },
        set href(url: string) {
            leaving.push(url)
        },
        assign: (url: string) => void leaving.push(url),
        replace: (url: string) => void leaving.push(url),
        reload: () => void leaving.push(`${address.pathname}${address.search}`),
        toString: () => `${APP}${address.pathname}${address.search}${address.hash}`,
    }
    /** Next keeps its hooks in step with these. */
    const change = (next: unknown, _title: string, url?: string | null) => {
        state = next
        if (url) move(url)
    }
    class Observer {
        observe = noop
        unobserve = noop
        disconnect = noop
        takeRecords = () => []
    }
    const { window } = browser
    vi.stubGlobal("navigator", { userAgent: "", locks: new Locks() })
    Object.assign(window, {
        document,
        location,
        history: {
            get state() {
                return state
            },
            pushState: change,
            replaceState: change,
            back: noop,
        },
        navigator: globalThis.navigator,
        matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
        scrollTo: noop,
        requestAnimationFrame: (draw: (time: number) => void) => setTimeout(() => draw(Date.now()), 16),
        cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
        setInterval: (work: () => void, ms: number) => setInterval(work, ms),
        clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
        dispatchEvent: (event: Event) => {
            for (const item of [...window.listeners]) if (item.type === event.type) item.run(event as unknown as Record<string, unknown>)
            return true
        },
        IntersectionObserver: Observer,
        ResizeObserver: Observer,
    })
    document.defaultView = window
    vi.stubGlobal("document", document)
    vi.stubGlobal("location", location)
    vi.stubGlobal("history", (window as unknown as { history: unknown }).history)
    vi.stubGlobal("IntersectionObserver", Observer)
    vi.stubGlobal("ResizeObserver", Observer)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)

    /* ---------- the two ways out ---------- */

    const answerHeaders = (echo: string | null) => ({
        "content-type": "application/json",
        "cache-control": "no-store",
        ...(echo === null ? {} : { [SANDBOX.toLowerCase()]: echo }),
    })
    const readBody = (body: unknown) => {
        if (typeof body !== "string") return body
        try {
            return JSON.parse(body) as unknown
        } catch {
            return body
        }
    }
    /** What was asked for outside of the API and the session server. Always a mistake. */
    const strays: string[] = []
    const cut = (signal: AbortSignal | null | undefined) =>
        new Promise<never>((_, fail) => signal?.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError"))))

    vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
        const url = new URL(String(input), APP)
        if (url.origin === APP && url.pathname.startsWith("/api/session/")) {
            const answer = (await browser.server.fetch(url.pathname, init)) as { ok: boolean; status: number; json: () => Promise<Record<string, unknown>> }
            return {
                ...answer,
                json: async () => {
                    const body = await answer.json()
                    return typeof body?.accessToken === "string" ? { ...body, accessToken: withPicture(body.accessToken) } : body
                },
            }
        }
        if (url.origin !== BASE) {
            strays.push(url.href)
            throw new TypeError("Failed to fetch")
        }
        if (init.signal?.aborted) throw new DOMException("aborted", "AbortError")
        const headers = Object.fromEntries(new Headers(init.headers).entries())
        const { status, body, echo, lost } = await Promise.race([api.handle(init.method ?? "GET", url, headers, readBody(init.body), init.signal), cut(init.signal)])
        if (lost) throw new TypeError("Failed to fetch")
        const empty = body === undefined || status === 204
        return new Response(empty ? null : JSON.stringify(body), { status, headers: answerHeaders(echo) })
    })
    // Every client the app creates takes this over, whenever it does so.
    const { adapter } = axios.defaults
    axios.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        const url = new URL(axios.getUri(config), APP)
        if (url.origin !== BASE) {
            strays.push(url.href)
            throw new AxiosError("Network Error", AxiosError.ERR_NETWORK, config)
        }
        const signal = config.signal as AbortSignal | undefined
        const canceled = () => new CanceledError()
        if (signal?.aborted) throw canceled()
        const headers = AxiosHeaders.from(config.headers).toJSON() as Record<string, string>
        const { status, body, echo, lost } = await Promise.race([api.handle(config.method ?? "get", url, headers, readBody(config.data), signal), cut(signal)]).catch(
            (cause: unknown) => {
                throw signal?.aborted ? canceled() : cause
            },
        )
        if (lost) throw new AxiosError("Network Error", AxiosError.ERR_NETWORK, config)
        const data = body === undefined ? "" : JSON.stringify(body)
        const response = { data, status, statusText: "", headers: new AxiosHeaders(answerHeaders(echo)), config }
        if (!config.validateStatus || config.validateStatus(status)) return response
        throw new AxiosError(`Request failed with status code ${status}`, status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST, config, null, response)
    }

    /* ---------- the router ---------- */

    const router = { push: move, replace: move, refresh: noop, back: noop, prefetch: noop }
    const listen = (tell: () => void) => {
        moves.add(tell)
        return () => void moves.delete(tell)
    }
    const useAddress = () => useSyncExternalStore(listen, () => `${address.pathname}${address.search}`)
    navigation.current = {
        useRouter: () => router,
        usePathname: () => useAddress().split("?")[0],
        useSearchParams: function useSearchParams() {
            const [, search = ""] = useAddress().split("?")
            return useMemo(() => new URLSearchParams(search), [search])
        },
    }

    /* ---------- loading ---------- */

    createRoot ??= (await import("react-dom/client")).createRoot as unknown as typeof createRoot
    let root: Root | null = null
    let tab: Awaited<ReturnType<typeof browser.openTab>> | null = null

    async function close() {
        await act(async () => root?.unmount())
        root = null
        document.body.textContent = ""
    }

    /** A full page load: new modules, the same browser and the same tab. */
    async function load(path: string) {
        await close()
        leaving.length = 0
        move(path)
        tab = await browser.openTab()
        const { default: RootLayout } = await import("@/app/layout")
        const screens = new Map<string, ReactElement>()
        for (const [route, screen] of Object.entries(SCREENS)) {
            const { default: Screen } = await screen.page()
            const Layout = screen.layout ? (await screen.layout()).default : null
            screens.set(route, Layout ? <Layout><Screen /></Layout> : <Screen />)
        }
        function Outlet() {
            return screens.get(useAddress().split("?")[0]) ?? null
        }
        const html = RootLayout({ children: <Outlet /> }) as ReactElement<{ children: ReactElement<{ children: ReactNode }> }>
        const container = document.body.appendChild(document.createElement("div"))
        root = createRoot!(container as unknown as Element)
        // <html> and <body> are there already, so only what is in the body is drawn.
        await act(async () => root!.render(<>{html.props.children.props.children}</>))
        await settle()
    }

    /** Does the full page load that the app asked for, if it did. */
    async function follow() {
        if (leaving.length === 0) return false
        await load(leaving[leaving.length - 1])
        return true
    }

    const keepIn = (storage: FakeStorage) => {
        Object.assign(window, { sessionStorage: storage })
        vi.stubGlobal("sessionStorage", storage)
    }

    /** Gives everything the time to come to an end, page loads that lead to further ones included. */
    async function calm() {
        for (let round = 0; round < 4; round++) {
            await run(5_000)
            await settle()
            await follow()
        }
    }

    /* ---------- reading and using the screen ---------- */

    const dialog = () => walk(document.body).find((el) => el.tagName === "DIALOG")
    const reach = () => walk(dialog() ?? document.body)
    const nameOf = (el: El) => tidy(el.getAttribute("aria-label") ?? el.textContent)
    const all = (tag: string) => walk(document.body).filter((el) => el.tagName === tag.toUpperCase())

    function dispatch(target: FakeNode, type: string, data: object = {}) {
        const path: FakeNode[] = []
        for (let node: FakeNode | null = target; node; node = node.parentNode) path.push(node)
        let stopped = false
        const event = {
            type, target, bubbles: true, button: 0, timeStamp: 0, defaultPrevented: false,
            preventDefault: () => void (event.defaultPrevented = true),
            stopPropagation: () => void (stopped = true),
            ...data,
        }
        for (const capture of [true, false]) {
            for (const node of capture ? [...path].reverse() : path) {
                for (const item of [...node.listeners]) if (!stopped && item.type === type && item.capture === capture) item.run(event)
            }
        }
        return event
    }
    /** As a browser does it: a plain link that nobody stopped loads the page, a submit button sends its form. */
    function clickOnly(el: El) {
        if (el.disabled) throw new Error(`"${nameOf(el)}" is disabled`)
        const { defaultPrevented } = dispatch(el, "click")
        const href = el.getAttribute("href")
        if (el.tagName === "A" && href !== null && !defaultPrevented) leaving.push(href)
        if (el.getAttribute("type") !== "submit") return
        for (let node: FakeNode | null = el; node; node = node.parentNode) if (node.nodeName === "FORM") return void dispatch(node, "submit")
    }
    const controls = () => reach().filter((el) => el.tagName === "BUTTON" || el.tagName === "A")
    function control(name: string | RegExp, nth = 0): El {
        const found = controls().filter((el) => (typeof name === "string" ? nameOf(el) === name : name.test(nameOf(el))))
        if (!found[nth]) throw new Error(`no "${name}" at ${address.pathname} among: ${controls().map(nameOf).join(" | ")}`)
        return found[nth]
    }

    return {
        browser,
        api,
        document,
        strays,
        leaving,
        address: () => `${address.pathname}${address.search}`,
        tab: () => tab!,
        load,
        follow,
        calm,
        close,
        reload: () => load(`${address.pathname}${address.search}`),
        go: async (url: string) => {
            await act(async () => move(url))
            await settle()
        },
        /** Everything a person can read, and who is on the pictures. */
        text: () => tidy(visibleText(document.body)),
        pictures: () => all("IMG").map((el) => el.getAttribute("src")),
        all,
        nameOf,
        names: () => controls().map(nameOf),
        has: (name: string | RegExp) => controls().some((el) => (typeof name === "string" ? nameOf(el) === name : name.test(nameOf(el)))),
        control,
        clickOnly,
        dispatch,
        press: async (what: string | RegExp | El, nth = 0) => {
            const el = what instanceof El ? what : control(what, nth)
            await act(async () => clickOnly(el))
            await settle()
        },
        tick: async () => {
            const box = reach().find((el) => el.type === "checkbox")
            if (!box) throw new Error("no checkbox")
            await act(async () => {
                box.checked = !box.checked
                dispatch(box, "click")
            })
            await settle()
        },
        /** Runs `work` in another tab of this browser, one that shows no page. Its sessionStorage is its own. */
        inOtherTab: async <T,>(work: (other: Awaited<ReturnType<typeof browser.openTab>>) => T | Promise<T>): Promise<T> => {
            const before = browser.local.getItem("auth-storage")
            keepIn(new FakeStorage())
            try {
                const done = await work(await browser.openTab())
                await vi.advanceTimersByTimeAsync(0)
                return done
            } finally {
                keepIn(browser.tab)
                await act(async () => browser.tell(before))
                await settle()
            }
        },
        /**
         * Runs `work` with the pages of a second tab, which has a sessionStorage of its own. There is one screen, so the page
         * of the first tab is closed for it. The browser may do that to a tab in the background. `load` opens it again.
         */
        inSecondWindow: async <T,>(work: () => Promise<T>): Promise<T> => {
            await close()
            keepIn(new FakeStorage())
            try {
                return await work()
            } finally {
                await close()
                keepIn(browser.tab)
            }
        },
        /** Everything kept in the browser, for secrets that must not be in there. */
        kept: () => JSON.stringify([...browser.local.data, ...browser.tab.data]),
        end: async () => {
            await close()
            axios.defaults.adapter = adapter
            navigation.current = null
        },
    }
}
export type App = Awaited<ReturnType<typeof openApp>>
