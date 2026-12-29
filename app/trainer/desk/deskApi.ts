/**
 * /api/trainer/desk client (06.md sections D1-D5, V52): the timetable of all members, weekly lessons, routines sent straight
 * to a connected member, and private notes. Dates and times are Korean wall clock, `...At` fields are UTC instants.
 * Nothing is cached, stored or logged, and nothing is sent twice from here.
 */
import AxiosController from "@/lib/axios/AxiosController"
import { type InvitePreview, type AcceptedInvite, ContractError, parseAccepted, parsePreview, utcInstant } from "../contract"
import { runForAccount } from "../session"

const BASE = "/api/trainer/desk"

export interface DeskMember {
    linkId: string
    name: string
    appliedOn: string
    sameName: boolean
}

export interface DeskLesson {
    id: string
    linkId: string
    date: string
    startTime: string
    endTime: string
    status: "PENDING" | "CONFIRMED"
    /** A proposal whose start has passed. It can no longer be accepted. */
    expired: boolean
    outcome: string | null
    seriesId: string | null
}

export interface DeskGroup {
    /** The full number. `items` stops at 100. */
    count: number
    items: DeskLesson[]
}

export interface DeskOverview {
    today: string
    from: string
    to: string
    ptEnabled: boolean
    members: DeskMember[]
    lessons: DeskLesson[]
    /** null: switched off on the server. That is not zero. */
    pendingProposals: DeskGroup | null
    missingOutcomes: DeskGroup | null
}

export const SERIES_DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const
export type SeriesDay = (typeof SERIES_DAYS)[number]

export interface SeriesPlan {
    startDate: string
    weeks: number
    daysOfWeek: SeriesDay[]
    startTime: string
    endTime: string
    skipDates: string[]
}

export interface SeriesDate {
    date: string
    conflict: "OVERLAP" | "PAST" | null
}

export interface Delivery {
    id: string
    routineFinalId: string
    status: "PENDING" | "ACCEPTED" | "DECLINED" | "WITHDRAWN"
    version: number
    exerciseCount: number
    totalEstimatedTime: number
    sentAt: string
}

/** What the member sees before saving. `blocks` as in an invite preview. */
export interface InboxItem {
    id: string
    linkId: string
    version: number
    sentAt: string
    blocks: InvitePreview["blocks"]
    totalEstimatedTime: number
}

export interface Note {
    id: string
    body: string
    version: number
    updatedAt: string
}

export const NOTE_MAX_LENGTH = 2000

/* ---------- guards ---------- */

type Fields = Record<string, unknown>

function record(value: unknown, field: string): Fields {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(field)
    return value as Fields
}

function list(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) throw new ContractError(field)
    return value
}

function text(value: unknown, field: string, pattern?: RegExp): string {
    if (typeof value !== "string" || value.trim() === "" || (pattern && !pattern.test(value))) throw new ContractError(field)
    return value
}

function count(value: unknown, field: string): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new ContractError(field)
    return value
}

function flag(value: unknown, field: string): boolean {
    if (typeof value !== "boolean") throw new ContractError(field)
    return value
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
    const match = allowed.find((item) => item === value)
    if (match === undefined) throw new ContractError(field)
    return match
}

const nullable = <T>(value: unknown, read: (value: unknown) => T): T | null => (value === null || value === undefined ? null : read(value))

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

function parseLesson(value: unknown): DeskLesson {
    const d = record(value, "lesson")
    return {
        id: text(d.id, "id"),
        linkId: text(d.linkId, "linkId"),
        date: text(d.date, "date", DATE),
        startTime: text(d.startTime, "startTime", TIME),
        endTime: text(d.endTime, "endTime", TIME),
        status: oneOf(d.status, ["PENDING", "CONFIRMED"], "status"),
        expired: d.expired === true,
        outcome: nullable(d.outcome, (value) => text(value, "outcome")),
        seriesId: nullable(d.seriesId, (value) => text(value, "seriesId")),
    }
}

/** A lesson of somebody who is not in `members` cannot be named, which makes the whole answer unusable. */
export function parseOverview(data: unknown): DeskOverview {
    const d = record(data, "desk")
    const members = list(d.members, "members").map((item): DeskMember => {
        const m = record(item, "members[]")
        return {
            linkId: text(m.linkId, "linkId"),
            name: text(m.name, "name"),
            appliedOn: text(m.appliedOn, "appliedOn", DATE),
            sameName: m.sameName === true,
        }
    })
    const known = new Set(members.map(({ linkId }) => linkId))
    const lessons = (value: unknown, field: string) =>
        list(value, field).map((item) => {
            const lesson = parseLesson(item)
            if (!known.has(lesson.linkId)) throw new ContractError(`${field}[].linkId`)
            return lesson
        })
    const group = (value: unknown, field: string) =>
        nullable(value, (found): DeskGroup => {
            const g = record(found, field)
            return { count: count(g.count, "count"), items: lessons(g.items, field) }
        })
    return {
        today: text(d.today, "today", DATE),
        from: text(d.from, "from", DATE),
        to: text(d.to, "to", DATE),
        ptEnabled: flag(d.ptEnabled, "ptEnabled"),
        members,
        lessons: lessons(d.lessons, "lessons"),
        pendingProposals: group(d.pendingProposals, "pendingProposals"),
        missingOutcomes: group(d.missingOutcomes, "missingOutcomes"),
    }
}

export function parseSeriesPreview(data: unknown): SeriesDate[] {
    return list(record(data, "preview").occurrences, "occurrences").map((item) => {
        const d = record(item, "occurrences[]")
        return { date: text(d.date, "date", DATE), conflict: nullable(d.conflict, (value) => oneOf(value, ["OVERLAP", "PAST"], "conflict")) }
    })
}

/** The dates that were booked, for exactly this member. */
export function parseSeries(data: unknown, linkId: string): string[] {
    const d = record(data, "series")
    if (d.linkId !== linkId) throw new ContractError("linkId")
    return list(d.lessons, "lessons").map((item) => text(record(item, "lessons[]").date, "date", DATE))
}

export function parseDelivery(data: unknown, linkId: string): Delivery {
    const d = record(data, "delivery")
    if (d.linkId !== linkId) throw new ContractError("linkId")
    return {
        id: text(d.id, "id"),
        routineFinalId: text(d.routineFinalId, "routineFinalId"),
        status: oneOf(d.status, ["PENDING", "ACCEPTED", "DECLINED", "WITHDRAWN"], "status"),
        version: count(d.version, "version"),
        exerciseCount: count(d.exerciseCount, "exerciseCount"),
        totalEstimatedTime: count(d.totalEstimatedTime, "totalEstimatedTime"),
        sentAt: utcInstant(d.sentAt, "sentAt"),
    }
}

function parseInbox(data: unknown, linkId: string): InboxItem[] {
    return list(record(data, "inbox").deliveries, "deliveries").map((item) => {
        const d = record(item, "deliveries[]")
        if (d.linkId !== linkId) throw new ContractError("linkId")
        const id = text(d.id, "id")
        const sentAt = utcInstant(d.sentAt, "sentAt")
        // The blocks are those of an invite preview, so the same guard reads them. It wants an id and a date it does not use.
        const { blocks, totalEstimatedTime } = parsePreview({ ...d, inviteId: id, expiresAt: sentAt })
        return { id, linkId, version: count(d.version, "version"), sentAt, blocks, totalEstimatedTime }
    })
}

/** The same guard as an accepted invite: the copy must be playable. */
function parseSaved(data: unknown, linkId: string, id: string): AcceptedInvite["routine"] {
    const d = record(data, "accepted")
    if (d.deliveryId !== id) throw new ContractError("deliveryId")
    const routine = record(d.routine, "routine")
    return parseAccepted({ linkId, routine: { ...routine, routineDraftId: routine.routineDraftId ?? routine.routineFinalId } }).routine
}

export function parseNote(data: unknown): Note {
    const d = record(data, "note")
    return { id: text(d.id, "id"), body: text(d.body, "body"), version: count(d.version, "version"), updatedAt: utcInstant(d.updatedAt, "updatedAt") }
}

/* ---------- requests ---------- */

const linkPath = (linkId: string) => `${BASE}/links/${encodeURIComponent(linkId)}`
const deliveryPath = (linkId: string, id: string) => `${linkPath(linkId)}/deliveries/${encodeURIComponent(id)}`
const notePath = (linkId: string, id: string) => `${linkPath(linkId)}/notes/${encodeURIComponent(id)}`

const deskApi = {
    /** Both days are included, 42 at most. */
    overview: (accountId: string, from: string, to: string): Promise<DeskOverview> =>
        runForAccount(accountId, async () => {
            const overview = parseOverview(await AxiosController.get<unknown>(`${BASE}?from=${from}&to=${to}`))
            if (overview.from !== from || overview.to !== to) throw new ContractError("from")
            return overview
        }),

    previewSeries: (accountId: string, linkId: string, requestId: string, plan: SeriesPlan): Promise<SeriesDate[]> =>
        runForAccount(accountId, async () =>
            parseSeriesPreview(await AxiosController.post<unknown>(`${linkPath(linkId)}/series/preview`, { requestId, ...plan })),
        ),

    /** All dates or none. The same `requestId` with the same plan never books twice. */
    bookSeries: (accountId: string, linkId: string, requestId: string, plan: SeriesPlan): Promise<string[]> =>
        runForAccount(accountId, async () => parseSeries(await AxiosController.post<unknown>(`${linkPath(linkId)}/series`, { requestId, ...plan }), linkId)),

    listDeliveries: (accountId: string, linkId: string): Promise<Delivery[]> =>
        runForAccount(accountId, async () =>
            list(record(await AxiosController.get<unknown>(`${linkPath(linkId)}/deliveries`), "deliveries").deliveries, "deliveries").map((item) =>
                parseDelivery(item, linkId),
            ),
        ),

    sendRoutine: (accountId: string, linkId: string, requestId: string, routineFinalId: string): Promise<Delivery> =>
        runForAccount(accountId, async () =>
            parseDelivery(await AxiosController.post<unknown>(`${linkPath(linkId)}/deliveries`, { requestId, routineFinalId }), linkId),
        ),

    withdraw: (accountId: string, linkId: string, { id, version }: Delivery): Promise<Delivery> =>
        runForAccount(accountId, async () => parseDelivery(await AxiosController.post<unknown>(`${deliveryPath(linkId, id)}/withdraw`, { version }), linkId)),

    inbox: (accountId: string, linkId: string): Promise<InboxItem[]> =>
        runForAccount(accountId, async () => parseInbox(await AxiosController.get<unknown>(`${linkPath(linkId)}/deliveries/inbox`), linkId)),

    /** Call only after the member confirmed. Repeating it returns the same copy. */
    accept: (accountId: string, { linkId, id, version }: InboxItem): Promise<AcceptedInvite["routine"]> =>
        runForAccount(accountId, async () => parseSaved(await AxiosController.post<unknown>(`${deliveryPath(linkId, id)}/accept`, { version }), linkId, id)),

    decline: (accountId: string, { linkId, id, version }: InboxItem): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.post(`${deliveryPath(linkId, id)}/decline`, { version })
        }),

    listNotes: (accountId: string, linkId: string): Promise<Note[]> =>
        runForAccount(accountId, async () =>
            list(record(await AxiosController.get<unknown>(`${linkPath(linkId)}/notes`), "notes").notes, "notes").map(parseNote),
        ),

    addNote: (accountId: string, linkId: string, requestId: string, body: string): Promise<Note> =>
        runForAccount(accountId, async () => parseNote(await AxiosController.post<unknown>(`${linkPath(linkId)}/notes`, { requestId, body }))),

    editNote: (accountId: string, linkId: string, { id, version }: Note, body: string): Promise<Note> =>
        runForAccount(accountId, async () => parseNote(await AxiosController.put<unknown>(notePath(linkId, id), { version, body }))),

    deleteNote: (accountId: string, linkId: string, { id, version }: Note): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.delete(`${notePath(linkId, id)}?version=${version}`)
        }),
}

export default deskApi
