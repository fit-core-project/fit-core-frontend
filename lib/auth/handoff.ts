/**
 * The ways out of the sign-in screens. Each of them comes back through /oauth2/redirect, the one place that may store or
 * replace a login: OAuth2RedirectHandler checks who is signed in, uses the one-time code once and starts the session. An
 * email login goes through the same door, so it can never overwrite a login in a way a social one could not.
 */
import { rememberInviteVisit, type InviteKind } from "@/lib/invite/inviteCode"
import { INVITE_PATH, rememberReturnPath } from "@/lib/axios/authRedirect"
import { isLoginCode } from "@/lib/session/sessionApi"
import { clearPendingConsent, clearSignInNotice, rememberPendingConsent } from "@/store/signupState"
import { getBackendBaseUrl } from "@/utils/backendBaseUrl"
import { rememberOAuthIntent } from "@/utils/oauthIntent"
import { emailAuthApi, SOCIAL_SIGNUP_OPEN, type SocialProvider } from "./emailAuthApi"

/** An account that never joined is asked for consent in /onboarding. Nothing was ticked here. */
function prepareLogin(returnPath: string | null): void {
    // Why the last try ended says nothing about this one.
    clearSignInNotice()
    clearPendingConsent()
    // The round trip carries nothing but the code back.
    rememberReturnPath(returnPath)
    // Ends an earlier link attempt: from here on another account may be signed in.
    rememberOAuthIntent("login")
}

/** Only call it with both required boxes ticked. A new account goes on at /invite: the server knows what it accepted. */
function prepareSignup(kind: InviteKind | null): void {
    clearSignInNotice()
    rememberPendingConsent()
    rememberInviteVisit({ via: "signup", kind })
    rememberReturnPath(INVITE_PATH)
    rememberOAuthIntent("login")
}

export function leaveForProvider(provider: SocialProvider, returnPath: string | null): void {
    prepareLogin(returnPath)
    window.location.href = `${getBackendBaseUrl()}/oauth2/authorization/${provider}`
}

/** Never settles: the page is on its way out, and the form that waits for this stays busy, so nothing is sent twice. */
function openCallback(loginCode: string): Promise<never> {
    if (!isLoginCode(loginCode)) throw new Error("[EmailAuth] unexpected loginCode")
    // Replaces this page, so that Back does not lead to a form that still has the password in it.
    window.location.replace(`/oauth2/redirect#code=${loginCode}`)
    return new Promise(() => {})
}

export async function finishEmailLogin(loginCode: string, returnPath: string | null): Promise<never> {
    prepareLogin(returnPath)
    return openCallback(loginCode)
}

export async function finishEmailSignup(loginCode: string, kind: InviteKind | null): Promise<never> {
    prepareSignup(kind)
    return openCallback(loginCode)
}

/** A real form, so the browser itself carries the ticket to the backend in a request body. */
function submitTicket(ticket: string): void {
    // The app's "no-referrer" policy makes the browser send `Origin: null` with a form, which the server refuses. This one
    // names the site and still leaves out the path. The page is about to go, so nothing else is sent under it.
    const policy = document.createElement("meta")
    policy.name = "referrer"
    policy.content = "strict-origin"
    const form = document.createElement("form")
    form.method = "post"
    form.action = `${getBackendBaseUrl()}${SOCIAL_SIGNUP_OPEN}`
    form.enctype = "application/x-www-form-urlencoded"
    form.target = "_top"
    const field = document.createElement("input")
    field.type = "hidden"
    field.name = "ticket"
    field.value = ticket
    form.appendChild(field)
    document.head.appendChild(policy)
    document.body.appendChild(form)
    try {
        form.submit()
    } finally {
        // The browser has read the fields by now, and a page restored by Back must not contain the ticket.
        form.remove()
    }
}

/**
 * Signs up with a provider. The plain provider address would refuse somebody new, because no invitation goes with it.
 * Resolves false without leaving when the page was closed in the meantime.
 */
export async function leaveForSocialSignup(input: {
    provider: SocialProvider
    code: string
    kind: InviteKind | null
    signal: AbortSignal
}): Promise<boolean> {
    const ticket = await emailAuthApi.startSocialSignup(input.provider, input.code)
    if (input.signal.aborted) return false
    prepareSignup(input.kind)
    submitTicket(ticket)
    return true
}
