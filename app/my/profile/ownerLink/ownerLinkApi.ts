import AxiosController from "@/lib/axios/AxiosController"
import { runForAccount, SessionChangedError } from "@/app/trainer/session"
import { httpStatusOf } from "@/utils/activeWorkout"

/** Every login provider. Any of them can be the first login, and any other can be linked to it. */
export const OWNER_PROVIDERS = ["kakao", "naver", "google"] as const
export type OwnerProvider = (typeof OWNER_PROVIDERS)[number]

export const OWNER_LINK_API = "/api/v1/auth/owner-link"

/** What the server says about the signed-in account. No role is involved. */
export interface LinkStatus {
    /** Not linked yet. */
    providers: OwnerProvider[]
    linkedProviders: OwnerProvider[]
    /** The provider of this login. Null when it is not known, and then nothing may be unlinked. */
    owner?: boolean
    currentProvider: OwnerProvider | null
}

/**
 * - unknown: no usable status, so neither linking nor unlinking.
 * - available: can be linked.
 * - current, only, locked: linked, but may not be unlinked (this login, the last one, or this login is not known).
 * - linked: linked and may be unlinked.
 */
export type LinkState = "unknown" | "available" | "current" | "only" | "protected" | "locked" | "linked"

/**
 * "unknown": no usable answer, so the server may or may not have done it. Every other kind is a definite no.
 * "reauth": the login is too old for this. "reverse": only the other account may take over this one.
 */
export type OwnerLinkFailure = "session" | "reauth" | "forbidden" | "reverse" | "conflict" | "rejected" | "unknown"

export function isOwnerProvider(value: unknown): value is OwnerProvider {
    return OWNER_PROVIDERS.some((provider) => provider === value)
}

const isProviderList = (value: unknown): value is OwnerProvider[] => Array.isArray(value) && value.every(isOwnerProvider)

/** Strict: a misread answer must never open a link or an unlink. */
export function parseStatus(data: unknown): LinkStatus {
    const { providers, linkedProviders, currentProvider, owner } = (data ?? {}) as Record<string, unknown>
    if (
        !isProviderList(providers) ||
        !isProviderList(linkedProviders) ||
        !(currentProvider === null || isOwnerProvider(currentProvider)) ||
        providers.some((provider) => linkedProviders.includes(provider))
    ) {
        throw new Error("[OwnerLink] unexpected status")
    }
    return {
        owner: owner === true,
        // Filtering our own list also drops duplicates, which would hide that a login is the last one.
        providers: OWNER_PROVIDERS.filter((provider) => providers.includes(provider)),
        linkedProviders: OWNER_PROVIDERS.filter((provider) => linkedProviders.includes(provider)),
        // Unlinked from another device meanwhile: this login no longer says which method is in use.
        currentProvider: currentProvider !== null && linkedProviders.includes(currentProvider) ? currentProvider : null,
    }
}

export function linkStateOf(status: LinkStatus | null, provider: OwnerProvider): LinkState {
    if (status?.providers.includes(provider)) return "available"
    if (!status?.linkedProviders.includes(provider)) return "unknown"
    if (status.currentProvider === provider) return "current"
    if (status.owner && provider === "kakao") return "protected"
    if (status.linkedProviders.length < 2) return "only"
    return status.currentProvider === null ? "locked" : "linked"
}

/** The server issues 64 lowercase hex characters, good for one use. */
export const isTicket = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value)

export function parseTicket(data: unknown): string {
    const ticket = (data as { ticket?: unknown } | null | undefined)?.ticket
    // The value itself stays out of the error.
    if (!isTicket(ticket)) throw new Error("[OwnerLink] unexpected ticket")
    return ticket
}

/** Only the kind leaves this module: an axios error carries the ticket and the login token in its config. */
export function failureOf(error: unknown): OwnerLinkFailure {
    if (error instanceof SessionChangedError) return "session"
    const status = httpStatusOf(error)
    const code = (error as { response?: { data?: { code?: unknown } | null } } | null)?.response?.data?.code
    if (status === 401) return "session"
    if (status === 403) return code === "REAUTH_REQUIRED" ? "reauth" : "forbidden"
    // LINK_CONFLICT, and any 409 without a code we know.
    if (status === 409) return code === "REVERSE_REQUIRED" ? "reverse" : "conflict"
    if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) return "rejected"
    return "unknown"
}

/** Any other answer, a 200 page from a proxy included, does not prove that it was done. */
const ONLY_204 = { validateStatus: (status: number) => status === 204 }

export const fetchLinkStatus = (accountId: string, signal: AbortSignal): Promise<LinkStatus> =>
    runForAccount(accountId, async () => parseStatus(await AxiosController.get<unknown>(`${OWNER_LINK_API}/providers`, { signal })))

export const requestTicket = (accountId: string, provider: OwnerProvider, signal: AbortSignal): Promise<string> =>
    runForAccount(accountId, async () =>
        parseTicket(await AxiosController.post<unknown>(`${OWNER_LINK_API}/${provider}/start`, undefined, { signal })),
    )

export const postConfirmation = (accountId: string, provider: OwnerProvider, ticket: string): Promise<void> =>
    runForAccount(accountId, async () => {
        await AxiosController.post<unknown>(`${OWNER_LINK_API}/${provider}/confirm`, { ticket }, ONLY_204)
    })

export const deleteLink = (accountId: string, provider: OwnerProvider): Promise<void> =>
    runForAccount(accountId, async () => {
        await AxiosController.delete<unknown>(`${OWNER_LINK_API}/${provider}`, ONLY_204)
    })
