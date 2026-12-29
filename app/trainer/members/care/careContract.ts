/**
 * GET /api/trainer/care/{linkId} and the guard that reads it. Only documented fields are copied. What the member did not
 * allow is dropped here even if a response carried it, so no component has to remember to check.
 */
import { ContractError, NEUTRAL_ALIAS } from "../../contract"

export const CARE_DAYS = [7, 28, 90] as const
export type CareDays = (typeof CARE_DAYS)[number]

const ATTENTION = ["LOW_PT", "PENDING_PT", "NO_SHARED_WORKOUT_7D"] as const
const SLOT_STATUS = ["CONFIRMED", "PENDING"] as const

export type Attention = (typeof ATTENTION)[number]

/** Korean wall clock: "YYYY-MM-DD" and "HH:mm". */
export interface CareSlot {
    date: string
    startTime: string
    endTime: string
    status: (typeof SLOT_STATUS)[number]
}

export interface CarePt {
    remaining: number | null
    completed: number | null
    nextConfirmed: CareSlot | null
    nextPending: CareSlot | null
    pendingCount: number
    today: CareSlot[]
}

export interface CareMember {
    linkId: string
    name: string
    /** An approval is active. False says nothing about whether the member keeps records. */
    sharing: boolean
    bodyAllowed: boolean
    targetsAllowed: boolean
    attention: Attention[]
    lastWorkoutDate: string | null
    lastDietDate: string | null
    workouts7d: number | null
    dietDays7d: number | null
    pt: CarePt
}

export interface CareSet {
    kg: number | null
    reps: number | null
    kind: string | null
}

export interface CareExercise {
    name: string
    unit: string | null
    sets: CareSet[]
    previousDate: string | null
    previousSets: CareSet[]
    /** The server confirmed that both lists count the same thing. Without it nothing may be subtracted. */
    comparable: boolean
}

export interface CareWorkout {
    date: string
    shareId: string
    durationMinutes: number | null
    exercises: CareExercise[]
}

export interface CareFood {
    shareId: string
    meal: string | null
    name: string
    kcal: number | null
    proteinG: number | null
}

/** Totals of what was shared on that day, not of what was eaten. */
export interface CareDietDay {
    date: string
    kcal: number | null
    proteinG: number | null
    items: CareFood[]
}

export interface CareBody {
    date: string
    weightKg: number | null
    bodyFatPct: number | null
    muscleKg: number | null
}

export interface CareTargets {
    kcal: number | null
    proteinG: number | null
}

/** Records are newest first, whatever order they came in. */
export interface Care {
    today: string
    days: CareDays
    member: CareMember
    workouts: CareWorkout[]
    dietDays: CareDietDay[]
    body: CareBody[]
    targets: CareTargets | null
}

type Fields = Record<string, unknown>

function record(value: unknown, field: string): Fields {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(field)
    return value as Fields
}

function list<T>(value: unknown, field: string, read: (item: Fields) => T): T[] {
    if (!Array.isArray(value)) throw new ContractError(field)
    return value.map((item) => read(record(item, `${field}[]`)))
}

const words = (value: unknown): string | null => (typeof value === "string" && value.trim()) || null

function id(value: unknown, field: string): string {
    const found = words(value)
    if (found === null) throw new ContractError(field)
    return found
}

function flag(value: unknown, field: string): boolean {
    if (typeof value !== "boolean") throw new ContractError(field)
    return value
}

/** Missing is null, never zero. Anything else that is no amount fails instead of passing for "unknown". */
function amount(value: unknown, field: string): number | null {
    if (value === null || value === undefined) return null
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new ContractError(field)
    return value
}

function count(value: unknown, field: string): number {
    const found = amount(value, field)
    if (found === null || !Number.isInteger(found)) throw new ContractError(field)
    return found
}

export const isDay = (value: unknown): value is string => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const ms = Date.parse(`${value}T00:00:00Z`)
    return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value
}

function day(value: unknown, field: string): string {
    if (!isDay(value)) throw new ContractError(field)
    return value
}

const optional = <T>(value: unknown, read: (value: unknown) => T): T | null => (value === null || value === undefined ? null : read(value))

function time(value: unknown, field: string): string {
    if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?$/.test(value)) throw new ContractError(field)
    return value.slice(0, 5)
}

function slot(value: unknown): CareSlot {
    const d = record(value, "slot")
    const status = SLOT_STATUS.find((known) => known === d.status)
    // A lesson of an unknown state must not pass for a confirmed one.
    if (!status) throw new ContractError("slot.status")
    return { date: day(d.date, "slot.date"), startTime: time(d.startTime, "startTime"), endTime: time(d.endTime, "endTime"), status }
}

function parsePt(value: unknown): CarePt {
    const d = record(value, "pt")
    return {
        remaining: amount(d.remaining, "remaining"),
        completed: amount(d.completed, "completed"),
        nextConfirmed: optional(d.nextConfirmed, slot),
        nextPending: optional(d.nextPending, slot),
        pendingCount: count(d.pendingCount, "pendingCount"),
        today: list(d.today, "today", slot).sort((a, b) => a.startTime.localeCompare(b.startTime)),
    }
}

function parseMember(value: unknown): CareMember {
    const d = record(value, "member")
    const sharing = flag(d.sharing, "sharing")
    const attention = Array.isArray(d.attention) ? d.attention : []
    return {
        linkId: id(d.linkId, "linkId"),
        name: words(d.name) ?? NEUTRAL_ALIAS,
        sharing,
        bodyAllowed: flag(d.bodyAllowed, "bodyAllowed"),
        targetsAllowed: flag(d.targetsAllowed, "targetsAllowed"),
        // A code this build does not know is not for people. The one about workouts needs permission to read them.
        attention: ATTENTION.filter((code) => attention.includes(code) && (sharing || code !== "NO_SHARED_WORKOUT_7D")),
        lastWorkoutDate: sharing ? optional(d.lastWorkoutDate, (v) => day(v, "lastWorkoutDate")) : null,
        lastDietDate: sharing ? optional(d.lastDietDate, (v) => day(v, "lastDietDate")) : null,
        workouts7d: sharing ? amount(d.workouts7d, "workouts7d") : null,
        dietDays7d: sharing ? amount(d.dietDays7d, "dietDays7d") : null,
        pt: parsePt(d.pt),
    }
}

const parseSets = (value: unknown, field: string): CareSet[] =>
    list(value, field, (d) => ({ kg: amount(d.kg, "kg"), reps: amount(d.reps, "reps"), kind: words(d.kind) }))

const parseWorkout = (d: Fields): CareWorkout => ({
    date: day(d.date, "workout.date"),
    shareId: id(d.shareId, "shareId"),
    durationMinutes: amount(d.durationMinutes, "durationMinutes"),
    exercises: list(d.exercises, "exercises", (e) => ({
        name: words(e.name) ?? "이름을 확인하지 못한 운동",
        unit: words(e.unit),
        sets: parseSets(e.sets, "sets"),
        previousDate: optional(e.previousDate, (v) => day(v, "previousDate")),
        previousSets: parseSets(e.previousSets, "previousSets"),
        comparable: e.comparison === "EXACT",
    })),
})

const parseDietDay = (d: Fields): CareDietDay => ({
    date: day(d.date, "diet.date"),
    kcal: amount(d.kcal, "kcal"),
    proteinG: amount(d.proteinG, "proteinG"),
    items: list(d.items, "items", (f) => ({
        shareId: id(f.shareId, "shareId"),
        meal: words(f.meal),
        name: words(f.name) ?? "이름을 확인하지 못한 음식",
        kcal: amount(f.kcal, "kcal"),
        proteinG: amount(f.proteinG, "proteinG"),
    })),
})

const parseBody = (d: Fields): CareBody => ({
    date: day(d.date, "body.date"),
    weightKg: amount(d.weightKg, "weightKg"),
    bodyFatPct: amount(d.bodyFatPct, "bodyFatPct"),
    muscleKg: amount(d.muscleKg, "muscleKg"),
})

const newestFirst = <T extends { date: string }>(rows: T[]): T[] => rows.sort((a, b) => b.date.localeCompare(a.date))

/** Fails when the answer is about another member or period than the one asked for. */
export function parseCare(data: unknown, linkId: string, days: CareDays): Care {
    const d = record(data, "care")
    const member = parseMember(d.member)
    if (member.linkId !== linkId) throw new ContractError("member.linkId")
    if (d.days !== days) throw new ContractError("days")
    const dietDays = newestFirst(list(d.dietDays, "dietDays", parseDietDay))
    // Two totals for one day cannot both be right.
    if (new Set(dietDays.map(({ date }) => date)).size !== dietDays.length) throw new ContractError("dietDays")
    return {
        today: day(d.today, "today"),
        days,
        member,
        workouts: member.sharing ? newestFirst(list(d.workouts, "workouts", parseWorkout)) : [],
        // A day without anything in it was not shared.
        dietDays: member.sharing ? dietDays.filter((it) => it.items.length > 0 || it.kcal !== null || it.proteinG !== null) : [],
        body: member.bodyAllowed ? newestFirst(list(d.body, "body", parseBody)) : [],
        targets: member.targetsAllowed
            ? optional(d.targets, (value) => {
                  const targets = record(value, "targets")
                  return { kcal: amount(targets.kcal, "targets.kcal"), proteinG: amount(targets.proteinG, "targets.proteinG") }
              })
            : null,
    }
}
