/**
 * What this tab last asked a login provider for. The OAuth callback only brings a token and maybe `mode=link`:
 * when the server lost the link request, it looks exactly like a normal login of another account.
 *
 * Only the word "login" or "link" is stored, never a token or an account.
 * - "link" stays after the callback, so going back and repeating an old attempt is still refused. Only the next
 *   login started on /login replaces it.
 * - "login" is good for one sign-in. Otherwise an old provider page could switch accounts later in the same tab.
 */
import { jwtDecode } from "jwt-decode"

export const OAUTH_INTENT_KEY = "fitcore_oauth_intent"

export type OAuthIntent = "login" | "link"

/** False when the browser did not keep it. A link must not start then. */
export function rememberOAuthIntent(intent: OAuthIntent): boolean {
    try {
        window.sessionStorage.setItem(OAUTH_INTENT_KEY, intent)
        return readOAuthIntent() === intent
    } catch {
        return false
    }
}

/** Call after a login was stored. Leaves "link" alone. */
export function finishLoginIntent(): void {
    if (readOAuthIntent() !== "login") return
    try {
        window.sessionStorage.removeItem(OAUTH_INTENT_KEY)
    } catch {
        // storage blocked: nothing was kept either
    }
}

function readOAuthIntent(): OAuthIntent | null {
    try {
        const value = window.sessionStorage.getItem(OAUTH_INTENT_KEY)
        return value === "login" || value === "link" ? value : null
    } catch {
        return null
    }
}

/** The JWT `sub` exactly as issued. Two accounts are the same only if this is equal. */
function subjectOf(token: string | null): string | null {
    if (!token) return null
    try {
        const { sub } = jwtDecode(token)
        return typeof sub === "string" && sub ? sub : null
    } catch {
        return null
    }
}

export type OAuthCallback = "login" | "linked" | "linkFailed" | "loginFailed" | "accountKept"

/**
 * For a callback with a one-time code: why to refuse it whatever account it is for, or null to go on. Using a code
 * replaces the session cookie of the login in use, so this comes first. The account is checked with its token afterwards.
 */
export function refusedBeforeExchange(callback: { mode: string | null; error: string | null; signedIn: boolean }): OAuthCallback | null {
    const { mode, error, signedIn } = callback
    const intent = readOAuthIntent()
    if (mode === "link" || intent === "link") return !error && mode === "link" && signedIn ? null : "linkFailed"
    if (error) return "loginFailed"
    return signedIn && intent !== "login" ? "accountKept" : null
}

/** Decides whether a callback may replace the stored login. Only "login" and "linked" may store its token. */
export function resolveOAuthCallback(callback: {
    token: string | null
    mode: string | null
    error: string | null
    currentToken: string | null
}): OAuthCallback {
    const { token, mode, error, currentToken } = callback
    const intent = readOAuthIntent()
    const current = subjectOf(currentToken)
    const sameAccount = current !== null && subjectOf(token) === current

    if (mode === "link" || intent === "link") {
        return !error && mode === "link" && sameAccount ? "linked" : "linkFailed"
    }
    if (error || !token) return "loginFailed"
    // A link that came back in another tab has no intent here. Signed in, only a login started here may switch accounts.
    if (currentToken && !sameAccount && intent !== "login") return "accountKept"
    return "login"
}
