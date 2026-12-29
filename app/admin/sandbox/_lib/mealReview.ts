/**
 * What of an AI analysis can be saved, as the request that the app's own quick log sends for it (utils/quicklogDraft.ts).
 * Nothing is repaired or left out in silence: a food that cannot be saved keeps its name and says why.
 */
import type { DietLogRequest } from "@/types/project"
import { resolveDietKcal } from "@/utils/dietKcal"
import { mealLabel } from "@/utils/displayLabels"
import { draftItemToRequest, hasDraftItemErrors, isDraftItemSaveable, toDraftItems, type MealType } from "@/utils/quicklogDraft"
import type { DietItem } from "./sandboxContract"

/** Two limits of the server that the quick log leaves to it. */
const MAX_NAME = 255
const MAX_AMOUNT_TEXT = 50

export type ReviewedMeal = { name: string } & ({ request: DietLogRequest; problem: null } | { request: null; problem: string })

/** `eaten` is the meal for a food without one, as in the quick log. */
export function reviewMeals(items: readonly DietItem[], date: string, eaten: MealType): ReviewedMeal[] {
    return items.map(({ name, meal }) => {
        const refuse = (problem: string): ReviewedMeal => ({ name, request: null, problem })
        if (!meal) return refuse("읽을 수 없는 값이 있어요")
        const [draft] = toDraftItems([meal], eaten)
        if (!isDraftItemSaveable(draft)) return refuse("영양 정보가 없어요")
        const request = draftItemToRequest(draft, date)
        const tooLong = request.foodName.length > MAX_NAME || (request.amountRaw?.length ?? 0) > MAX_AMOUNT_TEXT
        if (tooLong || hasDraftItemErrors(draft)) return refuse("저장할 수 있는 범위를 넘었어요")
        return { name, request, problem: null }
    })
}

type Facts = Pick<DietLogRequest, "mealType" | "amountG" | "amountRaw" | "kcal" | "proteinG" | "carbsG" | "fatG">

/** The server keeps one decimal. */
const grams = (value: number) => `${Math.round(value * 10) / 10}g`

/** "간식 · 200ml · 0kcal · 탄수화물 0g …". A 0 is shown, a missing value is not. */
export function mealFacts({ mealType, amountG, amountRaw, kcal, proteinG, carbsG, fatG }: Facts): string {
    const nutrient = (label: string, value: number | null | undefined) => (value == null ? null : `${label} ${grams(value)}`)
    return [
        mealLabel(mealType),
        amountRaw || (amountG == null ? null : grams(amountG)),
        kcal == null ? null : `${kcal.toLocaleString()}kcal`,
        nutrient("탄수화물", carbsG),
        nutrient("단백질", proteinG),
        nutrient("지방", fatG),
    ]
        .filter((fact) => fact !== null)
        .join(" · ")
}

/** With the calories the server will store, which are not always the ones of the analysis: see resolveDietKcal. */
export const requestFacts = (request: DietLogRequest): string => mealFacts({ ...request, kcal: resolveDietKcal(request) })

/** "물 외 1개" */
export const mealNames = ([first, ...rest]: readonly DietLogRequest[]): string =>
    rest.length === 0 ? first.foodName : `${first.foodName} 외 ${rest.length}개`
