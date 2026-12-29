import type { DietLogResponse } from "@/types/project"
import { resolveDietKcal, type DietSource } from "@/utils/dietKcal"
import { defaultMealTypeByKstHour, MEAL_TYPES, type QuicklogDraftItem } from "@/utils/quicklogDraft"

const MEALS: readonly string[] = MEAL_TYPES
const NUMBER_AND_UNIT = /^(\d+(?:\.\d+)?)\s*(\D.*)$/

/** Fields for the edit sheet. The record's own words go along in `recordedAmount`, since not every amount is a number. */
function amountOf(log: DietLogResponse): Pick<QuicklogDraftItem, "amount" | "unit" | "recordedAmount"> {
    const amountRaw = log.amountRaw?.trim() || null
    const amountG = log.amountG ?? null
    if (!amountRaw && amountG === null) return { amount: null, unit: null }
    const recordedAmount = { amountG, amountRaw }
    if (!amountRaw) return { amount: amountG, unit: "g", recordedAmount }
    const [, value, unit] = NUMBER_AND_UNIT.exec(amountRaw) ?? []
    return value === undefined ? { amount: null, unit: null, recordedAmount } : { amount: Number(value), unit: unit.trim(), recordedAmount }
}

/**
 * Earlier records as rows of the review list, to be saved as new records.
 * - The kcal must come out as it was recorded. Where the server would compute another value from the source, the row goes
 *   out as "manual" with the recorded kcal.
 * - The time belongs to the earlier meal, so it is left out.
 * `startAt` keeps the row keys apart when the same record is added twice.
 */
export function toRepeatedItems(logs: readonly DietLogResponse[], startAt = 0, now: Date = new Date()): QuicklogDraftItem[] {
    return logs.map((log, index) => {
        const row = {
            foodName: log.foodName,
            ...amountOf(log),
            proteinG: log.proteinG ?? null,
            carbsG: log.carbsG ?? null,
            fatG: log.fatG ?? null,
            mealType: log.mealType && MEALS.includes(log.mealType) ? log.mealType : defaultMealTypeByKstHour(now),
            loggedAt: null,
            key: `repeat-${startAt + index}-${log.id}`,
        }
        const known = log.source === "db" || log.source === "db_estimate" || log.source === "ai" || log.source === "manual"
        const source = (known ? log.source : "manual") as DietSource
        const kcal = source === "ai" ? null : log.kcal
        const same = resolveDietKcal({ ...row, source, kcal }) === log.kcal
        return same ? { ...row, source, kcal } : { ...row, source: "manual" as const, kcal: log.kcal }
    })
}

/** Records of one day by meal, in the order of the day. */
export function mealsOf(logs: readonly DietLogResponse[]): { mealType: string | null; logs: DietLogResponse[] }[] {
    const order = (mealType: string | null) => (mealType === null ? 99 : MEALS.indexOf(mealType))
    const groups = new Map<string | null, DietLogResponse[]>()
    for (const log of logs) {
        const mealType = log.mealType && MEALS.includes(log.mealType) ? log.mealType : null
        groups.set(mealType, [...(groups.get(mealType) ?? []), log])
    }
    return [...groups].sort(([a], [b]) => order(a) - order(b)).map(([mealType, rows]) => ({ mealType, logs: rows }))
}
