/**
 * DTOs of /api/trainer/** (core.md, fixed contract) and the runtime guards that read them.
 * Guards copy only the fields the screen may show, so an extra field in a response (weights, notes, ids)
 * never reaches a component. Error messages name the field, never the value: a value can be an invite code.
 */
import type { GenerationStatus, RoutineBlock, RoutineFinalResponse, SetPrescription, StatusReasonCode } from "@/types/routine"

const ROLES = ["ADMIN", "TRAINER", "MEMBER"] as const
const APPLICATION_STATUSES = ["NONE", "PENDING", "APPROVED", "REJECTED", "REVOKED"] as const
const INVITE_STATUSES = ["ACTIVE", "USED", "EXPIRED", "REVOKED"] as const

export type TrainerRole = (typeof ROLES)[number]
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number]
export type InviteStatus = (typeof INVITE_STATUSES)[number]

export interface TrainerMe {
    owner?: boolean
    role: TrainerRole
    applicationStatus: ApplicationStatus
}

/** The only response that carries the raw code. Keep it in component state only. */
export interface CreatedInvite {
    inviteId: string
    code: string
    expiresAt: string
}

export interface InviteSummary {
    inviteId: string
    routineFinalId: string
    expiresAt: string
    status: InviteStatus
}

export interface PreviewSet {
    setType: string
    targetReps: number
    targetRestSec: number
}

export interface PreviewBlock {
    exerciseName: string
    primaryMuscles: string[]
    sets: PreviewSet[]
}

export interface InvitePreview {
    inviteId: string
    trainerAlias: string
    expiresAt: string
    blocks: PreviewBlock[]
    totalEstimatedTime: number
}

export interface AcceptedInvite {
    linkId: string
    routine: RoutineFinalResponse
}

export interface TrainerLink {
    linkId: string
    partnerAlias: string
    createdAt: string
}

export const NEUTRAL_ALIAS = "이름 없는 사용자"
export const RECEIVED_ROUTINE_TITLE = "받은 루틴"

export class ContractError extends Error {
    constructor(field: string) {
        super(`[Trainer Contract] ${field}`)
        this.name = "ContractError"
    }
}

type Fields = Record<string, unknown>

function record(value: unknown, field: string): Fields {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(field)
    return value as Fields
}

function list(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw new ContractError(field)
    return value
}

function text(value: unknown, field: string): string {
    if (typeof value !== "string" || value.trim() === "") throw new ContractError(field)
    return value
}

function integer(value: unknown, min: number, field: string): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min) throw new ContractError(field)
    return value
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
    const match = allowed.find((item) => item === value)
    if (match === undefined) throw new ContractError(field)
    return match
}

const finiteOr = <T>(value: unknown, fallback: T): number | T => (typeof value === "number" && Number.isFinite(value) ? value : fallback)

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [])

function alias(value: unknown): string {
    return (typeof value === "string" && value.trim()) || NEUTRAL_ALIAS
}

/**
 * Normalizes a server instant to `...Z`. The contract is UTC, so a value without a zone is read as UTC:
 * `new Date("2026-12-28T14:00:00")` would read it as local time and show a KST user an expiry 9 hours early.
 */
export function utcInstant(value: unknown, field: string): string {
    const raw = text(value, field).trim()
    const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? raw : `${raw}Z`
    const ms = Date.parse(zoned.replace(/(\.\d{3})\d+/, "$1"))
    if (Number.isNaN(ms)) throw new ContractError(field)
    return new Date(ms).toISOString()
}

export function parseMe(data: unknown): TrainerMe {
    const d = record(data, "me")
    return {
        role: oneOf(d.role, ROLES, "role"),
        ...(d.owner === true ? { owner: true } : {}),
        applicationStatus: oneOf(d.applicationStatus, APPLICATION_STATUSES, "applicationStatus"),
    }
}

export function parseCreatedInvite(data: unknown): CreatedInvite {
    const d = record(data, "invite")
    return { inviteId: text(d.inviteId, "inviteId"), code: text(d.code, "code"), expiresAt: utcInstant(d.expiresAt, "expiresAt") }
}

export function parseInvites(data: unknown): InviteSummary[] {
    return list(data, "invites").map((item) => {
        const d = record(item, "invites[]")
        return {
            inviteId: text(d.inviteId, "inviteId"),
            routineFinalId: text(d.routineFinalId, "routineFinalId"),
            expiresAt: utcInstant(d.expiresAt, "expiresAt"),
            status: oneOf(d.status, INVITE_STATUSES, "status"),
        }
    })
}

export function parseLinks(data: unknown): TrainerLink[] {
    return list(data, "links").map((item) => {
        const d = record(item, "links[]")
        return {
            linkId: text(d.linkId, "linkId"),
            partnerAlias: alias(d.partnerAlias),
            createdAt: utcInstant(d.createdAt, "createdAt"),
        }
    })
}

/** Blocks and sets of a routine that must be playable: at least one of each, setIndex 1-based. */
function parseBlocks(value: unknown): { block: Fields; sets: Fields[] }[] {
    const blocks = list(value, "routineBlocks")
    if (blocks.length === 0) throw new ContractError("routineBlocks")
    return blocks.map((item) => {
        const block = record(item, "routineBlocks[]")
        const sets = list(block.prescription, "prescription").map((set) => record(set, "prescription[]"))
        if (sets.length === 0) throw new ContractError("prescription")
        sets.forEach((set) => integer(set.setIndex, 1, "setIndex"))
        return { block, sets }
    })
}

const setType = (set: Fields): string => (typeof set.setType === "string" && set.setType.trim()) || "working"

export function parsePreview(data: unknown): InvitePreview {
    const d = record(data, "preview")
    return {
        inviteId: text(d.inviteId, "inviteId"),
        trainerAlias: alias(d.trainerAlias),
        expiresAt: utcInstant(d.expiresAt, "expiresAt"),
        blocks: parseBlocks(d.routineBlocks).map(({ block, sets }) => ({
            exerciseName: text(block.exerciseName, "exerciseName"),
            primaryMuscles: strings(block.primaryMuscles),
            sets: sets.map((set) => ({
                setType: setType(set),
                targetReps: integer(set.targetReps, 1, "targetReps"),
                targetRestSec: integer(set.targetRestSec, 0, "targetRestSec"),
            })),
        })),
        totalEstimatedTime: Math.max(0, finiteOr(d.totalEstimatedTime, 0)),
    }
}

/**
 * The member's own copy, completed so the player and the draft editor accept it. The contract leaves weights
 * out, and the editor rejects a set whose `targetWeightKg` is undefined (null means bodyweight / not set).
 */
export function parseAccepted(data: unknown): AcceptedInvite {
    const d = record(data, "accepted")
    const routine = record(d.routine, "routine")
    const payload = record(routine.finalRoutinePayload, "finalRoutinePayload")
    return {
        linkId: text(d.linkId, "linkId"),
        routine: {
            ...(routine as unknown as RoutineFinalResponse),
            routineFinalId: text(routine.routineFinalId, "routineFinalId"),
            routineDraftId: text(routine.routineDraftId, "routineDraftId"),
            finalRoutinePayload: {
                fallback: payload.fallback === true,
                generationStatus: (typeof payload.generationStatus === "string" ? payload.generationStatus : "success") as GenerationStatus,
                statusReasonCode: (typeof payload.statusReasonCode === "string" ? payload.statusReasonCode : "none") as StatusReasonCode,
                rationaleSummary: strings(payload.rationaleSummary),
                warnings: strings(payload.warnings),
                summaryTitle: (typeof payload.summaryTitle === "string" && payload.summaryTitle.trim()) || RECEIVED_ROUTINE_TITLE,
                totalEstimatedTime: Math.max(0, finiteOr(payload.totalEstimatedTime, 0)),
                routineBlocks: parseBlocks(payload.routineBlocks).map(({ block, sets }, index): RoutineBlock => ({
                    ...(block as unknown as RoutineBlock),
                    order: finiteOr(block.order, index + 1),
                    exerciseId: text(block.exerciseId, "exerciseId"),
                    exerciseName: text(block.exerciseName, "exerciseName"),
                    exerciseRationale: typeof block.exerciseRationale === "string" ? block.exerciseRationale : "",
                    prescription: sets.map((set): SetPrescription => ({
                        setIndex: integer(set.setIndex, 1, "setIndex"),
                        setType: setType(set),
                        targetReps: integer(set.targetReps, 1, "targetReps"),
                        targetWeightKg: finiteOr(set.targetWeightKg, null),
                        targetRir: finiteOr(set.targetRir, 2),
                        targetRestSec: integer(set.targetRestSec, 0, "targetRestSec"),
                    })),
                })),
            },
        },
    }
}

/** What a member will see of the trainer's own routine. Tolerant: older saved routines may miss fields. */
export function toPreviewBlocks(routine: RoutineFinalResponse): PreviewBlock[] {
    return (routine.finalRoutinePayload?.routineBlocks ?? []).map((block) => ({
        exerciseName: block.exerciseName?.trim() || "운동",
        primaryMuscles: block.primaryMuscles ?? [],
        sets: (block.prescription ?? []).map((set) => ({
            setType: set.setType,
            targetReps: set.targetReps,
            targetRestSec: set.targetRestSec,
        })),
    }))
}

/** A routine without exercises, or with an exercise without sets, cannot be played by the member. */
export function isShareable(routine: RoutineFinalResponse): boolean {
    const blocks = toPreviewBlocks(routine)
    return blocks.length > 0 && blocks.every((block) => block.sets.length > 0)
}
