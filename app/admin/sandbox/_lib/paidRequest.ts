import { ContractError } from "@/app/trainer/contract"
import { decodeSession, runForAccount } from "@/app/trainer/session"
import { AI_READINESS_PATH, AI_READINESS_TIMEOUT_MS, readinessFromError, readReadiness } from "@/lib/axios/aiReadiness"
import { AiAccessError, readinessFeature, requireAllowance } from "@/lib/axios/paidAccess"
import { isAiRequestUrl, isCanceledError } from "@/lib/axios/requestPolicy"
import { parsePersonaBudget, PATHS } from "./sandboxContract"
import { SandboxRequestError, sendSandboxRequest, type SandboxRequest, type SandboxSend } from "./sandboxTransport"

/** Carries the server's own code too, so every screen names it the same whether the check or the request was refused. */
class AiNotReadyError extends AiAccessError {
    readonly response = { status: 503, data: { code: "AI_NOT_READY" } }
    constructor() {
        super("paidUnavailable", true)
    }
}

/** No usable answer, so nothing is known. A refusal keeps its own error, because it may have to close the persona. */
const isUnanswered = (cause: unknown): boolean =>
    cause instanceof ContractError ||
    (cause instanceof SandboxRequestError && !isCanceledError(cause) && (cause.response?.status ?? 500) >= 500)

/**
 * Two fresh answers, in this order: the feature is ready, and the persona's allowance is not used up. Neither is ever reused.
 * Unlike AxiosController, a server without the readiness endpoint gets no paid request: here the owner pays for a test.
 */
async function requirePaidAccess({ path, token, persona, signal }: SandboxRequest): Promise<void> {
    const feature = readinessFeature(path)
    const accountId = decodeSession(token)?.accountId
    if (!feature || !accountId || !persona) throw new AiAccessError("paidUnavailable")

    // Asked as the owner, without the persona. A 401 or 403 here says nothing about the persona and must not close it.
    const readiness = await runForAccount(accountId, () =>
        sendSandboxRequest({ method: "GET", path: AI_READINESS_PATH, token, persona: null, signal, timeoutMs: AI_READINESS_TIMEOUT_MS }).then(
            (data) => readReadiness(data, feature),
            (cause: unknown) => {
                if (isCanceledError(cause)) throw cause
                return readinessFromError(cause)
            },
        ),
    )
    if (readiness === "notReady") throw new AiNotReadyError()
    if (readiness !== "ready") throw new AiAccessError("paidUnavailable")

    const budget = await runForAccount(accountId, () =>
        sendSandboxRequest({ method: "GET", path: PATHS.budget, token, persona, signal }),
    ).catch((cause: unknown) => {
        throw isUnanswered(cause) ? new AiAccessError("paidUnavailable") : cause
    })
    requireAllowance(path, budget, (data) => parsePersonaBudget(data, persona))
}

/**
 * The way out for everything a persona sends. The path decides what is paid, so no screen can skip the check by leaving
 * out the `ai` flag, and a flagged path without a known feature is refused.
 */
export const sendPersonaRequest: SandboxSend = async (request) => {
    if (!request.ai && !isAiRequestUrl(request.path)) return sendSandboxRequest(request)
    await requirePaidAccess(request)
    return sendSandboxRequest({ ...request, ai: true })
}
