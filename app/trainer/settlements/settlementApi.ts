/**
 * PT settlement client. The bearer token added by AxiosController is the only identity: no user id, role or sandbox header
 * is sent from here, so a test role works like any account. Nothing is cached, stored, logged or retried.
 */
import type { PtRole } from "@/app/pt-calendar/contract"
import { ContractError } from "@/app/trainer/contract"
import { runForAccount } from "@/app/trainer/session"
import AxiosController from "@/lib/axios/AxiosController"
import { isDemoMode } from "@/utils/demoMode"
import { isSettlementsEnabled } from "./flag"
import {
    type Appointment,
    type LessonOutcome,
    type Page,
    parsePartners,
    parsePastLessons,
    parseSettlement,
    parseSettlements,
    type Partner,
    type PastLesson,
    type Settlement,
} from "./settlementContract"

export const PAGE_SIZE = 20

const BASE = "/api/trainer/links"
const settlementPath = (linkId: string) => `${BASE}/${encodeURIComponent(linkId)}/pt-settlement`
const paging = (page: number) => `page=${page}&size=${PAGE_SIZE}`

/** One confirmed press, complete. Sending the same object again is a replay, which the server records only once. */
export interface OutcomeWrite {
    linkId: string
    applicationId: string
    lesson: Appointment
    body: { version: number; requestId: string; appointmentVersion: number; outcome: LessonOutcome }
}

/** Nothing leaves the browser while the feature is off, for a login of the old demo, or after another account signed in. */
async function run<T>(accountId: string, request: () => Promise<T>): Promise<T> {
    if (!isSettlementsEnabled() || isDemoMode()) throw new Error("PT settlement unavailable")
    return runForAccount(accountId, request)
}

const settlementApi = {
    list: (accountId: string, page: number, signal: AbortSignal): Promise<Page<Settlement>> =>
        run(accountId, async () => parseSettlements(await AxiosController.get<unknown>(`${BASE}/pt-settlements?${paging(page)}`, { signal }))),

    one: (accountId: string, linkId: string, signal: AbortSignal): Promise<Settlement> =>
        run(accountId, async () => parseSettlement(await AxiosController.get<unknown>(settlementPath(linkId), { signal }), linkId)),

    lessons: (accountId: string, linkId: string, page: number, signal: AbortSignal): Promise<Page<PastLesson>> =>
        run(accountId, async () =>
            parsePastLessons(await AxiosController.get<unknown>(`${settlementPath(linkId)}/lessons?${paging(page)}`, { signal }), linkId),
        ),

    /** A name the server no longer shows is simply not in the answer. */
    partners: (accountId: string, role: PtRole, signal: AbortSignal): Promise<Map<string, Partner>> =>
        run(accountId, async () =>
            parsePartners(await AxiosController.get<unknown>(role === "TRAINER" ? "/api/trainer/members" : "/api/trainer/members/applications", { signal })),
        ),

    /** Call only after the trainer confirmed. No signal: aborting would not undo what the server may have done. */
    record: (accountId: string, { linkId, applicationId, lesson, body }: OutcomeWrite): Promise<Settlement> =>
        run(accountId, async () => {
            const path = `${settlementPath(linkId)}/lessons/${encodeURIComponent(lesson.id)}/outcome`
            const next = parseSettlement(await AxiosController.post<unknown>(path, body), linkId)
            if (next.applicationId !== applicationId) throw new ContractError("applicationId")
            // An answer that still waits for this result does not prove that it was recorded.
            if (next.unprocessed.some(({ id }) => id === lesson.id)) throw new ContractError("unprocessed")
            return next
        }),
}

export default settlementApi
