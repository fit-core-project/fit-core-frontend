export type GenerationStatus = "success" | "fallback" | "failed"
export type StatusReasonCode =
    | "none"
    | "llmTimeout"
    | "schemaError"
    | "networkError"
    | "emptyCandidate"
    | "ai_server_unavailable"
    | "ai_timeout"
    | "ai_connection_refused"
    | "ai_bad_response"
    | "ai_schema_mismatch"
    | "ai_remote_error"
    | "ai_disabled"
    | "unknown_ai_error"

export type WeightConfidence = "HIGH" | "MEDIUM" | "LOW"

/** What a kg number of the weight API counts: the load, the help of an assisted machine, or the load in one hand. */
export type LoadUnit = "KG" | "ASSIST_KG" | "PER_HAND_KG"

export interface WeightRecentSet {
    date: string
    weightKg: number | null
    reps: number
    rir: number | null
}

/** The server's load suggestion for one set, as read by utils/weightRecommendation. Never computed here. */
export interface WeightRecommendation {
    /** Null only without a `weightKg`: then there is nothing to report back. */
    recommendationId: string | null
    exerciseId: string
    /** Null: the server has no number to give. */
    weightKg: number | null
    /** Without one it is a plain load. `weightKg` is never converted. */
    unit?: LoadUnit
    confidence: WeightConfidence
    /** Sentences for the member, already translated from the server's codes. */
    reasons: string[]
    /** There is little or no history yet, so this set is meant to find the right load. */
    exploration: boolean
    recent: WeightRecentSet[]
    /** The server advises against a load now. Then no weight may be offered, whatever `weightKg` says. */
    blocked: boolean
    /** KST day it was received; it describes the member's state on that day only. */
    receivedOn: string
}

export interface SetPrescription {
    setIndex: number
    setType: string
    targetReps: number
    targetWeightKg: number | null
    targetRir: number
    targetRestSec: number
    /** Local only. It holds the member's history, so it is removed before a routine is saved on the server. */
    weightRecommendation?: WeightRecommendation
}

export interface SubstitutionCandidate {
    exerciseId: string
    exerciseName: string
    reason: string
}

export interface RoutineBlock {
    order: number
    // UI-only drag/sort identifier. Strip before sending public finalize payloads.
    clientBlockId?: string
    exerciseId: string
    exerciseName: string
    movementPattern?: string
    primaryMuscles?: string[]
    equipmentType?: string
    defaultRestSec?: number
    exerciseRationale: string
    prescription: SetPrescription[]
    substitutionCandidates?: SubstitutionCandidate[]
}

export interface FinalRoutinePayload {
    fallback: boolean
    generationStatus: GenerationStatus
    statusReasonCode: StatusReasonCode
    rationaleSummary: string[]
    routineBlocks: RoutineBlock[]
    summaryTitle: string
    totalEstimatedTime: number
    warnings: string[]
}

export interface RoutineFinalResponse {
    routineFinalId: string
    routineDraftId: string
    userId: string
    targetWorkoutDate: string
    targetSplitLabel: string
    finalRoutinePayload: FinalRoutinePayload
    acceptedWithoutEdits: boolean
    userEditSummary: string[]
    savedAt: string
}

export interface RoutineDraft {
    routineDraftId: string

    generationStatus: GenerationStatus
    statusReasonCode: StatusReasonCode
    isFallback: boolean

    totalEstimatedTime: number
    summaryTitle: string
    rationaleSummary: string[]
    warnings: string[]
    routineBlocks: RoutineBlock[]
}
