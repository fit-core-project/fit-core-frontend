/**
 * What AxiosController does differently in the page of a test role.
 *
 * - Only the paths the server opens for a role leave the browser, with the role's own token and without cookies or the
 *   sandbox header. The header belongs to the older way in, and the server refuses both together.
 * - Every successful answer names the role. One that does not, or that is about another account, ends the role unread.
 * - A refused token is replaced once and only a read is sent again. A write never is, whatever happened to it.
 */
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from "axios"
import { AUTH_EXPIRED_FLAG, isCanceledError } from "@/lib/axios/requestPolicy"
import { renewPersona } from "./enter"
import { beginPersonaWrite, checkPersona, endPersona, isPersonaPage, type PersonaEntry } from "./page"
import { isPersonaAnswer, SANDBOX_HEADER } from "./persona"

/** The config stays the same object from the first interceptor to the last one. */
export type PersonaConfig = InternalAxiosRequestConfig & {
    /** The refused token of the request that this one repeats. */
    fitcoreRepeatOf?: string
    /** Set while a write is on its way. */
    fitcoreWrite?: () => void
}

const isRead = (method: string | undefined) => ["get", "head"].includes((method ?? "get").toLowerCase())

/** ROLE-contract.md. Everything else is refused by the server too, but it must not even get the chance. */
const ANY_METHOD = /^\/api\/(?:diet-logs|nutrition-targets|programs|routines|workouts|ai|trainer|weight)(?:\/|$)/
const READ_ONLY = /^\/api\/(?:(?:users|exercises)(?:\/|$)|profile\/check-nickname\/[^/]+$|v1\/ai\/readiness$)/
const PROFILE = "/api/profile/me"

/** The path as the server will read it, or null for another host and for anything that could be read in two ways. */
function plainPath(url: string | undefined): string | null {
    const path = (url ?? "").split(/[?#]/)[0]
    if (!path.startsWith("/") || /\/\/|\\|%2e|%2f|%5c/i.test(path)) return null
    try {
        const parsed = new URL(path, "http://app.invalid")
        // Dot segments would be gone by now.
        return parsed.host === "app.invalid" && parsed.pathname.length >= path.length ? parsed.pathname : null
    } catch {
        return null
    }
}

export function isPersonaRoute(method: string | undefined, url: string | undefined): boolean {
    const path = plainPath(url)
    if (path === null) return false
    if (ANY_METHOD.test(path)) return true
    if (path === PROFILE) return isRead(method) || method?.toLowerCase() === "put"
    return isRead(method) && READ_ONLY.test(path)
}

/** For a request that has no answer to show, like one without a connection. */
const withoutAnswer = (config: InternalAxiosRequestConfig) => new AxiosError("Network Error", AxiosError.ERR_NETWORK, config)

/** Before anything else about the request, so that a write counts from the press on. */
export function openPersonaRequest(config: PersonaConfig): void {
    if (!isPersonaRoute(config.method, config.url)) {
        // The same answer as the server's, so every screen explains it the way it does for a real account.
        const refusal = { status: 403, statusText: "", headers: {}, config, data: { code: "SANDBOX_ROUTE_BLOCKED" } }
        throw new AxiosError("Request failed with status code 403", AxiosError.ERR_BAD_REQUEST, config, null, refusal)
    }
    config.withCredentials = false
    config.headers.delete(SANDBOX_HEADER)
    if (!isRead(config.method)) config.fitcoreWrite ??= beginPersonaWrite()
}

export const closePersonaRequest = (config: PersonaConfig | undefined): void => config?.fitcoreWrite?.()

/** The last step before the request leaves, because the checks in between can take a while: this role's token or nothing. */
export function signPersonaRequest(config: PersonaConfig): PersonaConfig {
    const entry = checkPersona()
    if (!entry) throw withoutAnswer(config)
    config.headers.Authorization = `Bearer ${entry.token}`
    return config
}

/** The two answers that say whose they are. */
function isAboutRole({ persona, userId }: PersonaEntry, { config, data }: AxiosResponse): boolean {
    const path = plainPath(config.url)
    if (path === "/api/trainer/me" && isRead(config.method)) return isPersonaAnswer(data, persona)
    if (path !== PROFILE) return true
    const named = (data as { userId?: unknown } | null)?.userId
    return typeof named === "string" && named.toLowerCase() === userId.toLowerCase()
}

/** Throws for an answer that must not be used. */
export function acceptPersonaAnswer(response: AxiosResponse): void {
    const { config, headers } = response
    try {
        const entry = checkPersona()
        if (!entry) throw withoutAnswer(config)
        if (headers[SANDBOX_HEADER.toLowerCase()] !== entry.persona) endPersona("unconfirmed")
        else if (!isAboutRole(entry, response)) endPersona("identity")
        else return
        throw withoutAnswer(config)
    } finally {
        // Last: when the owner waits to go back, this ends the role, and a save that worked must not look like a failed one.
        closePersonaRequest(config)
    }
}

type Failure = { config?: PersonaConfig; response?: { status?: number; data?: { code?: unknown } | null } } & Record<string, unknown>

/** Rejects with what the caller may know, or resolves with the answer of a read that was sent once more. */
export async function refusePersonaAnswer(error: Failure, sendAgain: (config: PersonaConfig) => Promise<unknown>): Promise<unknown> {
    try {
        return await judgeRefusal(error, sendAgain)
    } finally {
        closePersonaRequest(error.config)
    }
}

async function judgeRefusal(error: Failure, sendAgain: (config: PersonaConfig) => Promise<unknown>): Promise<unknown> {
    const { config, response } = error
    if (isCanceledError(error) || !config) throw error
    if (!checkPersona()) throw withoutAnswer(config)

    const code = response?.data?.code
    if (code === "SANDBOX_OWNER_ONLY") endPersona("owner")
    if (code === "SANDBOX_NOT_READY") endPersona("reset")
    if (response?.status !== 401) throw error

    const sent = String(config.headers?.Authorization ?? "").replace(/^Bearer /, "")
    const outcome = config.fitcoreRepeatOf ? "ended" : await renewPersona(sent, { refused: true })
    if (outcome === "renewed" && isRead(config.method)) return sendAgain({ ...config, fitcoreRepeatOf: sent })
    if (outcome === "renewed" || outcome === "unavailable") throw withoutAnswer(config)
    // A new token was refused as well, or there is none any more.
    if (isPersonaPage()) endPersona("refused")
    error[AUTH_EXPIRED_FLAG] = true
    throw error
}
