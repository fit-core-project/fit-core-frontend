/**
 * Account isolation for the trainer screen.
 *
 * AxiosController reads the token from localStorage on every request, while the page renders from the
 * in-memory auth store. If another tab logs in as someone else, this page would keep showing account A and
 * send its requests as account B: A's preview could be accepted into B's account. Every trainer call
 * therefore runs through runForAccount, which checks the account before the request and again before its
 * result is used.
 */
import { jwtDecode } from "jwt-decode"
import { activePersona, isPersonaPage } from "@/lib/persona/page"
import { normalizeAccountId } from "@/utils/accountScopedStorage"

const AUTH_STORAGE_KEY = "auth-storage"

export interface TrainerSession {
    accountId: string
    demo: boolean
}

/** Identity only. The JWT role is never used here: the role comes from GET /api/trainer/me. */
export function decodeSession(token: string | null | undefined): TrainerSession | null {
    if (!token) return null
    try {
        const claims = jwtDecode<{ uid?: string; sub?: string; demo?: boolean }>(token)
        const accountId = normalizeAccountId(claims.uid ?? claims.sub)
        return accountId ? { accountId, demo: claims.demo === true } : null
    } catch {
        return null
    }
}

/** The account the next request will be sent as. In the page of a test role that is the role, and nobody once it has ended. */
export function readRequestAccountId(): string | null {
    if (typeof window === "undefined") return null
    if (isPersonaPage()) return decodeSession(activePersona()?.token)?.accountId ?? null
    try {
        const stored: unknown = JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY) ?? "null")
        const token = (stored as { state?: { token?: unknown } } | null)?.state?.token
        return typeof token === "string" ? (decodeSession(token)?.accountId ?? null) : null
    } catch {
        return null
    }
}

/** Notifies when the stored login may have changed: another tab, or coming back to this one. */
export function subscribeAccount(onChange: () => void): () => void {
    const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key === AUTH_STORAGE_KEY) onChange()
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener("focus", onChange)
    window.addEventListener("pageshow", onChange)
    return () => {
        window.removeEventListener("storage", onStorage)
        window.removeEventListener("focus", onChange)
        window.removeEventListener("pageshow", onChange)
    }
}

export class SessionChangedError extends Error {
    constructor() {
        super("[Trainer] the signed-in account changed")
        this.name = "SessionChangedError"
    }
}

export function assertAccount(accountId: string): void {
    if (readRequestAccountId() !== accountId) throw new SessionChangedError()
}

export async function runForAccount<T>(accountId: string, request: () => Promise<T>): Promise<T> {
    assertAccount(accountId)
    try {
        return await request()
    } finally {
        // Throwing here replaces both a result and an error that belong to another account.
        assertAccount(accountId)
    }
}

/**
 * "signedOut": another tab logged out while this one still holds the old token in memory. It is not "login",
 * because /login would see that token and send the user straight back here. Only a page load clears it.
 */
export type TrainerGate = "loading" | "login" | "demo" | "signedOut" | "switched" | "ready"

/** Decides what the page may render. Only "ready" mounts anything that calls the API. */
export function resolveGate(input: {
    isLoading: boolean
    session: TrainerSession | null
    demoMode: boolean
    requestAccountId: string | null
}): TrainerGate {
    if (input.isLoading) return "loading"
    if (!input.session) return "login"
    if (input.demoMode || input.session.demo) return "demo"
    if (input.requestAccountId === null) return "signedOut"
    return input.requestAccountId === input.session.accountId ? "ready" : "switched"
}
