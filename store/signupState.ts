/**
 * What the sign-up screens remember in this browser. None of it is proof of consent: the server keeps that, see
 * store/agreementStore.
 *
 * Ticks: the member ticks both boxes on /login before leaving for the provider. They wait in sessionStorage for the next
 * callback, which sends them to the server for the account that comes back.
 *
 * Notice: why the last session ended, shown on /login.
 */
import { PRIVACY_VERSION, TERMS_VERSION } from "@/app/terms/version"

const PENDING_CONSENT_KEY = "fitcore_signup_consent_pending"
const JOINED_KEY = "fitcore_joined_here"
const NOTICE_KEY = "fitcore_sign_in_notice"
/** Ticks count only for the texts that were on screen. */
const TICKED_VERSIONS = `${TERMS_VERSION}|${PRIVACY_VERSION}`

/** "demo": the removed test mode was signed in. "account": the server no longer accepts or knows the account. */
export type SignInNotice = "demo" | "account"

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
    attempt(() => window.sessionStorage.setItem(PENDING_CONSENT_KEY, TICKED_VERSIONS), undefined)
}

export function clearPendingConsent(): void {
    attempt(() => window.sessionStorage.removeItem(PENDING_CONSENT_KEY), undefined)
}

/** True when both boxes were ticked for the current texts. Any callback uses the ticks up, also a failed one. */
export function takePendingConsent(): boolean {
    const versions = attempt(() => window.sessionStorage.getItem(PENDING_CONSENT_KEY), null)
    clearPendingConsent()
    return versions === TICKED_VERSIONS
}

/** Someone on this device already joined: /login opens on 로그인 instead of 회원가입. Decides nothing else. */
export function hasJoinedHere(): boolean {
    return attempt(() => window.localStorage.getItem(JOINED_KEY) === "1", false)
}

export function rememberJoinedHere(): void {
    attempt(() => window.localStorage.setItem(JOINED_KEY, "1"), undefined)
}

export function forgetJoinedHere(): void {
    attempt(() => window.localStorage.removeItem(JOINED_KEY), undefined)
}

export function rememberSignInNotice(notice: SignInNotice): void {
    attempt(() => window.sessionStorage.setItem(NOTICE_KEY, notice), undefined)
}

export function readSignInNotice(): SignInNotice | null {
    const value = attempt(() => window.sessionStorage.getItem(NOTICE_KEY), null)
    return value === "demo" || value === "account" ? value : null
}

export function clearSignInNotice(): void {
    attempt(() => window.sessionStorage.removeItem(NOTICE_KEY), undefined)
}
