import type { ExerciseCatalogItem, RecentRecord } from "@/services/mockDataFactory"
import type { RoutineBlock, SetPrescription } from "@/types/routine"
import { equipmentLabel, muscleLabel } from "@/utils/displayLabels"
import { NUMERIC_RANGES, validateNumericRange } from "@/utils/numericValidation"
import { withoutRecommendation } from "@/utils/weightRecommendation"

export type WeightUnit = "kg" | "lbs"

const KG_TO_LBS = 2.20462

const round1 = (value: number) => Math.round(value * 10) / 10

/**
 * The model always stores kg with one decimal. 1 lbs is ~0.45 kg, so a 0.1 kg grid keeps every whole-lbs
 * value distinguishable and rounding the display back to whole lbs recovers exactly what was typed.
 */
export function displayToStoredKg(value: number, unit: WeightUnit): number {
    return round1(unit === "lbs" ? value / KG_TO_LBS : value)
}

/** View-only conversion. The stored kg is never re-rounded by this; only the shown number is. */
export function kgToDisplay(kg: number, unit: WeightUnit): number {
    return unit === "lbs" ? Math.round(kg * KG_TO_LBS) : kg
}

/** Bodyweight (null or 0) shows as an empty field so the "맨몸" placeholder appears. */
export function formatWeight(kg: number | null, unit: WeightUnit): string {
    return kg == null || !Number.isFinite(kg) || kg <= 0 ? "" : String(kgToDisplay(kg, unit))
}

export type SetField = "weight" | "reps" | "rest"

/**
 * Draft weight rule, matching the player: empty or 0 means bodyweight (stored as null), otherwise up to 500kg.
 * Kept local so the shared NUMERIC_RANGES (onboarding working weight etc.) are not loosened.
 */
export const DRAFT_WEIGHT_MAX_KG = NUMERIC_RANGES.weightKg.max
export const DRAFT_WEIGHT_MESSAGE = `무게는 0~${DRAFT_WEIGHT_MAX_KG}kg로 입력해 주세요. 0이나 빈칸은 맨몸이에요.`

export type ParsedSetInput = { ok: true; value: number | null } | { ok: false; message: string }

/**
 * Parses what the user typed into a set field. Weight may be empty or 0 (bodyweight = null); reps and rest may not.
 * Weight comes back as stored kg.
 */
export function parseSetInput(field: SetField, raw: string, unit: WeightUnit = "kg"): ParsedSetInput {
    const text = raw.trim()
    if (field === "weight") {
        if (text === "") return { ok: true, value: null }
        const num = Number(text)
        if (!Number.isFinite(num) || num < 0) return { ok: false, message: DRAFT_WEIGHT_MESSAGE }
        const kg = displayToStoredKg(num, unit)
        if (kg === 0) return { ok: true, value: null }
        return kg <= DRAFT_WEIGHT_MAX_KG ? { ok: true, value: kg } : { ok: false, message: DRAFT_WEIGHT_MESSAGE }
    }
    const name = field === "reps" ? "reps" : "restSec"
    if (text === "") return { ok: false, message: NUMERIC_RANGES[name].message }
    const num = Number(text)
    const verdict = validateNumericRange(name, num)
    return verdict === true ? { ok: true, value: num } : { ok: false, message: verdict }
}

/** Every routine the retired demo made in this browser has such an id. It is no routine of the signed-in account. */
export function isRetiredDemoDraft(routineDraftId: string | null | undefined): boolean {
    return routineDraftId?.startsWith("demo-") === true
}

/**
 * Puts the picked exercise into a block. Sets and rest stay; everything that described the previous exercise goes.
 * Weights and reps come from the member's last record. Without one the weights of another exercise must not stay: 72.5kg
 * from a barbell says nothing about dumbbells or a push-up, so they become unspecified.
 */
export function withExercise(block: RoutineBlock, item: ExerciseCatalogItem, record: RecentRecord | null): RoutineBlock {
    const lastWeight = record && record.defaultWeight > 0 && record.defaultWeight <= DRAFT_WEIGHT_MAX_KG ? record.defaultWeight : null
    const lastReps = record && validateNumericRange("reps", record.defaultReps) === true ? record.defaultReps : null
    const keepsWeights = !record && block.exerciseId === item.id
    return {
        order: block.order,
        clientBlockId: block.clientBlockId,
        exerciseId: item.id,
        exerciseName: item.nameKr,
        equipmentType: item.equipment,
        primaryMuscles: item.primaryMuscle ? [item.primaryMuscle] : [],
        exerciseRationale: `${muscleLabel(item.primaryMuscle)} 주동근 운동 (${equipmentLabel(item.equipment)})`,
        substitutionCandidates: [],
        prescription: block.prescription.map((set) => ({
            // The suggested load was for the previous exercise too.
            ...withoutRecommendation(set),
            targetWeightKg: keepsWeights ? set.targetWeightKg : lastWeight,
            targetReps: lastReps ?? set.targetReps,
        })),
    }
}

/** One edited value of a set. A suggested load was for the old target, and can be too heavy for more reps, so it goes. */
export function withSetValue(set: SetPrescription, field: keyof SetPrescription, value: number | null): SetPrescription {
    const edited = { ...set, [field]: value }
    return field === "targetReps" || field === "targetRir" ? withoutRecommendation(edited) : edited
}

/** `order` is the place in the list. Adding and removing leaves gaps and doubles, so it is counted again before saving. */
export const inOrder = (blocks: readonly RoutineBlock[]): RoutineBlock[] => blocks.map((block, index) => ({ ...block, order: index + 1 }))

/** One place up (-1) or down (1), numbered again. The same list comes back when there is no place to go. */
export function movedBlock(blocks: RoutineBlock[], blockId: string, step: -1 | 1): RoutineBlock[] {
    const from = blocks.findIndex((block) => block.clientBlockId === blockId)
    const to = from + step
    if (from < 0 || to < 0 || to >= blocks.length) return blocks
    const moved = [...blocks]
    ;[moved[from], moved[to]] = [moved[to], moved[from]]
    return inOrder(moved)
}

export type DraftInvalidReason = "noExercises" | "emptyExercise" | "noSets" | "setOutOfRange"

/** Why a routine cannot be saved, or null when it can. Applies to AI and manual routines alike. */
export function draftInvalidReason(blocks: readonly RoutineBlock[]): DraftInvalidReason | null {
    if (blocks.length === 0) return "noExercises"
    if (blocks.some((block) => !block.exerciseId || block.exerciseId.trim() === "")) return "emptyExercise"
    if (blocks.some((block) => block.prescription.length === 0)) return "noSets"
    const inRange = blocks.every((block) =>
        block.prescription.every(
            (s) =>
                Number.isInteger(s.targetReps) &&
                s.targetReps >= NUMERIC_RANGES.reps.min &&
                s.targetReps <= NUMERIC_RANGES.reps.max &&
                // 0 is bodyweight, like null (the player treats <= 0 as 맨몸).
                (s.targetWeightKg === null || (s.targetWeightKg >= 0 && s.targetWeightKg <= DRAFT_WEIGHT_MAX_KG)) &&
                s.targetRestSec >= NUMERIC_RANGES.restSec.min &&
                s.targetRestSec <= NUMERIC_RANGES.restSec.max,
        ),
    )
    return inRange ? null : "setOutOfRange"
}

export const DRAFT_INVALID_MESSAGE: Record<DraftInvalidReason, string> = {
    noExercises: "운동을 하나 이상 추가해야 저장할 수 있어요.",
    emptyExercise: "운동을 고르지 않은 칸이 있어요. 운동을 고르거나 빼 주세요.",
    noSets: "세트가 없는 운동이 있어요. 세트를 추가하세요.",
    setOutOfRange: `세트 값을 확인하세요. 횟수 ${NUMERIC_RANGES.reps.min}~${NUMERIC_RANGES.reps.max}회, 무게 0~${DRAFT_WEIGHT_MAX_KG}kg(0은 맨몸), 휴식 ${NUMERIC_RANGES.restSec.min}~${NUMERIC_RANGES.restSec.max}초 안이어야 해요.`,
}
