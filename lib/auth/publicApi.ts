/**
 * Calls that need no login: email sign-up, sign-in and recovery, and the preview of an invitation.
 *
 * They do not go through AxiosController. That one adds the token of the login in use, renews it on a 401 and ends it when
 * that fails, while here a 401 only means a wrong password. Nothing in this file can change the login in use.
 *
 * Bodies hold passwords and one-time codes, so neither the body nor the answer is part of an error.
 */
import { getBackendBaseUrl } from "@/utils/backendBaseUrl"

const TIMEOUT_MS = 20_000

/** `status` 0: no answer at all. `code` is the server's own name for what went wrong, never a text to show. */
export class PublicApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string | null = null,
        readonly retryAfterSec: number | null = null,
    ) {
        super(`[PublicApi] ${status} ${code ?? ""}`.trim())
        this.name = "PublicApiError"
    }
}

/** Null when the header is missing, or hidden from another origin. */
function retryAfter(headers: Headers | undefined): number | null {
    const seconds = Number(headers?.get("Retry-After") ?? Number.NaN)
    return Number.isInteger(seconds) && seconds > 0 ? seconds : null
}

const errorCode = (data: unknown): string | null => {
    const code = (data as { code?: unknown } | null | undefined)?.code
    return typeof code === "string" && /^[A-Z0-9_]{1,60}$/.test(code) ? code : null
}

/** Resolves with the JSON of a 2xx answer, or null when there is none. The caller checks its shape. */
export async function callPublic(method: "GET" | "POST", path: string, body?: object): Promise<unknown> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    let response: Response
    let data: unknown
    try {
        response = await fetch(`${getBackendBaseUrl()}${path}`, {
            method,
            headers: body ? { "Content-Type": "application/json" } : {},
            body: body ? JSON.stringify(body) : undefined,
            credentials: "omit",
            cache: "no-store",
            redirect: "error",
            signal: controller.signal,
        })
        data = await response.json().catch(() => null)
    } catch {
        // The original error can name the address and the request.
        throw new PublicApiError(0)
    } finally {
        clearTimeout(timer)
    }
    if (!response.ok) throw new PublicApiError(response.status, errorCode(data), retryAfter(response.headers))
    return data
}
