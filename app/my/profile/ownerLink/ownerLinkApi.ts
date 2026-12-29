import AxiosController from "@/lib/axios/AxiosController"
import { runForAccount, SessionChangedError } from "@/app/trainer/session"
import { httpStatusOf } from "@/utils/activeWorkout"

export const OWNER_PROVIDERS = ["google", "naver"] as const
export type OwnerProvider = (typeof OWNER_PROVIDERS)[number]

export const OWNER_LINK_API = "/api/v1/auth/owner-link"

/** "unknown": no usable answer, so the server may or may not have done it. Every other kind is a definite no. */
export type OwnerLinkFailure = "session" | "forbidden" | "conflict" | "rejected" | "unknown"

export function isOwnerProvider(value: unknown): value is OwnerProvider {
    return OWNER_PROVIDERS.some((provider) => provider === value)
}

/** Strict: a misread answer must never look like the empty list, which opens the ordinary link flow. */
export function parseProviders(data: unknown): OwnerProvider[] {
    const providers = (data as { providers?: unknown } | null | undefined)?.providers
    if (!Array.isArray(providers) || !providers.every(isOwnerProvider)) throw new Error("[OwnerLink] unexpected providers")
    return OWNER_PROVIDERS.filter((provider) => providers.includes(provider))
}

export function parseTicket(data: unknown): string {
    const ticket = (data as { ticket?: unknown } | null | undefined)?.ticket
    // The value itself stays out of the error.
    if (typeof ticket !== "string" || ticket.trim() === "") throw new Error("[OwnerLink] unexpected ticket")
    return ticket
}

/** Only the kind leaves this module: an axios error carries the ticket and the login token in its config. */
export function failureOf(error: unknown): OwnerLinkFailure {
    if (error instanceof SessionChangedError) return "session"
    const status = httpStatusOf(error)
    if (status === 401) return "session"
    if (status === 403) return "forbidden"
    if (status === 409) return "conflict"
    if (status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429) return "rejected"
    return "unknown"
}

export const fetchOwnerProviders = (accountId: string, signal: AbortSignal): Promise<OwnerProvider[]> =>
    runForAccount(accountId, async () => parseProviders(await AxiosController.get<unknown>(`${OWNER_LINK_API}/providers`, { signal })))

export const requestTicket = (accountId: string, provider: OwnerProvider, signal: AbortSignal): Promise<string> =>
    runForAccount(accountId, async () =>
        parseTicket(await AxiosController.post<unknown>(`${OWNER_LINK_API}/${provider}/start`, undefined, { signal })),
    )

/** Resolves on 204 only. Any other answer, a 200 page from a proxy included, does not prove the link was made. */
export const postConfirmation = (accountId: string, provider: OwnerProvider, ticket: string): Promise<void> =>
    runForAccount(accountId, async () => {
        await AxiosController.post<unknown>(`${OWNER_LINK_API}/${provider}/confirm`, { ticket }, { validateStatus: (status) => status === 204 })
    })
