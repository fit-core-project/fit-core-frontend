/**
 * What the browser reads from an access token, and the login kept in storage. Pure reads: nothing here changes a login.
 *
 * An access token lives for an hour and is replaced while the member stays signed in, so the token itself never says who
 * is signed in or whether a screen still belongs to the same login. Compare accounts or logins instead.
 */
import { activePersona, isPersonaPage } from "@/lib/persona/page"
import { accountOf, AUTH_STORAGE_KEY, claimsOf, parseLogin, readSavedLogin, type StoredLogin } from "./savedLogin"

export { AUTH_STORAGE_KEY, type StoredLogin }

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

/**
 * The login the next request will be sent with. All tabs share it, so it can be newer than this tab's store. The page of a
 * test role has the login of that role and, once it has ended, none: never the saved one, which is the owner's.
 */
export function readStoredLogin(): StoredLogin {
    if (!isPersonaPage()) return readSavedLogin()
    const token = activePersona()?.token ?? null
    return { token, renewable: token !== null }
}

/** Another tab only went on with the login it had. Nothing on screen is about somebody else. */
export const isRenewalEvent = (event: StorageEvent): boolean =>
    event.key === AUTH_STORAGE_KEY && isSameLogin(parseLogin(event.oldValue).token, parseLogin(event.newValue).token)
