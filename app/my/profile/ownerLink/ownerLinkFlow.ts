/**
 * The parts of the account link that outlive a render: the pending request, the trip to the backend, the refresh after a
 * link and an unlink on its way. "Owner" is whoever proves to own both accounts, not a role.
 *
 * The ticket exists in three places only: the sessionStorage record of this tab, the body of the form POST and the body
 * of the confirm request. It is never put in React state, a URL, a log or an error, and the form leaves the page at once.
 */
import { toast } from "sonner"
import { decodeSession, readRequestAccountId, subscribeAccount } from "@/app/trainer/session"
import { isDemoMode } from "@/utils/demoMode"
import { normalizeAccountId } from "@/utils/accountScopedStorage"
import { useAuthStore } from "@/store/authStore"
import { rememberReturnPath } from "@/lib/axios/authRedirect"
import { getBackendBaseUrl } from "@/utils/backendBaseUrl"
import { rememberOAuthIntent } from "@/utils/oauthIntent"
import {
    deleteLink,
    failureOf,
    isOwnerProvider,
    isTicket,
    OWNER_LINK_API,
    postConfirmation,
    requestTicket,
    type OwnerLinkFailure,
    type OwnerProvider,
} from "./ownerLinkApi"
import { linkedText, unlinkedText } from "./ownerLinkCopy"

export const PENDING_KEY = "fitcore_owner_link"
export const RESULT_PARAM = "ownerLink"
/** Long enough to read which account was linked before the page loads again. */
export const REFRESH_DELAY_MS = 2000

export interface PendingOwnerLink {
    accountId: string
    ticket: string
    provider: OwnerProvider
}

/** Null when there is none, when it is not exactly what savePending wrote, or when storage is blocked. */
export function readPending(): PendingOwnerLink | null {
    if (typeof window === "undefined") return null
    try {
        const value = JSON.parse(window.sessionStorage.getItem(PENDING_KEY) ?? "null") as Partial<PendingOwnerLink> | null
        if (!value || !isOwnerProvider(value.provider)) return null
        if (!isTicket(value.ticket)) return null
        if (typeof value.accountId !== "string" || normalizeAccountId(value.accountId) !== value.accountId) return null
        return { accountId: value.accountId, ticket: value.ticket, provider: value.provider }
    } catch {
        return null
    }
}

function savePending(pending: PendingOwnerLink): boolean {
    try {
        window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending))
        return true
    } catch {
        return false
    }
}

export function clearPending(): void {
    try {
        window.sessionStorage.removeItem(PENDING_KEY)
    } catch {
        // storage blocked: nothing was written either
    }
}

/** Linked since this page was loaded, so the profile around the buttons is out of date. In memory: a page load ends it. */
let linked: { accountId: string; provider: OwnerProvider } | null = null

/** Drops the request, and the refresh after a link, as soon as the login they belong to is gone. */
function dropForeignPending(accountId: string | null): void {

    if (readPending()?.accountId !== accountId) clearPending()
    if (linked?.accountId !== accountId) linked = null
}

let watching = false

/**
 * Drops the request as soon as the login it belongs to is gone. The listeners stay for the rest of the page load: a
 * request waiting for the user outlives the profile screen, and the logout may happen on any other one.
 */
export function watchAccount(): void {
    const check = () => dropForeignPending(isDemoMode() ? null : readRequestAccountId())
    check()
    if (watching) return
    watching = true
    subscribeAccount(check)
    // The store tells its listeners before it writes localStorage, so read the token it hands over.
    useAuthStore.subscribe((state) => dropForeignPending(decodeSession(state.token)?.accountId ?? null))
}

/** Takes only our parameter out of the address bar. A null state lets Next update useSearchParams as well. */
export function stripResult(): void {
    const url = new URL(window.location.href)
    if (!url.searchParams.has(RESULT_PARAM)) return
    url.searchParams.delete(RESULT_PARAM)
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`)
}

export type Arrival =
    | { kind: "verified" | "confirming" | "linked"; provider: OwnerProvider }
    | { kind: "none" | "failed" | "missing" | "otherAccount" | "abandoned" }

/** What this page load means for the account. Reads only, because React may call it twice. */
export function readArrival(accountId: string): Arrival {
    if (typeof window === "undefined") return { kind: "none" }
    // The profile was closed when the answer came, so it still has to be refreshed.
    if (linked?.accountId === accountId) return { kind: "linked", provider: linked.provider }
    const pending = readPending()
    const own = pending?.accountId === accountId ? pending : null
    // The profile was closed and opened again while the answer is still on its way.
    if (confirmation && own) return { kind: "confirming", provider: own.provider }

    const result = new URLSearchParams(window.location.search).get(RESULT_PARAM)
    if (result === "failed") return { kind: "failed" }
    if (result === "verified") {
        if (own) return { kind: "verified", provider: own.provider }
        return { kind: pending ? "otherAccount" : "missing" }
    }
    return { kind: own ? "abandoned" : "none" }
}

/** A real form, so the browser itself carries the ticket to the backend in a request body. */
function submitTicket(action: string, ticket: string): void {
    const form = document.createElement("form")
    form.method = "post"
    form.action = action
    form.enctype = "application/x-www-form-urlencoded"
    form.target = "_top"
    const field = document.createElement("input")
    field.type = "hidden"
    field.name = "ticket"
    field.value = ticket
    form.appendChild(field)
    document.body.appendChild(form)
    try {
        form.submit()
    } finally {
        // The browser has read the fields by now, and a page restored by Back must not contain the ticket.
        form.remove()
    }
}

export type StartOutcome = "leaving" | "canceled" | "storage" | OwnerLinkFailure

/** Gets a ticket and leaves for the provider. An aborted start writes nothing and goes nowhere. */
export async function beginOwnerLink(accountId: string, provider: OwnerProvider, signal: AbortSignal): Promise<StartOutcome> {
    try {
        const action = `${getBackendBaseUrl()}${OWNER_LINK_API}/open`
        const ticket = await requestTicket(accountId, provider, signal)
        if (signal.aborted) return "canceled"
        // The mark makes the OAuth callback refuse a sign-in that comes back instead of our answer, which could otherwise
        // replace this login. Without it, or without the record, the way back could not be checked, so do not leave.
        if (!rememberOAuthIntent("link") || !savePending({ accountId, ticket, provider })) return "storage"
        submitTicket(action, ticket)
        return "leaving"
    } catch (error) {
        if (signal.aborted) return "canceled"
        clearPending()
        return failureOf(error)
    }
}

export type ConfirmOutcome = "linked" | "missing" | OwnerLinkFailure

let confirmation: Promise<ConfirmOutcome> | null = null

/** The confirmation that is on its way, if any. */
export const currentConfirmation = (): Promise<ConfirmOutcome> | null => confirmation

/**
 * Sends the confirmation. Call it from the user's click only. A second call joins the first, and the end does not depend
 * on the component: the result is told and remembered even if the profile is off screen. The login stays as it is, because
 * the server ends only the sessions of the empty account that was linked.
 */
export function confirmOwnerLink(accountId: string): Promise<ConfirmOutcome> {
    confirmation ??= runConfirmation(accountId).finally(() => {
        confirmation = null
    })
    return confirmation
}

async function runConfirmation(accountId: string): Promise<ConfirmOutcome> {
    const pending = readPending()
    let outcome: ConfirmOutcome = "missing"
    if (pending?.accountId === accountId) {
        try {
            await postConfirmation(accountId, pending.provider, pending.ticket)
            outcome = "linked"
        } catch (error) {
            outcome = failureOf(error)
        }
    }
    // Only an unknown result keeps the ticket: the user may ask again with it.
    if (outcome === "unknown") return outcome
    clearPending()
    stripResult()
    if (outcome === "linked" && pending) {
        linked = { accountId, provider: pending.provider }
        toast.success(linkedText(pending.provider), { id: "owner-link" })
    }
    return outcome
}

/**
 * Loads the page again, so that the profile and the provider list both come fresh from the server. Only the mounted profile
 * calls this, and only the account that was linked may be moved. Replaces, so Back cannot restore the locked page.
 */
export function refreshProfile(accountId: string): void {
    linked = null
    if (readRequestAccountId() !== accountId || decodeSession(useAuthStore.getState().token)?.accountId !== accountId) return
    window.location.replace("/my")
}

export type UnlinkOutcome = "unlinked" | OwnerLinkFailure

let unlinking: { accountId: string; outcome: Promise<UnlinkOutcome> } | null = null

/** This account's unlink that is on its way, if any. A status read before it ends would be out of date at once. */
export const currentUnlink = (accountId: string): Promise<UnlinkOutcome> | null =>
    unlinking?.accountId === accountId ? unlinking.outcome : null

/**
 * Call it from the user's confirming click only. The login stays as it is, and the server itself refuses to unlink the
 * current and the last login.
 */
export function unlinkProvider(accountId: string, provider: OwnerProvider): Promise<UnlinkOutcome> {
    const run = {
        accountId,
        outcome: runUnlink(accountId, provider).finally(() => {
            if (unlinking === run) unlinking = null
        }),
    }
    unlinking = run
    return run.outcome
}

async function runUnlink(accountId: string, provider: OwnerProvider): Promise<UnlinkOutcome> {
    try {
        await deleteLink(accountId, provider)
    } catch (error) {
        return failureOf(error)
    }
    // Told here, because the profile may be off screen by now.
    toast.success(unlinkedText(provider), { id: "owner-link" })
    return "unlinked"
}

/**
 * To the login page, for a login that is too old or for the other account. Nothing is signed out: the login in use stays
 * until a new one replaces it. The way back goes to storage and not to `?next=`, because with that the login page sends a
 * signed-in user straight back here.
 */
export function goToLogin(accountId: string): void {
    if (readRequestAccountId() !== accountId) return
    clearPending()
    rememberReturnPath("/my")
    window.location.assign("/login")
}
