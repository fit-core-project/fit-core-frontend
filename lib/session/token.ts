/**
 * What the browser reads from an access token, and the login kept in storage. Pure reads: nothing here changes a login.
 *
 * An access token lives for an hour and is replaced while the member stays signed in, so the token itself never says who
 * is signed in or whether a screen still belongs to the same login. Compare accounts or logins instead.
 */
import { jwtDecode } from "jwt-decode"

export const AUTH_STORAGE_KEY = "auth-storage"

interface Claims {
    uid?: unknown
    sub?: unknown
    auth?: unknown
    demo?: unknown
    exp?: unknown
    iat?: unknown
}

function claimsOf(token: string | null | undefined): Claims | null {
    if (!token) return null
    try {
        return jwtDecode<Claims>(token)
    } catch {
        return null
    }
}

/** The `uid`, or for a token without one the login exactly as issued. The two kinds never match each other. */
function accountOf(token: string | null | undefined): string | null {
    const claims = claimsOf(token)
    if (typeof claims?.uid === "string" && claims.uid.trim()) return `uid:${claims.uid.trim().toLowerCase()}`
    return typeof claims?.sub === "string" && claims.sub ? `sub:${claims.sub}` : null
}

/** False for anything that is not a token of some account. */
export const namesAccount = (token: string): boolean => accountOf(token) !== null

export function isSameAccount(a: string | null | undefined, b: string | null | undefined): boolean {
    const account = accountOf(a)
    return account !== null && account === accountOf(b)
}

/**
 * Names a login for React keys and for answers that count for one login only. A renewed token keeps it; another account,
 * another role and signing in again (`loginId`) change it, so nothing loaded with earlier rights stays on screen.
 */
export function loginKeyOf({ token, loginId }: { token: string | null; loginId?: number }): string | null {
    if (!token) return null
    const claims = claimsOf(token)
    return JSON.stringify([loginId ?? 0, accountOf(token) ?? token, claims?.auth ?? null, claims?.demo === true])
}

/** The same account with the same role. */
export function isSameLogin(a: string | null, b: string | null): boolean {
    return isSameAccount(a, b) && loginKeyOf({ token: a }) === loginKeyOf({ token: b })
}

/** Below this a difference is only the time the answer took. */
const MIN_SKEW_MS = 60_000
let skewMs = 0

/**
 * Call with a token the server has just issued. On a device whose clock is wrong every new token would otherwise look
 * expired and be renewed again and again.
 */
export function noteServerTime(token: string): void {
    const iat = claimsOf(token)?.iat
    if (typeof iat !== "number") return
    const skew = iat * 1000 - Date.now()
    skewMs = Math.abs(skew) > MIN_SKEW_MS ? skew : 0
}

export const serverNow = (): number => Date.now() + skewMs

/** True for an unreadable token too. A token without `exp` never expires here. `aheadMs`: also when it is about to. */
export function isTokenExpired(token: string, aheadMs = 0): boolean {
    const claims = claimsOf(token)
    if (!claims) return true
    return typeof claims.exp === "number" && claims.exp * 1000 - serverNow() <= aheadMs
}

export interface StoredLogin {
    token: string | null
    /** This login came with a refresh cookie. Only a hint: the cookie itself cannot be read here. */
    renewable: boolean
}

/** `saved` is the whole stored value. Never log it, also not when it cannot be read. */
function parseLogin(saved: string | null | undefined): StoredLogin {
    try {
        const state = (JSON.parse(saved ?? "null") as { state?: Record<string, unknown> } | null)?.state
        const token = typeof state?.token === "string" && state.token ? state.token : null
        return { token, renewable: token !== null && state?.renewable === true }
    } catch {
        return { token: null, renewable: false }
    }
}

/** The login the next request will be sent with. All tabs share it, so it can be newer than this tab's store. */
export function readStoredLogin(): StoredLogin {
    try {
        return parseLogin(window.localStorage.getItem(AUTH_STORAGE_KEY))
    } catch {
        // storage blocked
        return { token: null, renewable: false }
    }
}

/** Another tab only went on with the login it had. Nothing on screen is about somebody else. */
export const isRenewalEvent = (event: StorageEvent): boolean =>
    event.key === AUTH_STORAGE_KEY && isSameLogin(parseLogin(event.oldValue).token, parseLogin(event.newValue).token)
