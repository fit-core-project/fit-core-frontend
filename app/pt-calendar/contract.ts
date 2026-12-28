/**
 * DTOs of /api/trainer/pt (COACH-API.md) and the guards that read them. Only the contract fields are copied, so an
 * extra field in a response never reaches a component. Error messages name the field, never the value.
 */
import { ContractError } from "@/app/trainer/contract"

const STATUSES = ["PENDING", "CONFIRMED", "DECLINED", "CANCELLED"] as const

export type AppointmentStatus = (typeof STATUSES)[number]
export type PtRole = "TRAINER" | "MEMBER"
/** The actions whose request is only `{version}`. */
export type Decision = "accept" | "decline" | "cancel"

/** One day in Korea: `date` is YYYY-MM-DD, times are HH:mm. */
export interface Slot {
    date: string
    startTime: string
    endTime: string
}

export interface Appointment extends Slot {
    id: string
    linkId: string
    status: AppointmentStatus
    version: number
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

/** Rejects days that do not exist: 2027-02-30 either fails to parse or comes back as another day. */
function isDate(value: string): boolean {
    if (!DATE.test(value)) return false
    const ms = Date.parse(`${value}T00:00:00Z`)
    return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(value)
}

export const isTime = (value: string): boolean => TIME.test(value)

function text(value: unknown, field: string, valid: (text: string) => boolean = (text) => text.trim() !== ""): string {
    if (typeof value !== "string" || !valid(value)) throw new ContractError(field)
    return value
}

/** `linkId` and `id` are what was asked for. An answer about anything else must not be shown. */
export function parseAppointment(data: unknown, linkId: string, id?: string): Appointment {
    if (typeof data !== "object" || data === null) throw new ContractError("appointment")
    const d = data as Record<string, unknown>
    const status = STATUSES.find((item) => item === d.status)
    if (status === undefined) throw new ContractError("status")
    if (typeof d.version !== "number" || !Number.isSafeInteger(d.version) || d.version < 0) throw new ContractError("version")
    const appointment: Appointment = {
        id: text(d.id, "id"),
        linkId: text(d.linkId, "linkId", (value) => value === linkId),
        date: text(d.date, "date", isDate),
        startTime: text(d.startTime, "startTime", isTime),
        endTime: text(d.endTime, "endTime", isTime),
        status,
        version: d.version,
    }
    if (id !== undefined && appointment.id !== id) throw new ContractError("id")
    if (appointment.startTime >= appointment.endTime) throw new ContractError("endTime")
    return appointment
}

export function parseAppointments(data: unknown, linkId: string, from: string, to: string): Appointment[] {
    if (!Array.isArray(data)) throw new ContractError("appointments")
    const appointments = data.map((item) => parseAppointment(item, linkId))
    if (appointments.some(({ date }) => date < from || date > to)) throw new ContractError("date")
    if (new Set(appointments.map(({ id }) => id)).size !== appointments.length) throw new ContractError("id")
    return appointments
}
