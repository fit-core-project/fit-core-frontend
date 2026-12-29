import { TrainerAdminError, isIdentifier, toTrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"

/**
 * What the adapters for delegation, second factor, research and the analysis consent have in common: when a request may
 * leave at all, and how an answer is read. Paths and field names stay in each adapter.
 */

interface RequestConfig {
    signal?: AbortSignal
    params?: Record<string, string | number>
    responseType?: "blob"
}

/** The part of AxiosController used here. Its interceptor already unwraps `response.data`. */
export interface StaffHttp {
    get(url: string, config?: RequestConfig): Promise<unknown>
    post(url: string, data?: unknown, config?: RequestConfig): Promise<unknown>
    put(url: string, data?: unknown, config?: RequestConfig): Promise<unknown>
    delete(url: string, config?: RequestConfig): Promise<unknown>
}

export interface StaffApiOptions {
    http: StaffHttp
    enabled: boolean
    /** Demo mode or the page of a test role. Neither may read or change anything about a real account. */
    isIsolated: () => boolean
}

export type Call = <T>(request: () => Promise<unknown>, parse: (value: unknown) => T | Promise<T>) => Promise<T>

/** Sends nothing while the feature is off or the page is isolated, and turns every failure into a TrainerAdminError. */
export const createStaffCall =
    ({ enabled, isIsolated }: Pick<StaffApiOptions, "enabled" | "isIsolated">): Call =>
    async (request, parse) => {
        if (!enabled) throw new TrainerAdminError("disabled")
        if (isIsolated()) throw new TrainerAdminError("demo")
        try {
            return await parse(await request())
        } catch (error) {
            throw toTrainerAdminError(error)
        }
    }

/** Another account signed in somewhere else in this browser while the request was out. Not a code of the server. */
export const SESSION_CHANGED = "SESSION_CHANGED"

/** Null when this server does not have the endpoint yet, which is a state to show and not a failure to retry. */
export async function orClosed<T>(request: Promise<T>): Promise<T | null> {
    try {
        return await request
    } catch (cause) {
        const error = toTrainerAdminError(cause)
        if (error.kind === "not-found" || error.code === "FEATURE_DISABLED") return null
        throw error
    }
}

/* ---------- reading an answer: copied field by field, so an unlisted field never reaches a screen ---------- */

export type Raw = Record<string, unknown>

export function malformed(): never {
    throw new TrainerAdminError("malformed")
}

export const readRecord = (value: unknown): Raw =>
    typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : malformed()

export const readList = <T>(value: unknown, read: (item: unknown) => T): T[] => (Array.isArray(value) ? value.map(read) : malformed())

/** Ids go into URL paths, so "..", "/" and "?" must never pass. */
export const readId = (value: unknown): string => (isIdentifier(value) ? value : malformed())

export const readOptionalId = (value: unknown): string | null => (isIdentifier(value) ? value : null)

export const readFlag = (value: unknown): boolean => (typeof value === "boolean" ? value : malformed())

export const readCount = (value: unknown): number =>
    typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : malformed()

export const readOneOf = <T extends string>(value: unknown, allowed: readonly T[]): T => allowed.find((item) => item === value) ?? malformed()

/** Control and bidi-override characters are removed because they can disguise a name. Line breaks stay. */
export function readText(value: unknown): string | null {
    if (typeof value !== "string") return null
    return value.replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "").trim() || null
}

export const readRequiredText = (value: unknown): string => readText(value) ?? malformed()

/** Hides an address the backend forgot to mask. */
export function readMaskedEmail(value: unknown): string | null {
    const text = readText(value)
    return text && /[*•●]/.test(text) ? text : null
}

/** A timestamp without an offset is UTC, not the browser's local time. */
export function readInstant(value: unknown): string | null {
    if (typeof value !== "string") return null
    const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** A Korean calendar day. Kept as text: turned into a Date it could move by a day. */
export function readDay(value: unknown): string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) malformed()
    const date = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : malformed()
}

/** 204 has no body. Any other content (a proxy page, another DTO) does not confirm the change. */
export const readNoContent = (value: unknown): void => (value === "" || value === null || value === undefined ? undefined : malformed())

const DAY = new Intl.DateTimeFormat("ko-KR", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" })

/** "2027-01-04" as "2027년 1월 4일". */
export const formatDay = (day: string): string => DAY.format(new Date(`${day}T00:00:00Z`))
