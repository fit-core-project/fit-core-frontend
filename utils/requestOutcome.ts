import { aiBlock, AiAccessError } from "@/lib/axios/paidAccess"

/**
 * What a failed write tells us about the server:
 * - notSent: the payload never left the browser.
 * - refused: the server answered that it did not do it.
 * - unknown: it may have been done. Timeouts, lost connections, 5xx, cancels and unreadable answers all end here.
 */
export type RequestOutcome = "notSent" | "refused" | "unknown"

export function requestOutcome(error: unknown): RequestOutcome {
    if (error instanceof AiAccessError) return "notSent"
    // Before the status: the server may send these codes with a 503.
    if (aiBlock(error)) return "refused"
    const status = (error as { response?: { status?: unknown } } | null)?.response?.status
    return typeof status === "number" && status >= 400 && status < 500 && status !== 408 ? "refused" : "unknown"
}

/**
 * What a failed AI request means for the daily count. Only a request that was never sent is known to be free; for a
 * lost one the server's own count is the only truth, so this never says that it was or was not counted.
 */
export function aiCountNote(outcome: RequestOutcome): string | null {
    if (outcome === "notSent") return "AI에 보내지 않아서 횟수는 줄지 않았어요."
    if (outcome === "unknown") return "보낸 요청이 이미 횟수에 포함됐을 수 있어요. 다시 보내면 새 요청이라 한 번 더 셀 수 있어요."
    return null
}

/** Stopping only stops waiting: the server may already be working on the request. */
export const AI_CANCEL_NOTE = "기다리기를 멈췄어요. 이미 보낸 요청은 횟수에 포함됐을 수 있어요."
