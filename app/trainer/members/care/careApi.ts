import AxiosController from "@/lib/axios/AxiosController"
import { runForAccount } from "../../session"
import { type Care, type CareDays, parseCare } from "./careContract"

/** Nothing here logs, caches, stores or repeats a request. The link id is the only thing that names a member. */
export const readCare = (accountId: string, linkId: string, days: CareDays): Promise<Care> =>
    runForAccount(accountId, async () =>
        parseCare(await AxiosController.get<unknown>(`/api/trainer/care/${encodeURIComponent(linkId)}`, { params: { days } }), linkId, days)
    )
