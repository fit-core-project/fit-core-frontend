/**
 * /api/trainer/pt client. The bearer token added by AxiosController is the only identity: no user id or role is sent.
 * Nothing is cached, stored or logged, and nothing is retried here.
 */
import { actAsTrainer } from "@/app/trainer/actingRole"
import { parseLinks, parseMe, type TrainerLink, type TrainerRole } from "@/app/trainer/contract"
import { runForAccount } from "@/app/trainer/session"
import AxiosController from "@/lib/axios/AxiosController"
import { isDemoMode } from "@/utils/demoMode"
import { type Appointment, type Decision, parseAppointment, parseAppointments, type Slot } from "./contract"
import { isPtCalendarEnabled } from "./flag"

export interface PtAccount {
    role: TrainerRole
    links: TrainerLink[]
}

const appointmentsPath = (linkId: string) => `/api/trainer/pt/links/${encodeURIComponent(linkId)}/appointments`

/** Nothing leaves the browser while the feature is off, in demo mode, or after another account signed in. */
async function run<T>(accountId: string, request: () => Promise<T>): Promise<T> {
    if (!isPtCalendarEnabled() || isDemoMode()) throw new Error("PT calendar unavailable")
    return runForAccount(accountId, request)
}

const ptApi = {
    account: (accountId: string): Promise<PtAccount> =>
        run(accountId, async () => {
            const get = (path: string) => AxiosController.get<unknown>(path)
            const { role } = await actAsTrainer(parseMe(await get("/api/trainer/me")), get)
            return { role, links: role === "ADMIN" ? [] : parseLinks(await AxiosController.get<unknown>("/api/trainer/links")) }
        }),

    /** Both days are included. */
    list: (accountId: string, linkId: string, from: string, to: string, signal?: AbortSignal): Promise<Appointment[]> =>
        run(accountId, async () =>
            parseAppointments(await AxiosController.get<unknown>(`${appointmentsPath(linkId)}?from=${from}&to=${to}`, { signal }), linkId, from, to),
        ),

    propose: (accountId: string, linkId: string, { date, startTime, endTime }: Slot): Promise<Appointment> =>
        run(accountId, async () =>
            parseAppointment(await AxiosController.post<unknown>(appointmentsPath(linkId), { date, startTime, endTime }), linkId),
        ),

    reschedule: (accountId: string, linkId: string, { id, version }: Appointment, { date, startTime, endTime }: Slot): Promise<Appointment> =>
        run(accountId, async () =>
            parseAppointment(
                await AxiosController.post<unknown>(`${appointmentsPath(linkId)}/${encodeURIComponent(id)}/reschedule`, { version, date, startTime, endTime }),
                linkId,
                id,
            ),
        ),

    decide: (accountId: string, linkId: string, { id, version }: Appointment, action: Decision): Promise<Appointment> =>
        run(accountId, async () =>
            parseAppointment(await AxiosController.post<unknown>(`${appointmentsPath(linkId)}/${encodeURIComponent(id)}/${action}`, { version }), linkId, id),
        ),
}

export default ptApi
