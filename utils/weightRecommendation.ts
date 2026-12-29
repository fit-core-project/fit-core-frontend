/**
 * Reads the load suggestions of /api/weight/recommend and of a generated routine. Weights come from the server only:
 * nothing here calculates or corrects one. An answer that cannot be read safely counts as no suggestion at all.
 */
import type { RoutineBlock, RoutineDraft, SetPrescription, WeightConfidence, WeightRecentSet, WeightRecommendation } from "@/types/routine"
import { getKstToday } from "@/utils/date"
import { isLoadUnit } from "@/utils/loadUnit"
import { readReasons } from "@/utils/weightReasons"
import { MAX_WEIGHT_KG } from "@/utils/workoutSets"

/** Names the field, never the value: an answer holds the member's training history. */
export class WeightContractError extends Error {
    constructor(field: string) {
        super(`[Weight Contract] ${field}`)
        this.name = "WeightContractError"
    }
}

type Fields = Record<string, unknown>

export const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value)

const CONFIDENCES: readonly WeightConfidence[] = ["HIGH", "MEDIUM", "LOW"]

const isLoad = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_WEIGHT_KG

function flag(value: unknown, field: string): boolean {
    // A missing `blocked` must not pass for "go ahead".
    if (typeof value !== "boolean") throw new WeightContractError(field)
    return value
}

/** Rows that cannot be shown are left out; they are background, not the suggestion itself. */
function readRecent(value: unknown): WeightRecentSet[] {
    if (!Array.isArray(value)) return []
    return value.flatMap((row): WeightRecentSet[] => {
        if (!isFields(row) || typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(row.date)) return []
        if (typeof row.reps !== "number" || !Number.isInteger(row.reps) || row.reps < 1) return []
        return [
            {
                date: row.date.slice(0, 10),
                weightKg: isLoad(row.weightKg) ? row.weightKg : null,
                reps: row.reps,
                rir: typeof row.rir === "number" && Number.isFinite(row.rir) && row.rir >= 0 ? row.rir : null,
            },
        ]
    })
}

export function parseWeightRecommendation(data: unknown, exerciseId: string, receivedOn: string = getKstToday()): WeightRecommendation {
    if (!isFields(data)) throw new WeightContractError("recommendation")
    if (data.exerciseId !== exerciseId) throw new WeightContractError("exerciseId")
    const weightKg = data.weightKg ?? null
    if (weightKg !== null && !isLoad(weightKg)) throw new WeightContractError("weightKg")
    const unit = data.unit ?? undefined
    if (unit !== undefined && !isLoadUnit(unit)) throw new WeightContractError("unit")
    const recommendationId = typeof data.recommendationId === "string" && data.recommendationId.trim() !== "" ? data.recommendationId : null
    // Without a number there is nothing to report back. The shared demo account gets such answers without an id.
    if (recommendationId === null && weightKg !== null) throw new WeightContractError("recommendationId")
    const confidence = CONFIDENCES.find((item) => item === data.confidence)
    if (!confidence) throw new WeightContractError("confidence")
    const blocked = flag(data.blocked, "blocked")
    return {
        recommendationId,
        exerciseId,
        weightKg,
        ...(unit ? { unit } : {}),
        confidence,
        reasons: readReasons(data.reasons, { hasWeight: weightKg !== null, blocked }),
        exploration: flag(data.exploration, "exploration"),
        recent: readRecent(data.recent),
        blocked,
        receivedOn,
    }
}

/** A suggestion that is stored on this device. Null when it cannot be read or belongs to another exercise. */
export function readStoredRecommendation(data: unknown, exerciseId: string): WeightRecommendation | null {
    try {
        const receivedOn = isFields(data) && typeof data.receivedOn === "string" ? data.receivedOn : ""
        return parseWeightRecommendation(data, exerciseId, receivedOn)
    } catch {
        return null
    }
}

export function withoutRecommendation(set: SetPrescription): SetPrescription {
    const rest = { ...set }
    delete rest.weightRecommendation
    return rest
}

const mapSets = (block: RoutineBlock, change: (set: SetPrescription) => SetPrescription): RoutineBlock =>
    Array.isArray(block.prescription) ? { ...block, prescription: block.prescription.map(change) } : block

/** For everything that leaves this device as a routine: saved routines can be shared with a trainer. */
export const withoutRecommendations = (blocks: readonly RoutineBlock[]): RoutineBlock[] => blocks.map((block) => mapSets(block, withoutRecommendation))

const namesLoad = (text: unknown): boolean => typeof text === "string" && /\d\s*(kg|kilo|킬로|키로)/i.test(text.normalize("NFKC"))

/**
 * The server replaces every load of the AI with its own or with none, but leaves the AI's texts as they are. A text that
 * names a load would then contradict the plan, so it goes, also from what is saved later.
 */
function withoutOutdatedLoads(draft: RoutineDraft): RoutineDraft {
    const sets = draft.routineBlocks.flatMap((block) => (Array.isArray(block.prescription) ? block.prescription : []))
    const replaced = sets.some((set) => set.weightRecommendation != null) || sets.every((set) => set.targetWeightKg == null)
    if (!replaced) return draft
    return {
        ...draft,
        rationaleSummary: Array.isArray(draft.rationaleSummary) ? draft.rationaleSummary.filter((text) => !namesLoad(text)) : draft.rationaleSummary,
        routineBlocks: draft.routineBlocks.map((block) => (namesLoad(block.exerciseRationale) ? { ...block, exerciseRationale: "" } : block)),
    }
}

/** A generated routine with its suggestions checked. A broken one is dropped and never costs the member the routine. */
export function withCheckedRecommendations(generated: RoutineDraft): RoutineDraft {
    if (!Array.isArray(generated.routineBlocks)) return generated
    const receivedOn = getKstToday()
    const draft = withoutOutdatedLoads(generated)
    return {
        ...draft,
        routineBlocks: draft.routineBlocks.map((block) =>
            mapSets(block, (set) => {
                if (!("weightRecommendation" in set)) return set
                const recommendation = readStoredRecommendation({ ...set.weightRecommendation, receivedOn }, block.exerciseId)
                return recommendation ? { ...set, weightRecommendation: recommendation } : withoutRecommendation(set)
            }),
        ),
    }
}

export const CONFIDENCE_LABEL: Record<WeightConfidence, string> = {
    HIGH: "신뢰도 높음",
    MEDIUM: "신뢰도 보통",
    LOW: "신뢰도 낮음",
}
