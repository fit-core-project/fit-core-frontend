/**
 * Every request of the weight screen and the guards for its answers. All of them go through `session.call`, which asks
 * the server first whether it still answers as this persona. The guards copy only what is shown or sent back, and an
 * error names the field, never the value.
 */
import type { LoadUnit } from "@/types/routine"
import { isLoadUnit } from "@/utils/loadUnit"
import { ContractError, parseLinks } from "@/app/trainer/contract"
import { dayText, instantDayText } from "@/app/trainer/shares/shareText"
import type { PersonaSession } from "../_lib/sandboxSession"
import { amount, count, day, flag, label, list, oneOf, optional, parseCatalog, record, same, text } from "../pt/parse"
import { WEIGHT_PATHS } from "./allow"

const CONFIDENCES = ["HIGH", "MEDIUM", "LOW"] as const
const DECISIONS = ["ACCEPTED", "MODIFIED", "REJECTED"] as const

export type Confidence = (typeof CONFIDENCES)[number]
export type Decision = (typeof DECISIONS)[number]
export type Readiness = "LOW" | "NORMAL" | "HIGH"

export interface Ask {
    exerciseId: string
    exerciseName: string
    targetReps: number | null
    readiness: Readiness | null
    pain: boolean
}

export interface Advice {
    unit?: LoadUnit
    recommendationId: string
    exerciseId: string
    /** Null when there is none, and always when the server blocked it. */
    weightKg: number | null
    confidence: Confidence
    reasons: string[]
    exploration: boolean
    recent: { date: string; weightKg: number | null; reps: number | null; rir: number | null }[]
    blocked: boolean
}

/** What the member decided and, once it is done, how it went. The server keeps one per recommendation. */
export interface Feedback {
    recommendationId: string
    decision: Decision
    actualWeightKg?: number | null
    actualReps?: number | null
    actualRir?: number | null
    failed?: boolean
    formIssue?: boolean
    pain?: boolean
    reason?: string | null
}

/** One feedback as the trainer may read it. */
export interface SharedFeedback {
    recommendationId: string
    exerciseId: string
    day: string | null
    decision: Decision
    recommendedWeightKg: number | null
    actualWeightKg: number | null
    actualReps: number | null
    actualRir: number | null
    failed: boolean
    formIssue: boolean
    pain: boolean
    reason: string | null
}

/** The trainer's limits for one exercise. A PUT replaces all of it, so every field is kept, also those without an input. */
export interface Constraint {
    exerciseId: string
    weightKg: number | null
    fixed: boolean
    maxWeightKg: number | null
    unitKg: number | null
    minReps: number | null
    maxReps: number | null
    targetRir: number | null
    deloadUntil: string | null
    deloadPercent: number | null
    note: string | null
}

export interface MemberWeight {
    feedback: SharedFeedback[]
    constraints: Constraint[]
}

const yes = (value: unknown, field: string): boolean => optional(value, field, flag) ?? false

export function parseAdvice(data: unknown, exerciseId: string): Advice {
    const d = record(data, "recommendation")
    const unit = d.unit ?? undefined
    if (unit !== undefined && !isLoadUnit(unit)) throw new ContractError("unit")
    const blocked = flag(d.blocked, "blocked")
    const weightKg = optional(d.weightKg, "weightKg", amount)
    return {
        recommendationId: text(d.recommendationId, "recommendationId"),
        exerciseId: same(d.exerciseId, exerciseId, "exerciseId"),
        ...(unit ? { unit } : {}),
        weightKg: blocked ? null : weightKg,
        confidence: oneOf(d.confidence, CONFIDENCES, "confidence"),
        reasons: list(d.reasons, "reasons").flatMap((reason) => label(reason) ?? []),
        exploration: flag(d.exploration, "exploration"),
        recent: list(d.recent, "recent").map((item) => {
            const set = record(item, "recent[]")
            return {
                date: day(set.date, "date"),
                weightKg: optional(set.weightKg, "weightKg", amount),
                reps: optional(set.reps, "reps", count),
                rir: optional(set.rir, "rir", amount),
            }
        }),
        blocked,
    }
}

/** Only the id and the decision prove that it was stored. More conditions would report a stored one as uncertain. */
function parseRecorded(data: unknown, sent: Feedback): void {
    const d = record(data, "feedback")
    same(d.recommendationId, sent.recommendationId, "recommendationId")
    same(d.decision, sent.decision, "decision")
}

export function parseSharing(data: unknown, asked?: boolean): boolean {
    const enabled = flag(record(data, "sharing").enabled, "enabled")
    if (asked !== undefined && enabled !== asked) throw new ContractError("enabled")
    return enabled
}

/** Times without a zone are Korean ones in this contract, unlike in /api/trainer, so their day is taken as it is. */
const recordedDay = (value: string): string | null =>
    /T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) && !Number.isNaN(Date.parse(value)) ? instantDayText(value) : dayText(value)

export function parseFeedback(data: unknown): SharedFeedback[] {
    return list(data, "feedback").map((item) => {
        const d = record(item, "feedback[]")
        return {
            recommendationId: text(d.recommendationId, "recommendationId"),
            exerciseId: text(d.exerciseId, "exerciseId"),
            day: typeof d.recordedAt === "string" ? recordedDay(d.recordedAt) : null,
            decision: oneOf(d.decision, DECISIONS, "decision"),
            recommendedWeightKg: optional(d.recommendedWeightKg, "recommendedWeightKg", amount),
            actualWeightKg: optional(d.actualWeightKg, "actualWeightKg", amount),
            actualReps: optional(d.actualReps, "actualReps", count),
            actualRir: optional(d.actualRir, "actualRir", amount),
            failed: yes(d.failed, "failed"),
            formIssue: yes(d.formIssue, "formIssue"),
            pain: yes(d.pain, "pain"),
            reason: label(d.reason),
        }
    })
}

export function parseConstraint(data: unknown, asked?: string): Constraint {
    const d = record(data, "prescription")
    const exerciseId = text(d.exerciseId, "exerciseId")
    return {
        exerciseId: asked === undefined ? exerciseId : same(exerciseId, asked, "exerciseId"),
        weightKg: optional(d.weightKg, "weightKg", amount),
        fixed: yes(d.fixed, "fixed"),
        maxWeightKg: optional(d.maxWeightKg, "maxWeightKg", amount),
        unitKg: optional(d.unitKg, "unitKg", amount),
        minReps: optional(d.minReps, "minReps", count),
        maxReps: optional(d.maxReps, "maxReps", count),
        targetRir: optional(d.targetRir, "targetRir", amount),
        deloadUntil: optional(d.deloadUntil, "deloadUntil", day),
        deloadPercent: optional(d.deloadPercent, "deloadPercent", amount),
        note: label(d.note),
    }
}

const parseConstraints = (data: unknown): Constraint[] => list(data, "prescriptions").map((item) => parseConstraint(item))

/** An optional field without a value is left out. */
const filled = (body: object) => Object.fromEntries(Object.entries(body).filter(([, value]) => value !== null && value !== undefined))

const nothing = () => undefined

export function createWeightApi({ call }: Pick<PersonaSession, "call">) {
    return {
        // Member
        exercises: () => call("GET", "/api/exercises/catalog", parseCatalog),
        recommend: (ask: Ask) =>
            call("POST", WEIGHT_PATHS.recommend, (data) => parseAdvice(data, ask.exerciseId), { body: filled(ask) }),
        /** Sending it again for the same recommendation updates the one that is there. */
        sendFeedback: (feedback: Feedback) =>
            call("POST", WEIGHT_PATHS.feedback, (data) => parseRecorded(data, feedback), { body: filled(feedback) }),
        sharing: () => call("GET", WEIGHT_PATHS.sharing, (data) => parseSharing(data)),
        /** Without a trainer: a test member has only one, and the server chooses that one. */
        setSharing: (enabled: boolean) =>
            call("PUT", WEIGHT_PATHS.sharing, (data) => parseSharing(data, enabled), { body: { enabled } }),

        // Trainer
        links: () => call("GET", "/api/trainer/links", parseLinks),
        memberWeight: async (linkId: string): Promise<MemberWeight> => {
            const [feedback, constraints] = await Promise.all([
                call("GET", WEIGHT_PATHS.memberFeedback(linkId), parseFeedback),
                call("GET", WEIGHT_PATHS.constraints(linkId), parseConstraints),
            ])
            return { feedback, constraints }
        },
        setConstraint: (linkId: string, { exerciseId, ...limits }: Constraint) =>
            call("PUT", WEIGHT_PATHS.constraint(linkId, exerciseId), (data) => parseConstraint(data, exerciseId), {
                body: filled(limits),
            }),
        withdrawConstraint: (linkId: string, exerciseId: string) =>
            call("DELETE", WEIGHT_PATHS.constraint(linkId, exerciseId), nothing),
    }
}

export type WeightApi = ReturnType<typeof createWeightApi>
