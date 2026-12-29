/**
 * What the workout knows about load suggestions, and what of it may be sent.
 *
 * - Suggestions need training data only: the exercise, the planned set and the sets done so far.
 * - Condition, sleep, soreness and pain are health data. They are sent only after the member agreed for this workout
 *   (`condition` is set), and only the answers that were given.
 * - Pain always ends the suggestions for an exercise on this device, with or without that agreement.
 * - Whatever is not known is left out. Planned RIR and rest are never passed off as what happened.
 */
import type { RoutineBlock, WeightRecommendation } from "@/types/routine"
import type { ActualSet } from "@/utils/activeWorkout"
import { getKstToday } from "@/utils/date"
import { isFields, readStoredRecommendation } from "@/utils/weightRecommendation"
import { actualFor, clampReps, isBodyweightSet, normalizeWeightKg, setKey } from "@/utils/workoutSets"

export type Readiness = "LOW" | "NORMAL" | "HIGH"
const READINESS: readonly Readiness[] = ["LOW", "NORMAL", "HIGH"]
export const MAX_DOMS = 5
export const MAX_SLEEP_HOURS = 24

/** Muscle slugs of today's routine that hurt, or a part it does not train. An empty answer means "no pain". */
export interface PainAnswer {
    muscles: string[]
    other: boolean
}

/** Stored only once the member agreed to use it. Every answer is optional. */
export interface ConditionAnswers {
    readiness?: Readiness
    sleepHours?: number
    doms?: number
    pain?: PainAnswer
}

export type WeightDecision = "ACCEPTED" | "REJECTED"

/** A suggestion for one set and what the member did with it. */
export interface WeightHint {
    /** The request it answers. Another earlier set or condition makes it outdated. */
    signature: string
    recommendation: WeightRecommendation
    decision?: WeightDecision
    /** The load before it was applied, for undo. */
    beforeKg?: number | null
    reason?: string
}

export interface WeightProgress {
    condition: ConditionAnswers | null
    hints: Record<string, WeightHint>
}

export const EMPTY_WEIGHT_PROGRESS: WeightProgress = { condition: null, hints: {} }

/* ---------- restoring after a reload ---------- */

export function parseCondition(value: unknown): ConditionAnswers | null {
    if (!isFields(value)) return null
    const answers: ConditionAnswers = {}
    const readiness = READINESS.find((item) => item === value.readiness)
    if (readiness) answers.readiness = readiness
    const { sleepHours, doms, pain } = value
    if (typeof sleepHours === "number" && sleepHours >= 0 && sleepHours <= MAX_SLEEP_HOURS) answers.sleepHours = sleepHours
    if (typeof doms === "number" && Number.isInteger(doms) && doms >= 0 && doms <= MAX_DOMS) answers.doms = doms
    if (isFields(pain)) {
        answers.pain = {
            muscles: Array.isArray(pain.muscles) ? pain.muscles.filter((item): item is string => typeof item === "string") : [],
            other: pain.other === true,
        }
    }
    return Object.keys(answers).length > 0 ? answers : null
}

export function parseWeightProgress(value: unknown): WeightProgress {
    if (!isFields(value)) return EMPTY_WEIGHT_PROGRESS
    const hints: Record<string, WeightHint> = {}
    for (const [key, hint] of Object.entries(isFields(value.hints) ? value.hints : {})) {
        if (!isFields(hint) || typeof hint.signature !== "string" || !isFields(hint.recommendation)) continue
        const recommendation = readStoredRecommendation(hint.recommendation, String(hint.recommendation.exerciseId))
        if (!recommendation) continue
        hints[key] = {
            signature: hint.signature,
            recommendation,
            ...(hint.decision === "ACCEPTED" || hint.decision === "REJECTED" ? { decision: hint.decision } : {}),
            ...(hint.beforeKg === null || typeof hint.beforeKg === "number" ? { beforeKg: hint.beforeKg } : {}),
            ...(typeof hint.reason === "string" ? { reason: hint.reason } : {}),
        }
    }
    return { condition: parseCondition(value.condition), hints }
}

/* ---------- which sets get a suggestion ---------- */

/** The contract's set types. One that has no counterpart is left out of a request. */
const SET_TYPES: Record<string, string> = { working: "WORKING", warmup: "WARMUP", drop: "DROP", assisted: "ASSISTED", forced: "FORCED" }

const setTypeOf = (block: RoutineBlock, index: number): string | undefined => SET_TYPES[(block.prescription[index]?.setType || "working").toLowerCase()]

/** The request does not say what kind of set comes next, so a warm-up would get the load of a working set. */
export const takesSuggestion = (block: RoutineBlock, index: number): boolean => setTypeOf(block, index) === "WORKING" && !isBodyweightSet(block, index)

/* ---------- safety stops ---------- */

export type PainStop = "set" | "condition" | "profile"

export function painStopFor(
    block: RoutineBlock,
    blockIndex: number,
    actuals: Record<string, ActualSet>,
    condition: ConditionAnswers | null,
    profilePain: readonly string[],
): PainStop | null {
    if (block.prescription.some((_, index) => actuals[setKey(blockIndex, index)]?.pain)) return "set"
    const muscles = block.primaryMuscles ?? []
    const pain = condition?.pain
    // An exercise that does not say what it trains cannot be ruled out.
    if (pain && (pain.other || pain.muscles.some((muscle) => muscles.length === 0 || muscles.includes(muscle)))) return "condition"
    return muscles.some((muscle) => profilePain.includes(muscle)) ? "profile" : null
}

/* ---------- what is sent ---------- */

interface PreviousSet {
    unit?: WeightRecommendation["unit"]
    weightKg?: number
    reps: number
    rir?: number
    failed?: true
    formIssue?: true
    setType?: string
}

export interface RecommendRequest {
    exerciseId: string
    exerciseName?: string
    setIndex: number
    targetReps?: number
    targetRir?: number
    readiness?: Readiness
    sleepHours?: number
    doms?: number
    pain?: boolean
    previousSets?: PreviousSet[]
}

export interface FeedbackRequest {
    recommendationId: string
    decision: "ACCEPTED" | "MODIFIED" | "REJECTED"
    actualWeightKg?: number
    actualReps?: number
    actualRir?: number
    failed?: true
    formIssue?: true
    pain?: true
    reason?: string
    setType?: string
}

/** The parts of a done set that both requests share. Pain is not among them. */
function doneSet(block: RoutineBlock, index: number, actual: ActualSet) {
    const setType = setTypeOf(block, index)
    return {
        ...(actual.isFailure ? { failed: true as const } : {}),
        ...(actual.formIssue ? { formIssue: true as const } : {}),
        ...(setType ? { setType } : {}),
    }
}

/** `equipmentId` is left out on purpose: the server then uses the gear selected at /my/equipment. */
export function buildRecommendRequest(input: {
    block: RoutineBlock
    blockIndex: number
    setIndex: number
    checkedSets: ReadonlySet<string>
    actuals: Record<string, ActualSet>
    condition: ConditionAnswers | null
    hints?: WeightProgress["hints"]
}): RecommendRequest {
    const { block, blockIndex, setIndex, checkedSets, actuals, condition } = input
    const set = block.prescription[setIndex]
    const previousSets = block.prescription.flatMap((_, index): PreviousSet[] => {
        if (!checkedSets.has(setKey(blockIndex, index))) return []
        const actual = actualFor(actuals, block, blockIndex, index)
        const weightKg = normalizeWeightKg(actual.weightKg)
        const hint = input.hints?.[setKey(blockIndex, index)]?.recommendation
        const unit = (hint?.exerciseId === block.exerciseId ? hint : generatedToday(block, index))?.unit
        return [
            {
                ...(weightKg !== null ? { weightKg } : {}),
                ...(unit && weightKg !== null ? { unit } : {}),
                reps: clampReps(actual.reps),
                ...(actual.rir !== undefined ? { rir: actual.rir } : {}),
                ...doneSet(block, index, actual),
            },
        ]
    })
    const noPain = condition?.pain && !condition.pain.other && condition.pain.muscles.length === 0
    return {
        exerciseId: block.exerciseId,
        ...(block.exerciseName ? { exerciseName: block.exerciseName } : {}),
        setIndex: setIndex + 1,
        ...(Number.isInteger(set.targetReps) && set.targetReps > 0 ? { targetReps: set.targetReps } : {}),
        ...(Number.isFinite(set.targetRir) && set.targetRir >= 0 ? { targetRir: set.targetRir } : {}),
        ...(condition?.readiness ? { readiness: condition.readiness } : {}),
        ...(condition?.sleepHours !== undefined ? { sleepHours: condition.sleepHours } : {}),
        ...(condition?.doms !== undefined ? { doms: condition.doms } : {}),
        // An exercise that pain rules out is never asked about, so `true` has no place here.
        ...(noPain ? { pain: false } : {}),
        ...(previousSets.length > 0 ? { previousSets } : {}),
    }
}

/** Loads the member sees as the same: a step in lb and back can leave a rest of a few grams. */
export const isSameLoad = (a: number | null, b: number | null): boolean => Math.abs((a ?? 0) - (b ?? 0)) < 0.05

/** One result per suggestion the member decided on and whose set was done. Ignoring one is not a decision. */
export function buildFeedback(
    progress: WeightProgress,
    blocks: readonly RoutineBlock[],
    checkedSets: ReadonlySet<string>,
    actuals: Record<string, ActualSet>,
): FeedbackRequest[] {
    return blocks.flatMap((block, blockIndex) =>
        block.prescription.flatMap((_, index): FeedbackRequest[] => {
            const key = setKey(blockIndex, index)
            const hint = progress.hints[key]
            const recommendationId = hint?.recommendation.recommendationId
            if (!hint?.decision || !recommendationId || !checkedSets.has(key) || hint.recommendation.exerciseId !== block.exerciseId) return []
            const actual = actualFor(actuals, block, blockIndex, index)
            const actualWeightKg = normalizeWeightKg(actual.weightKg)
            const changed = hint.decision === "ACCEPTED" && !isSameLoad(actualWeightKg, hint.recommendation.weightKg)
            return [
                {
                    recommendationId,
                    decision: changed ? "MODIFIED" : hint.decision,
                    ...(actualWeightKg !== null ? { actualWeightKg } : {}),
                    actualReps: clampReps(actual.reps),
                    ...(actual.rir !== undefined ? { actualRir: actual.rir } : {}),
                    ...doneSet(block, index, actual),
                    ...(actual.pain && progress.condition ? { pain: true as const } : {}),
                    ...(hint.reason && (changed || hint.decision === "REJECTED") ? { reason: hint.reason } : {}),
                },
            ]
        }),
    )
}

/* ---------- the suggestion for the set at hand ---------- */

/** The one that came with a routine generated today. An older one was for the member's state on another day. */
export function generatedToday(block: RoutineBlock, index: number): WeightRecommendation | null {
    const recommendation = readStoredRecommendation(block.prescription[index]?.weightRecommendation, block.exerciseId)
    return recommendation?.receivedOn === getKstToday() ? recommendation : null
}

export type WeightView =
    /** This set gets no suggestion (bodyweight, warm-up). */
    | { kind: "none" }
    | { kind: "pain"; stop: PainStop }
    | { kind: "hint"; hint: WeightHint }
    /** Nothing is known yet for this request. */
    | { kind: "wanted"; signature: string }

export function weightViewFor(input: {
    blocks: readonly RoutineBlock[]
    blockIndex: number
    setIndex: number
    checkedSets: ReadonlySet<string>
    actuals: Record<string, ActualSet>
    progress: WeightProgress
    profilePain: readonly string[]
}): WeightView {
    const { blocks, blockIndex, setIndex, checkedSets, actuals, progress, profilePain } = input
    const block = blocks[blockIndex]
    if (!block?.prescription[setIndex] || !block.exerciseId) return { kind: "none" }
    const stop = painStopFor(block, blockIndex, actuals, progress.condition, profilePain)
    if (stop) return { kind: "pain", stop }
    if (!takesSuggestion(block, setIndex)) return { kind: "none" }

    const request = buildRecommendRequest({ block, blockIndex, setIndex, checkedSets, actuals, condition: progress.condition, hints: progress.hints })
    const signature = JSON.stringify(request)
    // Condition answers make the one from the generation outdated.
    const generated = (index: number) => (progress.condition ? null : generatedToday(block, index))

    // Once the server advised against it, it is not asked again for the later sets of this exercise.
    for (let index = 0; index < setIndex; index++) {
        const earlier = progress.hints[setKey(blockIndex, index)]?.recommendation ?? generated(index)
        if (earlier?.blocked) return { kind: "hint", hint: { signature, recommendation: earlier } }
    }
    const known = progress.hints[setKey(blockIndex, setIndex)]
    if (known?.signature === signature) return { kind: "hint", hint: known }
    const recommendation = request.previousSets ? null : generated(setIndex)
    return recommendation ? { kind: "hint", hint: { signature, recommendation } } : { kind: "wanted", signature }
}

/** New answers can lift a block or change a number, so only what belongs to a done set stays. */
export function withCondition(progress: WeightProgress, condition: ConditionAnswers | null, checkedSets: ReadonlySet<string>): WeightProgress {
    const kept = Object.entries(progress.hints).filter(([key, hint]) => checkedSets.has(key) && !hint.recommendation.blocked)
    return { condition, hints: Object.fromEntries(kept) }
}
