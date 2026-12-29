/**
 * What the sign-up screens remember in this browser. None of it is proof of consent: the server keeps that, see
 * store/agreementStore.
 *
 * Ticks: the member ticks both boxes on /signup before the account is made. They wait in sessionStorage for the next
 * callback, which sends them to the server for the account that comes back.
 *
 * Notice: why the last session or sign-up ended, shown on /login and /signup.
 */
import { PRIVACY_VERSION, TERMS_VERSION } from "@/app/terms/version"
import { accountStorage, tabStorage } from "@/lib/persona/storage"

const PENDING_CONSENT_KEY = "fitcore_signup_consent_pending"
const JOINED_KEY = "fitcore_joined_here"
const NOTICE_KEY = "fitcore_sign_in_notice"
/** Ticks count only for the texts that were on screen. */
const TICKED_VERSIONS = `${TERMS_VERSION}|${PRIVACY_VERSION}`

/** "demo": the removed test mode was signed in. "account": the server no longer accepts or knows the account. */
const NOTICES = [
    "demo",
    "account",
    // What a login provider came back with for somebody who has no account yet.
    "inviteRequired",
    "inviteInvalid",
    "inviteUnavailable",
    "linkRequired",
    "signupFailed",
] as const
export type SignInNotice = (typeof NOTICES)[number]

/** Storage can be blocked. Ticks then read as missing and are asked again. */
function attempt<T>(run: () => T, fallback: T): T {
    if (typeof window === "undefined") return fallback
    try {
        return run()
    } catch {
        return fallback
    }
}

export function rememberPendingConsent(): void {
    attempt(() => tabStorage().setItem(PENDING_CONSENT_KEY, TICKED_VERSIONS), undefined)
}

export function clearPendingConsent(): void {
    attempt(() => tabStorage().removeItem(PENDING_CONSENT_KEY), undefined)
}

/** True when both boxes were ticked for the current texts. Any callback uses the ticks up, also a failed one. */
export function takePendingConsent(): boolean {
    const versions = attempt(() => tabStorage().getItem(PENDING_CONSENT_KEY), null)
    clearPendingConsent()
    return versions === TICKED_VERSIONS
}

/** Someone on this device already joined. Only a hint: it proves neither an account nor a consent. */
export function hasJoinedHere(): boolean {
    return attempt(() => accountStorage().getItem(JOINED_KEY) === "1", false)
}

export function rememberJoinedHere(): void {
    attempt(() => accountStorage().setItem(JOINED_KEY, "1"), undefined)
}

export function forgetJoinedHere(): void {
    attempt(() => accountStorage().removeItem(JOINED_KEY), undefined)
}

export function rememberSignInNotice(notice: SignInNotice): void {
    attempt(() => tabStorage().setItem(NOTICE_KEY, notice), undefined)
}

export function readSignInNotice(): SignInNotice | null {
    const value = attempt(() => tabStorage().getItem(NOTICE_KEY), null)
    return NOTICES.find((notice) => notice === value) ?? null
}

export function clearSignInNotice(): void {
    attempt(() => tabStorage().removeItem(NOTICE_KEY), undefined)
}
