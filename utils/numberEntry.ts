import { KG_PER_LB, MAX_REPS, MAX_WEIGHT_KG, MIN_REPS, normalizeWeightKg, unitLabel, type WeightUnit } from "@/utils/workoutSets"

/* Numbers typed on the keypad of the workout player. The text is in the unit on screen, the result in kg. */

export type Entry<T> = { ok: true; value: T } | { ok: false; error: string }

/** Decimals that survive a save: kg are stored to 0.01, and lbs are shown to 0.1. */
export const WEIGHT_DECIMALS: Record<WeightUnit, number> = { kg: 2, lbs: 1 }

/** Whether the field may hold this text. A comma is accepted as a decimal point. Null: the key press is ignored. */
export function acceptDigits(text: string, decimals: number): string | null {
    const normalized = text.trim().replace(",", ".")
    const pattern = decimals > 0 ? new RegExp(`^\\d{0,4}(\\.\\d{0,${decimals}})?$`) : /^\d{0,3}$/
    if (!pattern.test(normalized)) return null
    return normalized.replace(/^0+(?=\d)/, "")
}

/** Empty or zero means no weight, as when stepping down to nothing. */
export function readWeight(text: string, unit: WeightUnit): Entry<number | null> {
    if (text === "") return { ok: true, value: null }
    const shown = Number(text)
    if (text === "." || !Number.isFinite(shown)) return { ok: false, error: "무게를 숫자로 입력해 주세요." }
    const kg = unit === "kg" ? shown : shown * KG_PER_LB
    if (kg > MAX_WEIGHT_KG) {
        const max = unit === "kg" ? MAX_WEIGHT_KG : Math.floor(MAX_WEIGHT_KG / KG_PER_LB)
        return { ok: false, error: `무게는 ${max}${unitLabel(unit)}까지 입력할 수 있어요.` }
    }
    return { ok: true, value: normalizeWeightKg(kg) }
}

export function readReps(text: string): Entry<number> {
    const reps = Number(text)
    if (text === "" || !Number.isInteger(reps) || reps < MIN_REPS || reps > MAX_REPS) {
        return { ok: false, error: `횟수는 ${MIN_REPS}회부터 ${MAX_REPS}회까지 입력할 수 있어요.` }
    }
    return { ok: true, value: reps }
}
