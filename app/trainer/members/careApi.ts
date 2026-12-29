/**
 * GET /api/trainer/care: every connected member in one answer, with only what that member lets the trainer see now.
 * The guards copy only what the list shows, so anything else in the answer never reaches a component. Nothing here logs,
 * caches or writes to storage. Error messages name the field, never the value.
 */
import { isPtCalendarEnabled } from "@/app/pt-calendar/flag"
import AxiosController from "@/lib/axios/AxiosController"
import { ContractError, NEUTRAL_ALIAS } from "../contract"
import { runForAccount } from "../session"

/** Most urgent first: this is also the order of the list. */
export const ATTENTION = ["LOW_PT", "PENDING_PT", "NO_SHARED_WORKOUT_7D"] as const
export type Attention = (typeof ATTENTION)[number]
type SlotStatus = "CONFIRMED" | "PENDING"

/** One lesson in Korea: `date` is YYYY-MM-DD, times are HH:mm. */
export interface CareSlot {
    date: string
    startTime: string
    endTime: string
    status: SlotStatus
}

export interface CarePt {
    /** null: the server does not know. That is not the same as none left. */
    remaining: number | null
    nextConfirmed: CareSlot | null
    nextPending: CareSlot | null
    pendingCount: number
    today: CareSlot[]
}

export interface CareMember {
    linkId: string
    name: string
    /** False says only that nothing is approved now, not whether there would be anything to see. */
    sharing: boolean
    attention: Attention[]
    lastWorkoutDate: string | null
    lastDietDate: string | null
    workouts7d: number | null
    dietDays7d: number | null
    /** null while PT is off in this build. */
    pt: CarePt | null
}

export interface CareRoster {
    /** The server's day in Korea. */
    today: string
    members: CareMember[]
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

function count(value: unknown, field: string): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new ContractError(field)
    return value
}

/** Also rejects days that do not exist: 2027-02-30 either fails to parse or comes back as another day. */
function day(value: unknown, field: string): string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ContractError(field)
    const ms = Date.parse(`${value}T00:00:00Z`)
    if (Number.isNaN(ms) || !new Date(ms).toISOString().startsWith(value)) throw new ContractError(field)
    return value
}

function time(value: unknown, field: string): string {
    if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)) throw new ContractError(field)
    return value.slice(0, 5)
}

const orNull = <T>(value: unknown, field: string, read: (value: unknown, field: string) => T): T | null =>
    value === null || value === undefined ? null : read(value, field)

/** `allowed`: a lesson that still waits for an answer must never be shown as a confirmed one. */
function slot(value: unknown, field: string, allowed: readonly SlotStatus[]): CareSlot {
    const d = record(value, field)
    const status = allowed.find((item) => item === d.status)
    if (!status) throw new ContractError(`${field}.status`)
    return { date: day(d.date, `${field}.date`), startTime: time(d.startTime, `${field}.startTime`), endTime: time(d.endTime, `${field}.endTime`), status }
}

const UNKNOWN_PT: CarePt = { remaining: null, nextConfirmed: null, nextPending: null, pendingCount: 0, today: [] }

/** One member without PT data must not take the list of all the others away. */
function parsePt(value: unknown): CarePt {
    if (value === null || value === undefined) return UNKNOWN_PT
    const d = record(value, "pt")
    return {
        remaining: orNull(d.remaining, "remaining", count),
        nextConfirmed: orNull(d.nextConfirmed, "nextConfirmed", (item, field) => slot(item, field, ["CONFIRMED"])),
        nextPending: orNull(d.nextPending, "nextPending", (item, field) => slot(item, field, ["PENDING"])),
        pendingCount: count(d.pendingCount, "pendingCount"),
        today: list(d.today, "pt.today").map((item) => slot(item, "pt.today", ["CONFIRMED", "PENDING"])),
    }
}

function parseMember(value: unknown, withPt: boolean): CareMember {
    const d = record(value, "members[]")
    if (typeof d.linkId !== "string" || d.linkId.trim() === "") throw new ContractError("linkId")
    const sharing = d.sharing === true
    const codes = list(d.attention, "attention")
    /** Without an approval no figure is kept, whatever the answer holds. */
    const shared = <T>(field: string, read: (value: unknown, field: string) => T): T | null => (sharing ? orNull(d[field], field, read) : null)
    return {
        linkId: d.linkId,
        name: (typeof d.name === "string" && d.name.trim()) || NEUTRAL_ALIAS,
        sharing,
        attention: ATTENTION.filter((code) => codes.includes(code) && (code === "NO_SHARED_WORKOUT_7D" ? sharing : withPt)),
        lastWorkoutDate: shared("lastWorkoutDate", day),
        lastDietDate: shared("lastDietDate", day),
        workouts7d: shared("workouts7d", count),
        dietDays7d: shared("dietDays7d", count),
        pt: withPt ? parsePt(d.pt) : null,
    }
}

export function parseCareRoster(data: unknown, withPt: boolean): CareRoster {
    const d = record(data, "care")
    const members = list(d.members, "members").map((item) => parseMember(item, withPt))
    // One link is one member. Two rows for it would show one person's figures under two names.
    if (new Set(members.map(({ linkId }) => linkId)).size !== members.length) throw new ContractError("linkId")
    return { today: day(d.today, "today"), members }
}

const careApi = {
    getRoster: (accountId: string): Promise<CareRoster> =>
        runForAccount(accountId, async () => parseCareRoster(await AxiosController.get<unknown>("/api/trainer/care"), isPtCalendarEnabled())),
}

export default careApi
