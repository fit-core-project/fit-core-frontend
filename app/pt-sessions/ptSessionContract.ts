/**
 * DTOs of /api/trainer/pt/links/{linkId}/sessions (V25) and the guards that read them. A guard copies only the
 * agreed fields and throws on anything it cannot trust, so the screen shows an error and never a guessed number.
 */
import { ContractError, utcInstant } from "@/app/trainer/contract"

const APPOINTMENT_STATUSES = ["PENDING", "CONFIRMED", "DECLINED", "CANCELLED"] as const
const EVENT_KINDS = ["GRANT", "COMPLETED", "NO_SHOW", "REVERSAL"] as const

export interface Appointment {
    id: string
    linkId: string
    date: string
    startTime: string
    endTime: string
    status: (typeof APPOINTMENT_STATUSES)[number]
    version: number
}

export interface Summary {
    version: number
    /** Null, together with `remaining`, until lessons are registered. That is not zero. */
    registered: number | null
    completed: number
    deducted: number
    remaining: number | null
    futureConfirmed: number
    weekConfirmed: number
    weekPending: number
    nextAppointment: Appointment | null
    /** Ended, confirmed and unsettled. The latest 20; `unprocessedCount` is the full number. */
    unprocessed: Appointment[]
    unprocessedCount: number
}

export interface SessionEvent {
    id: string
    kind: (typeof EVENT_KINDS)[number]
    appointmentId: string | null
    reversesId: string | null
    quantity: number
    deducted: number
    reason: string | null
    createdAt: string
}

export interface HistoryPage {
    items: SessionEvent[]
    hasNext: boolean
}

export type LessonOutcome = "COMPLETED" | "NO_SHOW"
export type ReversalReason = "ENTRY_ERROR" | "WRONG_OUTCOME" | "DUPLICATE"

/** One write, complete. Sending the same object again is a replay, which the server never applies twice. */
export type SessionWrite =
    | { kind: "GRANT"; body: { version: number; requestId: string; quantity: number } }
    | {
          kind: "OUTCOME"
          appointmentId: string
          body: { version: number; requestId: string; appointmentVersion: number; outcome: LessonOutcome }
      }
    | { kind: "REVERSAL"; body: { version: number; requestId: string; eventId: string; reason: ReversalReason } }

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
    if (typeof value !== "string" || value === "") throw new ContractError(field)
    return value
}

const nullable = <T>(value: unknown, read: (value: unknown) => T): T | null => (value === null ? null : read(value))

function count(value: unknown, field: string, min = 0): number {
    if (!Number.isSafeInteger(value) || (value as number) < min) throw new ContractError(field)
    return value as number
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
    const match = allowed.find((item) => item === value)
    if (match === undefined) throw new ContractError(field)
    return match
}

function matching(value: unknown, pattern: RegExp, field: string): string {
    const raw = text(value, field)
    if (!pattern.test(raw)) throw new ContractError(field)
    return raw
}

function localDate(value: unknown): string {
    const raw = matching(value, /^\d{4}-\d{2}-\d{2}$/, "date")
    const parsed = new Date(`${raw}T00:00:00Z`)
    // "2026-02-30" would roll over to March.
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) throw new ContractError("date")
    return raw
}

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

function parseAppointment(value: unknown, linkId: string, statuses: readonly Appointment["status"][]): Appointment {
    const d = record(value, "appointment")
    if (d.linkId !== linkId) throw new ContractError("linkId")
    const startTime = matching(d.startTime, TIME, "startTime")
    const endTime = matching(d.endTime, TIME, "endTime")
    if (startTime >= endTime) throw new ContractError("endTime")
    return {
        id: text(d.id, "id"),
        linkId,
        date: localDate(d.date),
        startTime,
        endTime,
        status: oneOf(d.status, statuses, "status"),
        version: count(d.version, "appointmentVersion"),
    }
}

export function parseSummary(data: unknown, linkId: string): Summary {
    const d = record(data, "summary")
    const registered = nullable(d.registered, (value) => count(value, "registered"))
    const remaining = nullable(d.remaining, (value) => count(value, "remaining"))
    if ((registered === null) !== (remaining === null)) throw new ContractError("remaining")
    const unprocessed = list(d.unprocessed, "unprocessed").map((item) => parseAppointment(item, linkId, ["CONFIRMED"]))
    return {
        version: count(d.version, "version"),
        registered,
        completed: count(d.completed, "completed"),
        deducted: count(d.deducted, "deducted"),
        remaining,
        futureConfirmed: count(d.futureConfirmed, "futureConfirmed"),
        weekConfirmed: count(d.weekConfirmed, "weekConfirmed"),
        weekPending: count(d.weekPending, "weekPending"),
        nextAppointment: nullable(d.nextAppointment, (value) => parseAppointment(value, linkId, ["PENDING", "CONFIRMED"])),
        unprocessed,
        unprocessedCount: count(d.unprocessedCount, "unprocessedCount", unprocessed.length),
    }
}

function parseEvent(value: unknown): SessionEvent {
    const d = record(value, "event")
    const kind = oneOf(d.kind, EVENT_KINDS, "kind")
    const min = kind === "REVERSAL" ? Number.MIN_SAFE_INTEGER : 0
    return {
        id: text(d.id, "id"),
        kind,
        appointmentId: nullable(d.appointmentId, (id) => text(id, "appointmentId")),
        reversesId: nullable(d.reversesId, (id) => text(id, "reversesId")),
        quantity: count(d.quantity, "quantity", min),
        deducted: count(d.deducted, "deducted", min),
        reason: nullable(d.reason, (reason) => text(reason, "reason")),
        // utcInstant reads a value without an offset as UTC. The contract promises an offset, so none is an error here.
        createdAt: utcInstant(matching(d.createdAt, /(?:Z|[+-]\d{2}:?\d{2})$/, "createdAt"), "createdAt"),
    }
}

export function parseHistory(data: unknown): HistoryPage {
    const d = record(data, "history")
    if (typeof d.hasNext !== "boolean") throw new ContractError("hasNext")
    return { items: list(d.items, "items").map(parseEvent), hasNext: d.hasNext }
}
