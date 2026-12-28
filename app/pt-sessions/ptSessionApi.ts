import AxiosController from "@/lib/axios/AxiosController"
import { runForAccount } from "@/app/trainer/session"
import { isDemoMode } from "@/utils/demoMode"
import { parseHistory, parseSummary, type HistoryPage, type SessionWrite, type Summary } from "./ptSessionContract"

/** All three flags must be exactly "true". Next.js inlines the literals, so they must stay spelled out. */
export function isPtSessionsAvailable(): boolean {
    return (
        process.env.NEXT_PUBLIC_TRAINER_ENABLED === "true" &&
        process.env.NEXT_PUBLIC_TRAINER_PT_ENABLED === "true" &&
        process.env.NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED === "true" &&
        !isDemoMode()
    )
}

export const HISTORY_PAGE_SIZE = 20

const base = (linkId: string) => `/api/trainer/pt/links/${encodeURIComponent(linkId)}/sessions`

function writePath(write: SessionWrite): string {
    if (write.kind === "GRANT") return "/grants"
    if (write.kind === "REVERSAL") return "/reversals"
    return `/appointments/${encodeURIComponent(write.appointmentId)}/outcome`
}

/** Runs as `account` only: another tab may have signed in as someone else since the screen was opened. */
async function call<T>(account: string, request: () => Promise<T>): Promise<T> {
    if (!isPtSessionsAvailable()) throw new Error("pt sessions unavailable")
    return runForAccount(account, request)
}

const ptSessionApi = {
    summary: (account: string, linkId: string, signal: AbortSignal): Promise<Summary> =>
        call(account, async () => parseSummary(await AxiosController.get<unknown>(`${base(linkId)}/summary`, { signal }), linkId)),

    history: (account: string, linkId: string, page: number, signal: AbortSignal): Promise<HistoryPage> =>
        call(account, async () =>
            parseHistory(await AxiosController.get<unknown>(`${base(linkId)}/history?page=${page}&size=${HISTORY_PAGE_SIZE}`, { signal })),
        ),

    /** Call only after the trainer confirmed. No signal: aborting would not undo what the server may have done. */
    send: (account: string, linkId: string, write: SessionWrite): Promise<Summary> =>
        call(account, async () => parseSummary(await AxiosController.post<unknown>(`${base(linkId)}${writePath(write)}`, write.body), linkId)),
}

export default ptSessionApi
