/**
 * One-time browser reset for the account cutover: every existing account was deleted and all members sign up again.
 *
 * The same email may come back as a new account, so ownership checks by email cannot tell old data from new.
 * Everything Fit Core stored before the cutover is removed instead, whoever it belonged to.
 *
 * Must run before store/authStore is created, because the store reads its saved login while the module loads.
 *
 * Two markers with the same key, because localStorage is shared by all tabs and sessionStorage belongs to one:
 * - localStorage: the device was reset. Never reset again, or a new tab would drop a login made after the cutover.
 * - sessionStorage: this tab was reset. A tab from before the cutover still holds its old chat, OAuth intent or link
 *   ticket when another tab has already reset the device. Written on the first load, so a login or owner link
 *   started afterwards finds the marker when the provider sends the tab back.
 */
import { CLEAR_ROLE_COOKIE } from "@/lib/axios/authRedirect"

const MARKER_PREFIX = "fitcore_account_cutover:"
/** The version is part of the key: a later cutover needs a new version, and never undoes this one. */
export const ACCOUNT_CUTOVER_KEY = `${MARKER_PREFIX}v1`
const DONE = "done"

/** The saved login (store/authStore). The only Fit Core key without the prefix. */
const AUTH_STORAGE_KEY = "auth-storage"
/** Weight unit and rest sound (store/settingsStore). A device preference without account data. */
const SETTINGS_STORAGE_KEY = "fitcore-settings"
/** By prefix, not by list, so keys that only an older version wrote are removed as well. */
const FIT_CORE_KEY = /^fit[-_]?core[-_:]/i

/**
 * - "reset": the device was reset on this load.
 * - "current": the device was reset before. Leftovers of an old tab may have been removed.
 * - "incomplete": storage is missing or refused. Not recorded, so the next load tries again.
 */
export type AccountCutoverResult = "reset" | "current" | "incomplete"

function openStorage(name: "localStorage" | "sessionStorage"): Storage | null {
    try {
        return window[name] ?? null
    } catch {
        return null
    }
}

function isOldState(key: string): boolean {
    if (key === AUTH_STORAGE_KEY) return true
    return FIT_CORE_KEY.test(key) && key !== SETTINGS_STORAGE_KEY && !key.startsWith(MARKER_PREFIX)
}

function isDone(storage: Storage | null): boolean {
    try {
        return storage?.getItem(ACCOUNT_CUTOVER_KEY) === DONE
    } catch {
        return false
    }
}

function markDone(storage: Storage | null): void {
    if (isDone(storage)) return
    try {
        storage?.setItem(ACCOUNT_CUTOVER_KEY, DONE)
    } catch {
        // storage full or blocked: the next load tries again
    }
}

/** True only when every old key is gone. One key that cannot be removed does not stop the others. */
function removeOldState(storage: Storage | null): boolean {
    if (!storage) return false
    try {
        // Collected first: removing a key moves the index of the ones after it.
        const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((key) => key !== null && isOldState(key)) as string[]
        return keys
            .map((key) => {
                try {
                    storage.removeItem(key)
                    return storage.getItem(key) === null
                } catch {
                    return false
                }
            })
            .every(Boolean)
    } catch {
        return false
    }
}

/** An old ROLE_ADMIN cookie would still open /admin in proxy.ts. */
function clearRoleCookie(): void {
    try {
        if (typeof document !== "undefined") document.cookie = CLEAR_ROLE_COOKIE
    } catch {
        // cookies blocked: there is none to clear
    }
}

/** Safe to call on every load, and on the server, where it does nothing. Never throws. */
export function runAccountCutover(): AccountCutoverResult {
    if (typeof window === "undefined") return "incomplete"
    const local = openStorage("localStorage")
    const session = openStorage("sessionStorage")

    const tabDone = isDone(session)
    // A tab is marked only after the device was reset. If the device marker is missing anyway, it could not be saved,
    // and a login found now is a new one.
    const deviceDone = tabDone || isDone(local)

    if (!deviceDone) clearRoleCookie()
    const deviceClean = deviceDone || removeOldState(local)
    const tabClean = tabDone || removeOldState(session)

    if (!deviceClean) return "incomplete"
    markDone(local)
    if (tabClean) markDone(session)
    else if (session) return "incomplete"
    return deviceDone ? "current" : "reset"
}
