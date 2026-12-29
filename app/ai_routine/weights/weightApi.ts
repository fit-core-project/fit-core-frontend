/**
 * /api/weight client for the workout screens. Every call is tied to the account that started it (runForAccount), and
 * nothing here logs: an Axios error keeps the request body, which can hold health answers.
 */
import type { AxiosRequestConfig } from "axios"
import AxiosController from "@/lib/axios/AxiosController"
import { runForAccount } from "@/app/trainer/session"
import type { WeightRecommendation } from "@/types/routine"
import { isFields, parseWeightRecommendation, WeightContractError } from "@/utils/weightRecommendation"
import type { FeedbackRequest, RecommendRequest } from "./weightSession"

const BASE = "/api/weight"

/** Between two sets a late suggestion is worth nothing. */
const TIMEOUT_MS = 10_000

/**
 * A 401 is read here as "no suggestion" and never ends the login. A server without this endpoint answers 401 too, and the
 * next ordinary request finds out about a login that really ended. Neither call is sent a second time by itself.
 */
const config = (signal?: AbortSignal): AxiosRequestConfig => ({
    timeout: TIMEOUT_MS,
    signal,
    validateStatus: (status) => (status >= 200 && status < 300) || status === 401,
})

const weightApi = {
    /** Creates a suggestion on the server, so a repeat is a new one: only send it again when the member asks. */
    recommend: (accountId: string, request: RecommendRequest, signal?: AbortSignal): Promise<WeightRecommendation> =>
        runForAccount(accountId, async () =>
            parseWeightRecommendation(await AxiosController.post<unknown>(`${BASE}/recommend`, request, config(signal)), request.exerciseId),
        ),

    /** The server keeps one result per suggestion. */
    sendFeedback: (accountId: string, feedback: FeedbackRequest): Promise<void> =>
        runForAccount(accountId, async () => {
            const saved = await AxiosController.post<unknown>(`${BASE}/feedback`, feedback, config())
            if (!isFields(saved) || saved.recommendationId !== feedback.recommendationId) throw new WeightContractError("feedback")
        }),
}

/**
 * What became of the suggestions, sent once the workout itself is saved. The member never waits for it and is not told
 * when it fails: the workout is complete without it. One failure ends it, so an unreachable server is asked only once.
 */
export async function reportResults(accountId: string, results: readonly FeedbackRequest[]): Promise<void> {
    try {
        for (const result of results) await weightApi.sendFeedback(accountId, result)
    } catch {
        // not logged: the error keeps the request
    }
}

export default weightApi
