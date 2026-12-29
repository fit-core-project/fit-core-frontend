/**
 * /api/trainer/links/** client (CONTRACT29 settlement.md): results of lessons that had ended before a link was paused or
 * ended. The normal PT paths are closed for such a link. A result is recorded once per lesson and cannot be corrected.
 */
import { isPtSessionsAvailable } from "@/app/pt-sessions/ptSessionApi"
import type { LessonOutcome } from "@/app/pt-sessions/ptSessionContract"
import AxiosController from "@/lib/axios/AxiosController"
import { ContractError } from "../contract"
import { runForAccount } from "../session"

const BASE = "/api/trainer/links"
const PAGE_SIZE = 50
/** Far more stopped links than a trainer has. It only keeps a wrong `hasNext` from asking for ever. */
const MAX_PAGES = 20

export interface StoppedLesson {
    id: string
    date: string
    startTime: string
    endTime: string
    version: number
}

/** The PT of one stopped link. It has no name: `applicationId` is what the member list knows as well. */
export interface Settlement {
    linkId: string
    applicationId: string
    state: "PAUSED" | "ENDED"
    version: number
    /** null: nothing was ever registered. That is not zero. */
    remaining: number | null
    /** The latest 20. `unprocessedCount` is the full number. */
    unprocessed: StoppedLesson[]
    unprocessedCount: number
}

export interface SettlementWrite {
    linkId: string
    appointmentId: string
    body: { version: number; requestId: string; appointmentVersion: number; outcome: LessonOutcome }
}

function record(value: unknown, field: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(field)
    return value as Record<string, unknown>
}

function text(value: unknown, field: string, pattern = /\S/): string {
    if (typeof value !== "string" || !pattern.test(value)) throw new ContractError(field)
    return value
}

function count(value: unknown, field: string): number {
    if (!Number.isSafeInteger(value) || (value as number) < 0) throw new ContractError(field)
    return value as number
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export function parseSettlement(data: unknown, linkId?: string): Settlement {
    const d = record(data, "settlement")
    // A count of somebody else must never be shown as this member's.
    if (linkId !== undefined && d.linkId !== linkId) throw new ContractError("linkId")
    if (d.state !== "PAUSED" && d.state !== "ENDED") throw new ContractError("state")
    if (!Array.isArray(d.unprocessed)) throw new ContractError("unprocessed")
    const unprocessed = d.unprocessed.map((item): StoppedLesson => {
        const lesson = record(item, "unprocessed[]")
        if (lesson.linkId !== d.linkId) throw new ContractError("unprocessed[].linkId")
        return {
            id: text(lesson.id, "id"),
            date: text(lesson.date, "date", DATE),
            startTime: text(lesson.startTime, "startTime", TIME),
            endTime: text(lesson.endTime, "endTime", TIME),
            version: count(lesson.version, "appointmentVersion"),
        }
    })
    const unprocessedCount = count(d.unprocessedCount, "unprocessedCount")
    if (unprocessedCount < unprocessed.length) throw new ContractError("unprocessedCount")
    return {
        linkId: text(d.linkId, "linkId"),
        applicationId: text(d.applicationId, "applicationId"),
        state: d.state,
        version: count(d.version, "version"),
        remaining: d.remaining === null ? null : count(d.remaining, "remaining"),
        unprocessed,
        unprocessedCount,
    }
}

async function call<T>(accountId: string, request: () => Promise<T>): Promise<T> {
    if (!isPtSessionsAvailable()) throw new Error("pt sessions unavailable")
    return runForAccount(accountId, request)
}

const settlementApi = {
    /** Only the stopped links that still have a lesson without a result. */
    listOpen: (accountId: string): Promise<Settlement[]> =>
        call(accountId, async () => {
            const open: Settlement[] = []
            for (let page = 0; page < MAX_PAGES; page++) {
                const d = record(await AxiosController.get<unknown>(`${BASE}/pt-settlements?page=${page}&size=${PAGE_SIZE}`), "settlements")
                if (!Array.isArray(d.items)) throw new ContractError("items")
                open.push(...d.items.map((item) => parseSettlement(item)).filter(({ unprocessedCount }) => unprocessedCount > 0))
                if (d.hasNext !== true) break
            }
            return open
        }),

    /** Call only after the trainer confirmed. The same `requestId` is never recorded twice. */
    record: (accountId: string, { linkId, appointmentId, body }: SettlementWrite): Promise<Settlement> =>
        call(accountId, async () =>
            parseSettlement(
                await AxiosController.post<unknown>(
                    `${BASE}/${encodeURIComponent(linkId)}/pt-settlement/lessons/${encodeURIComponent(appointmentId)}/outcome`,
                    body,
                ),
                linkId,
            ),
        ),
}

export default settlementApi
