/**
 * Keeps a login alive for as long as its refresh cookie is good, and signs in with the one-time code of the provider.
 *
 * Rules for every answer: it may only continue the login it was asked for. A logout, another account or a newer token that
 * came in the meantime wins, and a cookie that turns out to belong to someone else never signs that person in here.
 */
import { useAuthStore } from "@/store/authStore"
import { personaTokenForRequest, renewPersona } from "@/lib/persona/enter"
import { isPersonaPage } from "@/lib/persona/page"
import {
    clearPendingLogout,
    flushLogout,
    isLogoutPending,
    postSession,
    REFRESH_TRIES,
    requestLogout,
    sendLogout,
    TRY_AGAIN_MS,
    withSessionLock,
} from "./sessionApi"
import { AUTH_STORAGE_KEY, isSameAccount, isTokenExpired, noteServerTime, readStoredLogin } from "./token"

/**
 * - "renewed": the stored login has a newer token, from here or from another tab.
 * - "ended": it cannot be renewed any more. Its token still counts until it expires.
 * - "unavailable": no certain answer. The login stays as it is and can be tried again.
 * - "changed": the login was replaced or ended while waiting. The caller has nothing to do for it.
 */
export type Renewal = "renewed" | "ended" | "unavailable" | "changed"

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

let running: { stale: string; outcome: Promise<Renewal> } | null = null

/**
 * Replaces `stale`, the token that expired or was refused. Calls for the same token share one request. A test role has no
 * refresh cookie: its owner asks for a new token instead (lib/persona/enter).
 */
export function renewSession(stale: string): Promise<Renewal> {
    if (isPersonaPage()) return renewPersona(stale)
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
        if (tried === REFRESH_TRIES) return "unavailable"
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

/** False when another tab has signed in as someone else and this one has not heard of it yet. */
function isLoginOfThisPage(token: string | null): boolean {
    const shown = useAuthStore.getState().token
    return token === shown || isSameAccount(token, shown)
}

/**
 * The token to send the next request with, renewed first when it is about to end. That way a write that must not be sent
 * twice is not refused in the first place. Throws when the login cannot be confirmed now or is not the one of this page.
 */
export async function tokenForRequest(): Promise<string | null> {
    if (isPersonaPage()) {
        const role = await personaTokenForRequest()
        // Never null: a request without a token, or with the owner's, is not one of this role.
        if (!role) throw new SessionUnavailableError()
        return role
    }
    const { token, renewable } = readStoredLogin()
    if (!token) return null
    if (!isLoginOfThisPage(token)) throw new SessionUnavailableError()
    if (!renewable || !isTokenExpired(token, REQUEST_MARGIN_MS)) return token
    const outcome = await renewSession(token)
    const current = readStoredLogin().token
    // Whoever is signed in by now did not ask for this request.
    if (!isSameAccount(current, token) || !isLoginOfThisPage(current)) throw new SessionUnavailableError()
    if (outcome === "unavailable" && isTokenExpired(token)) throw new SessionUnavailableError()
    return current
}

/** After the server refused `sent` with 401: whether the login goes on. */
export async function renewAfterRefusal(sent: string): Promise<Renewal> {
    if (isPersonaPage()) return renewPersona(sent, { refused: true })
    const { token, renewable } = readStoredLogin()
    if (token === sent) return renewable ? renewSession(sent) : "ended"
    return isSameAccount(token, sent) ? "renewed" : "changed"
}

/** Another account than that of `known` is signed in by now, here or in another tab. */
function isSwitchedFrom(known: string | null): boolean {
    const { token } = readStoredLogin()
    return token !== null && token !== known && !isSameAccount(token, known)
}

/** The stored login of `token` has lost its cookie and only keeps its hour, also when this page shows another login. */
function stopRenewing(token: string): void {
    const { token: shown, continueLogin } = useAuthStore.getState()
    if (isSameAccount(shown, token)) {
        continueLogin(token, false)
        return
    }
    // The store of this page would save the login it shows, so only the mark is changed in what the other tab saved.
    try {
        const saved = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "null")
        if (saved?.state?.token !== token) return
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ ...saved, state: { ...saved.state, renewable: false } }))
    } catch {
        // storage blocked: nothing was kept either
    }
}

/**
 * Ends the session of a code that was turned down, next to a login stored while its answer was on the way. That login
 * stays. Without Web Locks its own cookie can be the later one, and a logout would then end it on the server as well. Only
 * the server can tell whose cookie this browser has, so it is asked first. The token it answers with is not used.
 */
async function endSessionBesideOtherLogin(): Promise<void> {
    const other = readStoredLogin()
    if (other.token && other.renewable) {
        const answer = await postSession("refresh")
        const now = readStoredLogin()
        // Renewed or signed in again since, so its cookie is newer than the one asked about.
        if (now.renewable && now.token !== other.token) return
        if (now.token === other.token) {
            if (answer.kind === "token" && isSameAccount(answer.token, other.token)) return
            stopRenewing(other.token)
            // Refused, the cookie is dead already. Without a certain answer it may be the one of this login.
            if (answer.kind !== "token") return
        }
    }
    requestLogout()
}

/** The server has ended `saved`, the stored login, or it was signed out before: nobody stays signed in, in any tab. */
function endReplacedLogin(saved: string | null): void {
    const { getState, persist } = useAuthStore
    // A page that shows somebody else would only end its own login.
    if (saved && !isSameAccount(getState().token, saved)) void persist.rehydrate()
    if (getState().token) getState().logout()
    requestLogout()
}

export type CodeSignIn = "signedIn" | "refused" | "failed"

/**
 * Signs in with the one-time code from the provider. A successful answer replaces the refresh cookie, whatever `accept`
 * decides, so a code that can only be refused must not get here. `accept` stores the login, or returns false to turn it
 * down. Only the token of this very answer signs in: a code that was used before says nothing about the cookie.
 *
 * With the old cookie the server also ends the session of the login it belonged to, access token included. Turned down,
 * the login stored when the code was sent is therefore over as well. One stored since then is not, and it always stays.
 */
export function signInWithCode(code: string, accept: (token: string) => boolean): Promise<CodeSignIn> {
    // Nobody signs in on the page of a test role: the cookie it would replace is the owner's.
    if (isPersonaPage()) return Promise.resolve("failed")
    const asked = readStoredLogin().token
    const run = async (): Promise<CodeSignIn> => {
        // The last session still has to be ended, and its cookie is about to be replaced. One try: it must not block a login.
        if (isLogoutPending()) await sendLogout()
        // Sent with the cookie of a login that was made while this one waited, the code would end that login. "refused" is
        // for an account that was kept. From nobody to somebody it can also be this very code, used twice.
        const unsent = asked ? "refused" : "failed"
        if (isSwitchedFrom(asked)) return unsent
        let replaced = readStoredLogin().token
        let answer = await postSession("exchange", code)
        const lost = answer.kind === "unavailable"
        if (lost) {
            await pause(TRY_AGAIN_MS)
            if (isSwitchedFrom(asked)) return unsent
            replaced = readStoredLogin().token
            answer = await postSession("exchange", code)
        }
        if (answer.kind === "denied") {
            // The cookie of a login in use is its own, and a refused code says nothing about it. Any other is a leftover.
            if (!readStoredLogin().renewable) requestLogout()
            return "failed"
        }
        if (answer.kind === "used" && lost) {
            // Maybe by the try whose answer was lost, and that one has ended the session of the login in use. Its own cookie
            // tells for certain.
            const { token, renewable } = readStoredLogin()
            if (token && token === replaced && renewable && (await renew(token)) === "ended") useAuthStore.getState().logout({ expired: true })
        }
        if (answer.kind !== "token" && answer.kind !== "unreadable") return "failed"

        // The owed logout would now end the new session. One that is owed after this line was asked for since, and it wins.
        clearPendingLogout()
        const fresh = answer.kind === "token" ? answer.token : null
        if (fresh) {
            noteServerTime(fresh)
            try {
                if (accept(fresh) && !isLogoutPending()) return "signedIn"
            } catch {
                // a token this app does not accept
            }
        }
        // The new cookie belongs to nobody here. What counts is the stored login: this tab may not have heard of a logout
        // or a login in another one yet, and its own token must never be saved again after that.
        const saved = readStoredLogin().token
        if (saved && saved !== replaced && saved !== fresh) await endSessionBesideOtherLogin()
        else endReplacedLogin(saved)
        return fresh ? "refused" : "failed"
    }
    return withSessionLock(run, run)
}

/** Renew this long before the end, so that ordinary requests never have to wait for it. */
const RENEW_AHEAD_MS = 5 * 60_000
const CHECK_EVERY_MS = 30_000
const RETRY_MS = { first: 15_000, longest: 5 * 60_000 }

/** Runs `attempt` with every check, and less and less often while it answers false: the server could not be reached. */
function withRetries(attempt: () => Promise<boolean>) {
    let failures = 0
    let waitUntil = 0
    return async (now: boolean) => {
        if (!now && Date.now() < waitUntil) return
        waitUntil = Date.now() + CHECK_EVERY_MS
        failures = (await attempt()) ? 0 : failures + 1
        if (failures > 0) waitUntil = Date.now() + Math.min(RETRY_MS.first * 2 ** (failures - 1), RETRY_MS.longest)
    }
}

/**
 * Watches the login while the page is open: renews it before it ends, on the way back to the tab, and when the connection
 * returns. A logout the server has not confirmed yet is sent again in the same way.
 * Timers stand still while a device sleeps, so a short regular check is used instead of one long timer.
 * Hidden tabs do nothing; a request from one renews for itself. So does every request of a test role, and the owner's login
 * is watched elsewhere there (lib/persona/page).
 */
export function keepSession(): () => void {
    if (isPersonaPage()) return () => {}
    const renewInTime = withRetries(async () => {
        const { token, renewable } = readStoredLogin()
        if (!token || !renewable || !isTokenExpired(token, RENEW_AHEAD_MS)) return true
        return (await renewSession(token)) !== "unavailable"
    })
    const endOwed = withRetries(async () => {
        await flushLogout()
        return !isLogoutPending()
    })
    const check = (now: boolean) => {
        if (document.visibilityState !== "visible") return
        void endOwed(now)
        void renewInTime(now)
    }
    const wake = () => check(true)

    wake()
    const timer = setInterval(() => check(false), CHECK_EVERY_MS)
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
