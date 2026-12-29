import { vi } from "vitest"
import { useAgreementStore, type AgreementPhase } from "@/store/agreementStore"
import { useAuthStore } from "@/store/authStore"
import { loginKeyOf } from "@/lib/session/token"
import { health, local, session, TOKEN } from "../flow-harness"

/*
 * What the screens before a login need on top of flow-harness: an address with a fragment, the public calls, which use
 * `fetch`, and a login that is there or not. Nothing leaves the process and every value is made up.
 */

export const BACKEND = "https://backend.example.invalid"
/** 43 URL-safe characters, as a trainer's link has them. */
export const CODE = `Trainer-Link_${"a".repeat(30)}`
export const OTHER_CODE = `Another-Link_${"b".repeat(30)}`
/** 64 hex characters, as a grant for the administration has them. */
export const GRANT = "0123456789abcdef".repeat(4)
export const LOGIN_CODE = `Login-Code___${"c".repeat(30)}`
export const EMAIL = "new@example.invalid"
export const PASSWORD = "correct-horse-9"

export type Reply = { status: number; data?: unknown; headers?: Record<string, string> } | "offline"
export interface PublicCall {
    key: string
    body: unknown
    init: RequestInit
}

/** By "POST /api/...". One without an answer here fails the test. */
export const answers: Record<string, Reply | (() => Reply | Promise<Reply>)> = {}
export const publicCalls: PublicCall[] = []
export const bodiesSentTo = (key: string) => publicCalls.filter((call) => call.key === key).map((call) => call.body)

export const location = window_()
function window_() {
    return { protocol: "https:", href: "", pathname: "/", search: "", hash: "", assign: vi.fn(), replace: vi.fn(), reload: vi.fn() }
}
const history = {
    length: 1,
    state: null as unknown,
    replaceState: vi.fn((_state: unknown, _title: string, url: string) => {
        const next = new URL(url, "https://app.example.invalid")
        Object.assign(location, { pathname: next.pathname, search: next.search, hash: next.hash })
    }),
}

/** Call it after resetServer, which clears the storage. */
export function resetEntry(address: string): void {
    const at = new URL(address, "https://app.example.invalid")
    Object.assign(location, { pathname: at.pathname, search: at.search, hash: at.hash, href: at.href })
    for (const call of [location.assign, location.replace, location.reload, history.replaceState]) call.mockClear()
    Object.assign(window, { location, history })
    for (const key of Object.keys(answers)) delete answers[key]
    publicCalls.length = 0
    health.mockImplementation(async (url: string, init: RequestInit = {}) => {
        const key = `${init.method ?? "GET"} ${url.replace(BACKEND, "")}`
        const answer = answers[key]
        if (!answer) throw new Error(`no answer for ${key}`)
        publicCalls.push({ key, body: init.body ? JSON.parse(init.body as string) : undefined, init })
        const reply = typeof answer === "function" ? await answer() : answer
        if (reply === "offline") throw new TypeError("Failed to fetch")
        return {
            ok: reply.status >= 200 && reply.status < 300,
            status: reply.status,
            headers: new Headers(reply.headers),
            json: async () => {
                if (reply.data === undefined) throw new SyntaxError("no JSON")
                return reply.data
            },
        }
    })
}

export function signedOut(): void {
    useAuthStore.setState({ token: null, user: null, renewable: false, isLoading: false })
    local.delete("auth-storage")
}

export function signedIn(phase: AgreementPhase = "accepted", token = TOKEN): void {
    useAuthStore.setState({ token, renewable: false, isLoading: false })
    local.set("auth-storage", JSON.stringify({ state: { token, renewable: false }, version: 0 }))
    useAgreementStore.setState({ login: loginKeyOf(useAuthStore.getState()), phase, notice: null })
}

/** Another link opened in the same tab. The browser does not load the page again for that. */
export function openHash(hash: string): void {
    location.hash = hash
    const { listeners } = window as unknown as { listeners: { type: string; run: (event: object) => void }[] }
    for (const { type, run } of [...listeners]) if (type === "hashchange") run({ type })
}

/** Everything that outlives this page or can be seen in it. No secret may turn up here. */
export const traces = (): string =>
    JSON.stringify([
        [...local.entries()],
        [...session.entries()],
        location,
        location.assign.mock.calls,
        history.replaceState.mock.calls,
        vi.mocked(console.error).mock.calls.map(String),
    ])
