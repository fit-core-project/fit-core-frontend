/**
 * DTOs of the PT settlement endpoints (settlement.md) and the guards that read them. A guard copies only the agreed fields
 * and throws on anything it cannot trust, so the screen shows an error and never a guessed number.
 */
import { type Appointment, parseAppointment } from "@/app/pt-calendar/contract"
import type { LessonOutcome } from "@/app/pt-sessions/ptSessionContract"
import { ContractError, utcInstant } from "@/app/trainer/contract"

export type { Appointment, LessonOutcome }

const STATES = ["PAUSED", "ENDED"] as const
const OUTCOMES = ["COMPLETED", "NO_SHOW"] as const

export interface Settlement {
    linkId: string
    applicationId: string
    state: (typeof STATES)[number]
    /** Null while the server does not send it. The screen then says so instead of showing another date in its place. */
    linkedAt: string | null
    /** The earlier of pause and end, so an ended link that was paused first has the time of the pause here. */
    stoppedAt: string
    version: number
    /** Null, together with `remaining`, when nothing was ever registered. That is not zero. */
    registered: number | null
    completed: number
    deducted: number
    remaining: number | null
    /** The only lessons that can still get a result. The latest 20; `unprocessedCount` is the full number. */
    unprocessed: Appointment[]
    unprocessedCount: number
}

export interface PastLesson {
    lesson: Appointment
    /** Null: no result. That alone does not mean that one can still be recorded. */
    outcome: LessonOutcome | null
}

export interface Page<T> {
    items: T[]
    hasNext: boolean
}

/** Who a link was with, from the member list. The settlement itself never carries a name. */
export interface Partner {
    alias: string | null
    appliedAt: string | null
}

type Fields = Record<string, unknown>

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i

function record(value: unknown, field: string): Fields {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(field)
    return value as Fields
}

function list(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw new ContractError(field)
    return value
}

function count(value: unknown, field: string, min = 0): number {
    if (!Number.isSafeInteger(value) || (value as number) < min) throw new ContractError(field)
    return value as number
}

const countOrNull = (value: unknown, field: string): number | null => (value === null ? null : count(value, field))

function id(value: unknown, field: string): string {
    if (typeof value !== "string" || !UUID.test(value)) throw new ContractError(field)
    return value
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
    const match = allowed.find((item) => item === value)
    if (match === undefined) throw new ContractError(field)
    return match
}

/** utcInstant reads a time without an offset as UTC. The contract promises one, and without it KST would be 9 hours off. */
function instant(value: unknown, field: string): string {
    if (typeof value !== "string" || !OFFSET.test(value)) throw new ContractError(field)
    return utcInstant(value, field)
}

/**
 * The one place that knows where the start of the link is. It is announced as `link.linkedAt` while everything else of a
 * settlement is flat, so both are read. It only helps to tell links apart: one that cannot be trusted counts as missing
 * and does not take the settlement with it.
 */
function readLinkedAt(d: Fields, stoppedAt: string): string | null {
    const nested = typeof d.link === "object" && d.link !== null ? (d.link as Fields).linkedAt : undefined
    try {
        const linkedAt = instant(d.linkedAt ?? nested, "linkedAt")
        return linkedAt <= stoppedAt ? linkedAt : null
    } catch {
        return null
    }
}

/** `linkId` is what was asked for. An answer about another link must never be shown as this one. */
export function parseSettlement(data: unknown, linkId?: string): Settlement {
    const d = record(data, "settlement")
    const own = id(d.linkId, "linkId")
    if (linkId !== undefined && own !== linkId) throw new ContractError("linkId")
    const registered = countOrNull(d.registered, "registered")
    const remaining = countOrNull(d.remaining, "remaining")
    if ((registered === null) !== (remaining === null)) throw new ContractError("remaining")
    const unprocessed = list(d.unprocessed, "unprocessed").map((item) => parseAppointment(item, own))
    if (unprocessed.some(({ status }) => status !== "CONFIRMED")) throw new ContractError("unprocessed")
    const stoppedAt = instant(d.stoppedAt, "stoppedAt")
    return {
        linkId: own,
        applicationId: id(d.applicationId, "applicationId"),
        state: oneOf(d.state, STATES, "state"),
        linkedAt: readLinkedAt(d, stoppedAt),
        stoppedAt,
        version: count(d.version, "version"),
        registered,
        completed: count(d.completed, "completed"),
        deducted: count(d.deducted, "deducted"),
        remaining,
        unprocessed,
        unprocessedCount: count(d.unprocessedCount, "unprocessedCount", unprocessed.length),
    }
}

function parsePage<T>(data: unknown, item: (value: unknown) => T): Page<T> {
    const d = record(data, "page")
    if (typeof d.hasNext !== "boolean") throw new ContractError("hasNext")
    return { items: list(d.items, "items").map(item), hasNext: d.hasNext }
}

export const parseSettlements = (data: unknown): Page<Settlement> => parsePage(data, (item) => parseSettlement(item))

export function parsePastLessons(data: unknown, linkId: string): Page<PastLesson> {
    return parsePage(data, (item) => {
        const d = record(item, "pastLesson")
        const lesson = parseAppointment(d.lesson, linkId)
        // The contract leaves these out. One of them here would mean that the list is not what it claims to be.
        if (lesson.status === "CANCELLED" || lesson.status === "DECLINED") throw new ContractError("status")
        return { lesson, outcome: d.outcome === null ? null : oneOf(d.outcome, OUTCOMES, "outcome") }
    })
}

/**
 * Names by application. The members screen has a stricter reader that refuses a status it does not know, and paused
 * members are what this screen is about. A row that cannot be read costs only its own name.
 */
export function parsePartners(data: unknown): Map<string, Partner> {
    const partners = new Map<string, Partner>()
    for (const item of list(data, "memberships")) {
        const { applicationId, partnerAlias, createdAt } = (item ?? {}) as Fields
        if (typeof applicationId !== "string") continue
        let appliedAt: string | null = null
        try {
            appliedAt = utcInstant(createdAt, "createdAt")
        } catch {
            // Shown without a date.
        }
        partners.set(applicationId, { alias: (typeof partnerAlias === "string" && partnerAlias.trim()) || null, appliedAt })
    }
    return partners
}
