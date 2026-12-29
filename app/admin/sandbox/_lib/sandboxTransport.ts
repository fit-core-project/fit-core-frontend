import { ContractError } from "@/app/trainer/contract"
import { AI_TIMEOUT_MS, DEFAULT_TIMEOUT_MS } from "@/lib/axios/requestPolicy"
import { SANDBOX_HEADER, type Method, type Persona } from "./sandboxContract"

/**
 * The sandbox has its own HTTP path. The app's AxiosController is not used on purpose: it reads the token from storage on
 * every request, checks the real account's AI budget, and logs the real account out on a 401.
 */
export interface SandboxRequest {
    method: Method
    path: string
    token: string
    /** Null only for what runs as the owner: the control calls and the AI readiness check. */
    persona: Persona | null
    body?: unknown
    signal?: AbortSignal
    ai?: boolean
    /** Instead of the usual limit for this kind of request. */
    timeoutMs?: number
}

export type SandboxSend = (request: SandboxRequest) => Promise<unknown>

/** The fields the shared error helpers read. Never the token, the request or the answer: a body can hold a code. */
export class SandboxRequestError extends Error {
    constructor(
        readonly code: "ERR_NETWORK" | "ECONNABORTED" | "ERR_CANCELED" | "ERR_BAD_RESPONSE",
        readonly response?: { status: number; data: { code?: string } },
    ) {
        super(`[Sandbox] ${response ? response.status : code}`)
        this.name = "SandboxRequestError"
    }
}

/** The server did not say that it applied the persona, so whatever it answered may be about the owner's real account. */
export class SandboxNotAppliedError extends Error {
    constructor() {
        super("[Sandbox] persona not applied")
        this.name = "SandboxNotAppliedError"
    }
}

/** Same order as AxiosController, so the token only goes to the server that confirmed the owner. */
function baseUrl(): string {
    const url = process.env.NEXT_PUBLIC_API_BASE_URL || process.env.NEXT_PUBLIC_BASE_URL
    // Without it the request would go to this web app's own origin.
    if (!url) throw new SandboxRequestError("ERR_NETWORK")
    return url.replace(/\/+$/, "")
}

function errorCode(body: string): string | undefined {
    try {
        const code: unknown = JSON.parse(body)?.code
        return typeof code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : undefined
    } catch {
        return undefined
    }
}

export const sendSandboxRequest: SandboxSend = async ({ method, path, token, persona, body, signal, ai = false, timeoutMs }) => {
    if (signal?.aborted) throw new SandboxRequestError("ERR_CANCELED")
    const url = baseUrl() + path
    const controller = new AbortController()
    const cancel = () => controller.abort()
    let timedOut = false
    const timer = setTimeout(
        () => {
            timedOut = true
            cancel()
        },
        timeoutMs ?? (ai ? AI_TIMEOUT_MS : DEFAULT_TIMEOUT_MS),
    )
    signal?.addEventListener("abort", cancel)

    let response: Response
    let answer: string
    try {
        response = await fetch(url, {
            method,
            headers: {
                Accept: "application/json",
                Authorization: `Bearer ${token}`,
                ...(persona ? { [SANDBOX_HEADER]: persona } : {}),
                ...(body === undefined ? {} : { "Content-Type": "application/json" }),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            cache: "no-store",
            // Only the bearer token identifies the caller, and a redirect may drop the header on its way.
            credentials: "omit",
            redirect: "error",
            referrerPolicy: "no-referrer",
            signal: controller.signal,
        })
        answer = await response.text()
    } catch {
        throw new SandboxRequestError(timedOut ? "ECONNABORTED" : controller.signal.aborted ? "ERR_CANCELED" : "ERR_NETWORK")
    } finally {
        clearTimeout(timer)
        signal?.removeEventListener("abort", cancel)
    }

    const applied = persona === null || response.headers.get(SANDBOX_HEADER) === persona
    if (!response.ok) {
        const { status } = response
        const code = errorCode(answer)
        // The server refuses the persona or the login itself in these cases, so there is nothing to echo.
        const refused = status === 401 || status === 403 || code?.startsWith("SANDBOX_")
        if (!applied && !refused) throw new SandboxNotAppliedError()
        throw new SandboxRequestError("ERR_BAD_RESPONSE", { status, data: { code } })
    }
    if (!applied) throw new SandboxNotAppliedError()
    if (answer === "") return null
    try {
        return JSON.parse(answer)
    } catch {
        throw new ContractError("sandbox json")
    }
}
