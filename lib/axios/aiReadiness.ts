/** Answers { paidReady, readyFeatures } for a signed-in account. This is the only place the path is written. */
export const AI_READINESS_PATH = "/api/v1/ai/readiness"
/** The server gives its own check 3 seconds, so a longer wait means the answer is not coming. */
export const AI_READINESS_TIMEOUT_MS = 10_000

/** Says that nothing was counted, so it is only for an outage the server stated outright. See isAiNotReady. */
export const AI_NOT_READY_COPY =
    "지금은 이 AI 기능을 잠시 이용할 수 없어요. 기존 기록은 그대로 남아 있고, 이번 요청으로 AI 이용 횟수는 차감되지 않았어요. 잠시 후 다시 시도해 주세요."

/** "legacy" is a server from before this endpoint. "unknown" is every answer that settles nothing. */
export type AiReadiness = "ready" | "notReady" | "legacy" | "unknown"

/** paidReady true only means that some feature is ready, so the requested one must be listed too. */
export function readReadiness(data: unknown, feature: string): AiReadiness {
    const { paidReady, readyFeatures } = (data ?? {}) as { paidReady?: unknown; readyFeatures?: unknown }
    if (paidReady === false) return "notReady"
    if (paidReady !== true || !Array.isArray(readyFeatures) || !readyFeatures.every((item) => typeof item === "string")) return "unknown"
    return readyFeatures.includes(feature) ? "ready" : "notReady"
}

/** The server refused before reserving quota. Both parts are needed: a bare 503 says nothing about quota. */
export function isNotReadyResponse(error: unknown): boolean {
    const response = (error as { response?: { status?: unknown; data?: { code?: unknown } | null } } | null | undefined)?.response
    return response?.status === 503 && response.data?.code === "AI_NOT_READY"
}

export function readinessFromError(error: unknown): AiReadiness {
    if (isNotReadyResponse(error)) return "notReady"
    const status = (error as { response?: { status?: unknown } } | null | undefined)?.response?.status
    return status === 404 ? "legacy" : "unknown"
}
