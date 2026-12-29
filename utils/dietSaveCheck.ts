import type { DietLogRequest, DietLogResponse } from "@/types/project"

const plain = (value: string | null | undefined): string => (value ?? "").trim().replace(/\s+/g, " ").toLowerCase()

const isSameFood = (request: DietLogRequest, item: DietLogResponse): boolean =>
    plain(request.foodName) === plain(item.foodName) && (!request.mealType || plain(request.mealType) === plain(item.mealType))

/**
 * Rows of that day that could be the ones an unanswered save wrote. Only food and meal are compared: the server
 * recomputes kcal, and a missed match would invite a duplicate. The same food can also have been logged earlier, so
 * a match is a question for the user, not proof.
 */
export const sameDietLogs = (requests: readonly DietLogRequest[], items: readonly DietLogResponse[]): DietLogResponse[] =>
    items.filter((item) => requests.some((request) => isSameFood(request, item)))

/** How many of the unanswered rows have a match. */
export const matchedRequestCount = (requests: readonly DietLogRequest[], items: readonly DietLogResponse[]): number =>
    requests.filter((request) => items.some((item) => isSameFood(request, item))).length
