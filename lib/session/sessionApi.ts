/**
 * The three session calls to this web app's own server (POST /api/session/{exchange,refresh,logout}), one at a time
 * across all tabs, and the logout that is still owed to the server.
 *
 * The 30-day refresh credential is an HttpOnly cookie. JavaScript never sees it: only the access token is read from an
 * answer.
 */
import { isPersonaPage } from "@/lib/persona/page"
import { PENDING_LOGOUT_KEY } from "./savedLogin"
import { namesAccount } from "./token"

export { PENDING_LOGOUT_KEY }

export type SessionAnswer =
    | { kind: "token"; token: string }
    | { kind: "done" }
    /** 401: no valid session behind the cookie, or not a valid code. */
    | { kind: "denied" }
    /** 409 LOGIN_PROOF_USED: the code was exchanged before. It does not say whose cookie this browser has now. */
    | { kind: "used" }
    /** Accepted, so the cookie was replaced, but without a usable access token. */
    | { kind: "unreadable" }
    /** No certain answer, including 409 SESSION_BUSY. It says nothing about the session. */
    | { kind: "unavailable" }

type Action = "exchange" | "refresh" | "logout"
/**
 * `refresh` is short because it is repeated: a replaced cookie still gets the same answer for 60 seconds, and all tries
 * have to fit in there (see renewal.ts).
 */
const TIMEOUT_MS: Record<Action, number> = { exchange: 30_000, refresh: 15_000, logout: 15_000 }

/** The one-time code of a sign-in. Anything else, an access token above all, is never sent to `exchange`. */
export const isLoginCode = (value: string | null | undefined): value is string => /^[A-Za-z0-9_-]{43}$/.test(value ?? "")

/**
 * An answer can get lost after the server has replaced the cookie. The old one gets the same answer for 60 seconds and
 * counts as stolen afterwards, which ends the session. So a "refresh" is repeated right away, and all tries fit in that time.
 */
export const REFRESH_TRIES = 3
export const TRY_AGAIN_MS = 1_000

/** Never repeats a call by itself and never rejects. `code` only goes with "exchange". */
export async function postSession(action: Action, code?: string): Promise<SessionAnswer> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS[action])
    try {
        const response = await fetch(`/api/session/${action}`, {
            method: "POST",
            headers: code ? { Authorization: `Bearer ${code}` } : {},
            credentials: "same-origin",
            cache: "no-store",
            redirect: "error",
            // The server checks the Origin. The app's own "no-referrer" policy can turn it into "null"; this one names the
            // site and still leaves out the path. For the same reason `mode` stays at its default.
            referrerPolicy: "strict-origin",
            // The page often leaves right after a logout.
            keepalive: action === "logout",
            signal: controller.signal,
        })
        if (response.status === 401) return { kind: "denied" }
        if (response.status === 409) {
            const error = await readJson(response)
            return { kind: error?.code === "LOGIN_PROOF_USED" ? "used" : "unavailable" }
        }
        if (!response.ok) return { kind: "unavailable" }
        if (action === "logout") return { kind: "done" }
        const token = (await readJson(response))?.accessToken
        return typeof token === "string" && namesAccount(token) ? { kind: "token", token } : { kind: "unreadable" }
    } catch {
        return { kind: "unavailable" }
    } finally {
        clearTimeout(timer)
    }
}

const readJson = (response: Response): Promise<Record<string, unknown> | null> => response.json().catch(() => null)

const LOCK_NAME = "fitcore-session"
/** Longer than a renewal with all its tries. A tab the system has frozen can hold the lock for as long as it sleeps. */
const LOCK_WAIT_MS = 50_000
let queue: Promise<unknown> = Promise.resolve()

/**
 * Runs `run` while no other tab talks to the session server. Every answer can replace the one cookie all tabs share, so an
 * overlap could bring a session back after its logout, or leave one account's cookie next to another account's token.
 * `busy` runs instead when the lock does not come free. Without Web Locks only the calls of this tab wait for each other.
 */
export function withSessionLock<T>(run: () => Promise<T>, busy: () => Promise<T>): Promise<T> {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks
    if (!locks) {
        const next = queue.then(run)
        queue = next.catch(() => {})
        return next
    }
    const waiting = new AbortController()
    const timer = setTimeout(() => waiting.abort(), LOCK_WAIT_MS)
    let started = false
    return locks
        .request(LOCK_NAME, { signal: waiting.signal }, () => {
            started = true
            clearTimeout(timer)
            return run()
        })
        .catch((error: unknown) => {
            clearTimeout(timer)
            if (started) throw error
            return busy()
        }) as Promise<T>
}

export function isLogoutPending(): boolean {
    try {
        return localStorage.getItem(PENDING_LOGOUT_KEY) === "1"
    } catch {
        return false
    }
}

export function clearPendingLogout(): void {
    try {
        localStorage.removeItem(PENDING_LOGOUT_KEY)
    } catch {
        // storage blocked: nothing was kept either
    }
}

/** Sends the logout. Call it inside the lock. Without a certain answer it stays owed. */
export async function sendLogout(): Promise<void> {
    const { kind } = await postSession("logout")
    if (kind === "done" || kind === "denied") clearPendingLogout()
}

/** Sends a logout that an earlier page or a lost connection left behind. A new sign-in in the meantime cancels it. */
export async function flushLogout(): Promise<void> {
    if (!isLogoutPending()) return
    await withSessionLock(
        async () => {
            if (isLogoutPending()) await sendLogout()
        },
        async () => {},
    )
}

/**
 * Ends the server session behind the cookie, whoever it belongs to. Safe to call right before leaving the page. In a
 * quarantined tab (lib/persona/page) the cookie is the real account's, and nothing done there signs it out.
 */
export function requestLogout(): void {
    if (typeof window === "undefined" || isPersonaPage()) return
    try {
        localStorage.setItem(PENDING_LOGOUT_KEY, "1")
    } catch {
        // Storage blocked: it cannot be remembered, so it is sent this once.
        void withSessionLock(sendLogout, sendLogout)
        return
    }
    void flushLogout()
}
