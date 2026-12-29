/**
 * The login saved in localStorage, which all tabs share, and the claims of a token. Pure reads without any other import, so
 * that a page can find out who it belongs to before anything else loads.
 *
 * In an ordinary page the saved login is the one in use. A page opened as a test role (lib/persona) has its own login, and
 * the saved one is only the owner it was opened by. Ask lib/session/token for the login in use.
 */
import { jwtDecode } from "jwt-decode"

export const AUTH_STORAGE_KEY = "auth-storage"

/**
 * Set from the moment a member signs out until the server has ended the session. Only the server can delete the cookie, so
 * without this a logout without a connection, or one cut off by leaving the page, would leave 30 days of access behind.
 */
export const PENDING_LOGOUT_KEY = "fitcore_session_logout"

interface Claims {
    uid?: unknown
    sub?: unknown
    auth?: unknown
    demo?: unknown
    exp?: unknown
    iat?: unknown
    /** Only on the token of a test role: which one. */
    sandbox?: unknown
}

export function claimsOf(token: string | null | undefined): Claims | null {
    if (!token) return null
    try {
        return jwtDecode<Claims>(token)
    } catch {
        return null
    }
}

/** The `uid`, or for a token without one the login exactly as issued. The two kinds never match each other. */
export function accountOf(token: string | null | undefined): string | null {
    const claims = claimsOf(token)
    if (typeof claims?.uid === "string" && claims.uid.trim()) return `uid:${claims.uid.trim().toLowerCase()}`
    return typeof claims?.sub === "string" && claims.sub ? `sub:${claims.sub}` : null
}

export interface StoredLogin {
    token: string | null
    /** This login came with a refresh cookie. Only a hint: the cookie itself cannot be read here. */
    renewable: boolean
}

/** `saved` is the whole stored value. Never log it, also not when it cannot be read. */
export function parseLogin(saved: string | null | undefined): StoredLogin {
    try {
        const state = (JSON.parse(saved ?? "null") as { state?: Record<string, unknown> } | null)?.state
        const token = typeof state?.token === "string" && state.token ? state.token : null
        return { token, renewable: token !== null && state?.renewable === true }
    } catch {
        return { token: null, renewable: false }
    }
}

export function readSavedLogin(): StoredLogin {
    try {
        return parseLogin(window.localStorage.getItem(AUTH_STORAGE_KEY))
    } catch {
        // storage blocked
        return { token: null, renewable: false }
    }
}
