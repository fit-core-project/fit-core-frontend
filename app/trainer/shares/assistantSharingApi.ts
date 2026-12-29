/**
 * /api/trainer/help/sharing/{linkId}: what a member lets one trainer look up in the coach assistant. Two consents that do
 * not depend on each other, and turning them off leaves the shared records alone. The other way round, the server ends
 * both when the member withdraws the whole consent for that trainer (sharesApi.withdraw). Every call runs for one
 * account, and nothing here logs, caches or stores.
 */
import AxiosController from "@/lib/axios/AxiosController"
import { ContractError, utcInstant } from "../contract"
import { runForAccount } from "../session"

/** Names the wording the member agrees to. Change it only together with the text in AssistantSharing. */
export const ASSISTANT_SHARING_VERSION = "2026-12-29.1"

export interface AssistantChoices {
    bodyTrend: boolean
    nutritionTargets: boolean
}

export interface AssistantSharing extends AssistantChoices {
    /** One end for both. */
    expiresAt: string | null
}

/** Anything unclear fails instead of being read as on or off: the screen then says that it does not know. */
export function parseAssistantSharing(data: unknown): AssistantSharing {
    if (typeof data !== "object" || data === null || Array.isArray(data)) throw new ContractError("sharing")
    const { bodyTrend, nutritionTargets, version, expiresAt } = data as Record<string, unknown>
    if (typeof bodyTrend !== "boolean") throw new ContractError("bodyTrend")
    if (typeof nutritionTargets !== "boolean") throw new ContractError("nutritionTargets")
    // An agreement to another wording is not the one described on this screen.
    if (version !== ASSISTANT_SHARING_VERSION) throw new ContractError("version")
    const end = expiresAt === null ? null : utcInstant(expiresAt, "expiresAt")
    if ((bodyTrend || nutritionTargets) && end === null) throw new ContractError("expiresAt")
    return { bodyTrend, nutritionTargets, expiresAt: end }
}

const sharingPath = (linkId: string) => `/api/trainer/help/sharing/${encodeURIComponent(linkId)}`

/**
 * An older server can answer 401 for an address it does not have, and AxiosController would sign the member out for it.
 * Taken as an answer it has no choices in it, so it is refused like any other unclear one. A login that really ended is
 * noticed by the other requests of the page.
 */
const READ_CONFIG = { validateStatus: (status: number) => (status >= 200 && status < 300) || status === 401 }

const assistantSharingApi = {
    read: (accountId: string, linkId: string): Promise<AssistantSharing> =>
        runForAccount(accountId, async () => parseAssistantSharing(await AxiosController.get<unknown>(sharingPath(linkId), READ_CONFIG))),

    /** Replaces both choices. Call only when the member pressed save or turned everything off. */
    save: (accountId: string, linkId: string, { bodyTrend, nutritionTargets }: AssistantChoices): Promise<AssistantSharing> =>
        runForAccount(accountId, async () =>
            parseAssistantSharing(
                await AxiosController.put<unknown>(sharingPath(linkId), { version: ASSISTANT_SHARING_VERSION, bodyTrend, nutritionTargets }),
            ),
        ),
}

export default assistantSharingApi
