/**
 * Keeps a login alive for as long as its refresh cookie is good, and signs in with the one-time code of the provider.
 *
 * Rules for every answer: it may only continue the login it was asked for. A logout, another account or a newer token that
 * came in the meantime wins, and a cookie that turns out to belong to someone else never signs that person in here.
 */
import { useAuthStore } from "@/store/authStore"
import {
    clearPendingLogout,
    flushLogout,
    isLogoutPending,
    postSession,
    requestLogout,
    sendLogout,
    withSessionLock,
} from "./sessionApi"
import { isSameAccount, isTokenExpired, noteServerTime, readStoredLogin } from "./token"

/**
 * - "renewed": the stored login has a newer token, from here or from another tab.
 * - "ended": it cannot be renewed any more. Its token still counts until it expires.
 * - "unavailable": no certain answer. The login stays as it is and can be tried again.
 * - "changed": the login was replaced or ended while waiting. The caller has nothing to do for it.
 */
export type Renewal = "renewed" | "ended" | "unavailable" | "changed"

/**
 * An answer can get lost after the server has replaced the cookie. The old one gets the same answer for 60 seconds and
 * counts as stolen afterwards, which ends the session. So it is repeated right away, and all tries fit in that time.
 */
const TRIES = 3
const TRY_AGAIN_MS = 1_000

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

let running: { stale: string; outcome: Promise<Renewal> } | null = null

/** Replaces `stale`, the token that expired or was refused. Calls for the same token share one request. */
export function renewSession(stale: string): Promise<Renewal> {
    if (running?.stale === stale) return running.outcome
    const run = {
        stale,
        outcome: withSessionLock(
            () => renew(stale),
            async () => settledElsewhere(stale) ?? "unavailable",
        ).finally(() => {
            if (running === run) running = null
        }),
    }
    running = run
    return run.outcome
}

/** What another tab or this one already decided about `stale`, or null while it is still the login to renew. */
function settledElsewhere(stale: string): Renewal | null {
    const { getState } = useAuthStore
    const stored = readStoredLogin()
    if (!isSameAccount(stored.token, stale) || !isSameAccount(getState().token, stale)) return "changed"
    if (stored.token !== null && stored.token !== stale) {
        getState().continueLogin(stored.token, stored.renewable)
        return "renewed"
    }
    return stored.renewable && !isLogoutPending() ? null : "ended"
}

async function renew(stale: string): Promise<Renewal> {
    const before = settledElsewhere(stale)
    if (before) return before
    const { continueLogin } = useAuthStore.getState()

    for (let tried = 1; ; tried++) {
        const answer = await postSession("refresh")
        const meanwhile = settledElsewhere(stale)
        if (meanwhile) return meanwhile

        if (answer.kind === "denied") {
            // The cookie stays: another tab may have just signed in, and a dead one does no harm.
            continueLogin(stale, false)
            return "ended"
        }
        if (answer.kind === "token") {
            if (!isSameAccount(answer.token, stale)) return dropLogin(stale)
            noteServerTime(answer.token)
            continueLogin(answer.token, true)
            return "renewed"
        }
        if (tried === TRIES) return "unavailable"
        await pause(TRY_AGAIN_MS)
    }
}

/** The cookie belongs to another account than the login in use. Nobody is signed in then, and nothing loaded may stay. */
async function dropLogin(stale: string): Promise<Renewal> {
    // Without Web Locks the tab that signed in may be about to store its login. It must not be signed out again.
    await pause(TRY_AGAIN_MS)
    const meanwhile = settledElsewhere(stale)
    if (meanwhile) return meanwhile
    useAuthStore.getState().logout()
    document.documentElement.style.visibility = "hidden"
    window.location.reload()
    return "changed"
}

/** The renewal got no answer, or somebody else is signed in by now, so the request must not go out. */
export class SessionUnavailableError extends Error {
    constructor() {
        super("the login could not be confirmed")
        this.name = "SessionUnavailableError"
    }
}

/** Long enough for the request, and the checks before a paid one, to arrive with a valid token. */
const REQUEST_MARGIN_MS = 60_000

/**
 * The token to send the next request with, renewed first when it is about to end. That way a write that must not be sent
 * twice is not refused in the first place. Throws when the login cannot be confirmed now or is no longer the same.
 */
export async function tokenForRequest(): Promise<string | null> {
    const { token, renewable } = readStoredLogin()
    if (!token || !renewable || !isTokenExpired(token, REQUEST_MARGIN_MS)) return token
    const outcome = await renewSession(token)
    const current = readStoredLogin().token
    // Whoever is signed in by now did not ask for this request.
    if (!isSameAccount(current, token)) throw new SessionUnavailableError()
    if (outcome === "unavailable" && isTokenExpired(token)) throw new SessionUnavailableError()
    return current
}

/** After the server refused `sent` with 401: whether the login goes on. */
export async function renewAfterRefusal(sent: string): Promise<Renewal> {
    const { token, renewable } = readStoredLogin()
    if (token === sent) return renewable ? renewSession(sent) : "ended"
    return isSameAccount(token, sent) ? "renewed" : "changed"
}

export type CodeSignIn = "signedIn" | "refused" | "failed"

/**
 * Signs in with the one-time code from the provider. A successful answer replaces the refresh cookie, whatever `accept`
 * decides, so a code that can only be refused must not get here. `accept` stores the login, or returns false to turn it
 * down. Only the token of this very answer signs in: a code that was used before says nothing about the cookie.
 */
export function signInWithCode(code: string, accept: (token: string) => boolean): Promise<CodeSignIn> {
    const run = async (): Promise<CodeSignIn> => {
        // The last session still has to be ended, and its cookie is about to be replaced. One try: it must not block a login.
        if (isLogoutPending()) await sendLogout()
        let answer = await postSession("exchange", code)
        if (answer.kind === "unavailable") {
            await pause(TRY_AGAIN_MS)
            answer = await postSession("exchange", code)
        }
        if (answer.kind === "denied") {
            // The cookie of a login in use is its own, and a refused code says nothing about it. Any other is a leftover.
            if (!readStoredLogin().renewable) requestLogout()
            return "failed"
        }
        if (answer.kind !== "token" && answer.kind !== "unreadable") return "failed"

        // The owed logout would now end the new session.
        clearPendingLogout()
        if (answer.kind === "token") {
            noteServerTime(answer.token)
            try {
                if (accept(answer.token)) return "signedIn"
            } catch {
                // a token this app does not accept
            }
        }
        // The new cookie belongs to nobody here, and the login in use has lost its own.
        const { token, continueLogin } = useAuthStore.getState()
        if (token) continueLogin(token, false)
        requestLogout()
        return answer.kind === "token" ? "refused" : "failed"
    }
    return withSessionLock(run, run)
}

/** Renew this long before the end, so that ordinary requests never have to wait for it. */
const RENEW_AHEAD_MS = 5 * 60_000
const CHECK_EVERY_MS = 30_000
const RETRY_MS = { first: 15_000, longest: 5 * 60_000 }

/**
 * Watches the login while the page is open: renews it before it ends, on the way back to the tab, and when the connection
 * returns. Timers stand still while a device sleeps, so a short regular check is used instead of one long timer.
 * Hidden tabs do nothing; a request from one renews for itself.
 */
export function keepSession(): () => void {
    let failures = 0
    let waitUntil = 0

    const check = async () => {
        if (document.visibilityState !== "visible" || Date.now() < waitUntil) return
        const { token, renewable } = readStoredLogin()
        if (!token || !renewable || !isTokenExpired(token, RENEW_AHEAD_MS)) return
        waitUntil = Date.now() + CHECK_EVERY_MS
        const outcome = await renewSession(token)
        failures = outcome === "unavailable" ? failures + 1 : 0
        if (failures > 0) waitUntil = Date.now() + Math.min(RETRY_MS.first * 2 ** (failures - 1), RETRY_MS.longest)
    }
    const wake = () => {
        if (document.visibilityState !== "visible") return
        waitUntil = 0
        void flushLogout()
        void check()
    }

    wake()
    const timer = setInterval(() => void check(), CHECK_EVERY_MS)
    document.addEventListener("visibilitychange", wake)
    window.addEventListener("pageshow", wake)
    window.addEventListener("focus", wake)
    window.addEventListener("online", wake)
    return () => {
        clearInterval(timer)
        document.removeEventListener("visibilitychange", wake)
        window.removeEventListener("pageshow", wake)
        window.removeEventListener("focus", wake)
        window.removeEventListener("online", wake)
    }
}
