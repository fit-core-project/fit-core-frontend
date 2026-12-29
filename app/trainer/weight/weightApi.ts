/**
 * /api/weight/** for the trainer and the sharing side (WEIGHT-api.md, v1). The guards copy only the documented fields,
 * and every call runs for one account. Nothing here logs, caches, stores or sends a request twice.
 *
 * The other person is always named by the link id: in the path as `memberId`, in the sharing body as `trainerId`
 * (WEIGHT-links.md). It ends with its connection, so a request can never reach whoever came next.
 *
 * `/prescriptions` and `/analytics` without a member are always the caller's own. A trainer must never use them for a
 * member.
 */
import type { LoadUnit } from "@/types/routine"
import { isLoadUnit } from "@/utils/loadUnit"
import AxiosController from "@/lib/axios/AxiosController"
import { getExerciseCatalog } from "@/services/exerciseService"
import { ContractError, parseLinks, type TrainerLink, utcInstant } from "../contract"
import { runForAccount } from "../session"

const BASE = "/api/weight"
const DECISIONS = ["ACCEPTED", "MODIFIED", "REJECTED"] as const
const SET_TYPES = ["WORKING", "WARMUP", "DROP", "ASSISTED", "FORCED"] as const

export type Decision = (typeof DECISIONS)[number]
export type FeedbackSetType = (typeof SET_TYPES)[number]

export interface Sharing {
    enabled: boolean
    /** Whom it is on for. Null when off, or when the server did not say. */
    linkId: string | null
}

/** What a trainer sets for one exercise. Null means "not set", never zero. */
export interface PrescriptionBody {
    weightKg: number | null
    /** Exactly `weightKg`. Without it `weightKg` is a target. */
    fixed: boolean
    maxWeightKg: number | null
    /** The step between two weights. */
    unitKg: number | null
    minReps: number | null
    maxReps: number | null
    targetRir: number | null
    deloadUntil: string | null
    deloadPercent: number | null
    note: string | null
}

export interface Prescription extends PrescriptionBody {
    exerciseId: string
}

/** One result the member recorded for one recommendation. `recommendedWeightKg` is the app's, not the trainer's. */
export interface Feedback {
    recommendationId: string
    exerciseId: string | null
    decision: Decision
    recommendedWeightKg: number | null
    actualWeightKg: number | null
    actualReps: number | null
    actualRir: number | null
    failed: boolean
    formIssue: boolean
    pain: boolean
    reason: string | null
    setType: FeedbackSetType | null
    restSeconds: number | null
    stopReason: string | null
    recordedAt: string | null
}

export interface SharedEquipment {
    id: string
    gymName: string | null
    alias: string | null
    exerciseId: string | null
    unitKg: number | null
    unit?: LoadUnit
    weightsKg: number[]
}

/** Totals of the member's own results. Only the member can read them. */
export interface Analytics {
    count: number
    adopted: number
    modified: number
    rejected: number
    targetMet: number
    tooLight: number
    tooHeavy: number
    failures: number
    meanAbsoluteErrorKg: number | null
    byEquipment: EquipmentError[]
}

export interface EquipmentError {
    equipmentId: string | null
    count: number
    meanAbsoluteErrorKg: number | null
}

export interface Exercise {
    id: string
    name: string
    nameEn: string | null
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

const words = (value: unknown): string | null => (typeof value === "string" && value.trim()) || null

/** The catalog may number its exercises, and the weight API names the same ones by text. */
const idOf = (value: unknown): string | null => (typeof value === "number" && Number.isInteger(value) ? String(value) : words(value))

function id(value: unknown, field: string): string {
    const found = idOf(value)
    if (found === null) throw new ContractError(field)
    return found
}

/** Missing is null. Anything that is there but is no amount fails: read as "not set", a limit would silently go away. */
function amount(value: unknown, field: string): number | null {
    if (value === null || value === undefined) return null
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new ContractError(field)
    return value
}

function flag(value: unknown, field: string): boolean {
    if (value === null || value === undefined) return false
    if (typeof value !== "boolean") throw new ContractError(field)
    return value
}

function day(value: unknown, field: string): string | null {
    if (value === null || value === undefined) return null
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ContractError(field)
    return value
}

/** The answer's `trainerId` is an account id that no list contains, so it is not read: it must not pass for a link id. */
export function parseSharing(data: unknown): Sharing {
    const d = record(data, "sharing")
    if (typeof d.enabled !== "boolean") throw new ContractError("enabled")
    return { enabled: d.enabled, linkId: d.enabled ? idOf(d.linkId) : null }
}

export function parseConsent(data: unknown): boolean {
    const { enabled } = record(data, "consent")
    if (typeof enabled !== "boolean") throw new ContractError("enabled")
    return enabled
}

export function parsePrescription(data: unknown): Prescription {
    const d = record(data, "prescription")
    return {
        exerciseId: id(d.exerciseId, "exerciseId"),
        weightKg: amount(d.weightKg, "weightKg"),
        fixed: flag(d.fixed, "fixed"),
        maxWeightKg: amount(d.maxWeightKg, "maxWeightKg"),
        unitKg: amount(d.unitKg, "unitKg"),
        minReps: amount(d.minReps, "minReps"),
        maxReps: amount(d.maxReps, "maxReps"),
        targetRir: amount(d.targetRir, "targetRir"),
        deloadUntil: day(d.deloadUntil, "deloadUntil"),
        deloadPercent: amount(d.deloadPercent, "deloadPercent"),
        note: words(d.note),
    }
}

export const parsePrescriptions = (data: unknown): Prescription[] => list(data, "prescriptions").map(parsePrescription)

function instant(value: unknown): string | null {
    if (value === null || value === undefined) return null
    // A calendar date has no time to convert. Noon in Korea keeps it on the same day.
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return utcInstant(`${value}T12:00:00+09:00`, "recordedAt")
    return utcInstant(value, "recordedAt")
}

export function parseFeedback(data: unknown): Feedback[] {
    return list(data, "feedback").map((item) => {
        const d = record(item, "feedback[]")
        const decision = DECISIONS.find((known) => known === d.decision)
        if (!decision) throw new ContractError("decision")
        const setType = words(d.setType)
        const known = SET_TYPES.find((type) => type === setType)
        // Read as an ordinary set, an unknown type would count into the progress.
        if (setType !== null && !known) throw new ContractError("setType")
        return {
            recommendationId: id(d.recommendationId, "recommendationId"),
            exerciseId: idOf(d.exerciseId),
            decision,
            recommendedWeightKg: amount(d.recommendedWeightKg, "recommendedWeightKg"),
            actualWeightKg: amount(d.actualWeightKg, "actualWeightKg"),
            actualReps: amount(d.actualReps, "actualReps"),
            actualRir: amount(d.actualRir, "actualRir"),
            failed: flag(d.failed, "failed"),
            formIssue: flag(d.formIssue, "formIssue"),
            pain: flag(d.pain, "pain"),
            reason: words(d.reason),
            setType: known ?? null,
            restSeconds: amount(d.restSeconds, "restSeconds"),
            stopReason: words(d.stopReason),
            recordedAt: instant(d.recordedAt),
        }
    })
}

const missing = (value: unknown): boolean => value === null || value === undefined

function parseEquipment(data: unknown): SharedEquipment[] {
    return list(data, "equipment").map((item) => {
        const d = record(item, "equipment[]")
        const unit = d.unit ?? undefined
        if (unit !== undefined && !isLoadUnit(unit)) throw new ContractError("unit")
        const weights = missing(d.weightsKg) ? [] : list(d.weightsKg, "weightsKg")
        return {
            id: id(d.id, "id"),
            gymName: words(d.gymName),
            alias: words(d.alias),
            exerciseId: idOf(d.exerciseId),
            unitKg: amount(d.unitKg, "unitKg"),
            ...(unit ? { unit } : {}),
            weightsKg: weights.flatMap((weight) => amount(weight, "weightsKg[]") ?? []).sort((a, b) => a - b),
        }
    })
}

/** Only what the member marked as shared, also if the server should send more. */
export const parseSharedEquipment = (data: unknown): SharedEquipment[] =>
    parseEquipment(list(data, "equipment").filter((item) => record(item, "equipment[]").sharedWithTrainer === true))

export function parseAnalytics(data: unknown): Analytics {
    const d = record(data, "analytics")
    const count = (field: string) => amount(d[field], field) ?? 0
    return {
        count: count("count"),
        adopted: count("adopted"),
        modified: count("modified"),
        rejected: count("rejected"),
        targetMet: count("targetMet"),
        tooLight: count("tooLight"),
        tooHeavy: count("tooHeavy"),
        failures: count("failures"),
        meanAbsoluteErrorKg: amount(d.meanAbsoluteErrorKg, "meanAbsoluteErrorKg"),
        byEquipment: (missing(d.byEquipment) ? [] : list(d.byEquipment, "byEquipment")).map((item) => {
            const row = record(item, "byEquipment[]")
            return {
                equipmentId: idOf(row.equipmentId),
                count: amount(row.count, "count") ?? 0,
                meanAbsoluteErrorKg: amount(row.meanAbsoluteErrorKg, "meanAbsoluteErrorKg"),
            }
        }),
    }
}

export function parseExercises(data: unknown): Exercise[] {
    return list(data, "catalog").flatMap((item) => {
        const d = record(item, "catalog[]")
        const exerciseId = idOf(d.id)
        const nameEn = words(d.nameEn)
        const name = words(d.nameKr) ?? nameEn
        return exerciseId === null || name === null ? [] : [{ id: exerciseId, name, nameEn: nameEn === name ? null : nameEn }]
    })
}

const memberPath = (linkId: string, rest: string) => `${BASE}/members/${encodeURIComponent(linkId)}/${rest}`
const prescriptionPath = (linkId: string, exerciseId: string) => memberPath(linkId, `prescriptions/${encodeURIComponent(exerciseId)}`)

const read = <T>(accountId: string, path: string, parse: (data: unknown) => T): Promise<T> =>
    runForAccount(accountId, async () => parse(await AxiosController.get<unknown>(path)))

const weightApi = {
    exercises: (accountId: string): Promise<Exercise[]> => runForAccount(accountId, async () => parseExercises(await getExerciseCatalog())),

    /** The connections: members for a trainer, trainers for a member. */
    links: (accountId: string): Promise<TrainerLink[]> => read(accountId, "/api/trainer/links", parseLinks),

    // Member: own consents, and what the trainer set
    sharing: (accountId: string): Promise<Sharing> => read(accountId, `${BASE}/sharing`, parseSharing),

    /** Always names the trainer, so the server never has to choose one. Call only after the member's explicit yes. */
    startSharing: (accountId: string, linkId: string): Promise<Sharing> =>
        runForAccount(accountId, async () => {
            const answer = parseSharing(await AxiosController.put<unknown>(`${BASE}/sharing`, { enabled: true, trainerId: linkId }))
            // Sharing with anyone but the one agreed to must never be shown as done.
            if (answer.linkId !== null && answer.linkId !== linkId) throw new ContractError("linkId")
            return answer
        }),

    /** Needs nothing but the wish to stop, so it also works when the state or the trainer is unknown. */
    stopSharing: (accountId: string): Promise<Sharing> =>
        runForAccount(accountId, async () => parseSharing(await AxiosController.put<unknown>(`${BASE}/sharing`, { enabled: false }))),

    myPrescriptions: (accountId: string): Promise<Prescription[]> => read(accountId, `${BASE}/prescriptions`, parsePrescriptions),

    analyticsConsent: (accountId: string): Promise<boolean> => read(accountId, `${BASE}/analytics-consent`, parseConsent),

    setAnalyticsConsent: (accountId: string, enabled: boolean): Promise<boolean> =>
        runForAccount(accountId, async () => parseConsent(await AxiosController.put<unknown>(`${BASE}/analytics-consent`, { enabled }))),

    myAnalytics: (accountId: string): Promise<Analytics> => read(accountId, `${BASE}/analytics`, parseAnalytics),

    /** The member's own machines. Read here only for their names. */
    myEquipment: (accountId: string): Promise<SharedEquipment[]> => read(accountId, `${BASE}/equipment`, parseEquipment),

    // Trainer: one member who shares
    memberPrescriptions: (accountId: string, linkId: string): Promise<Prescription[]> =>
        read(accountId, memberPath(linkId, "prescriptions"), parsePrescriptions),

    memberFeedback: (accountId: string, linkId: string): Promise<Feedback[]> => read(accountId, memberPath(linkId, "feedback"), parseFeedback),

    memberEquipment: (accountId: string, linkId: string): Promise<SharedEquipment[]> =>
        read(accountId, memberPath(linkId, "equipment"), parseSharedEquipment),

    /** Replaces the whole prescription, so `body` has every field. */
    savePrescription: (accountId: string, linkId: string, exerciseId: string, body: PrescriptionBody): Promise<Prescription> =>
        runForAccount(accountId, async () => {
            const saved = parsePrescription(await AxiosController.put<unknown>(prescriptionPath(linkId, exerciseId), body))
            // An answer about another exercise must never be shown as this one's.
            if (saved.exerciseId !== exerciseId) throw new ContractError("exerciseId")
            return saved
        }),

    deletePrescription: (accountId: string, linkId: string, exerciseId: string): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.delete(prescriptionPath(linkId, exerciseId))
        }),
}

export default weightApi
