import AxiosController from "@/lib/axios/AxiosController"
import { isDemoMode } from "@/utils/demoMode"
import {
    DELTA_NOTICE_VERSION,
    JOIN_NOTICE_VERSION,
    type ChallengeBoard,
    type ChallengeGroup,
    type ChallengeProfile,
} from "./challengeModel"

/** Demo data never mixes with real members, so demo mode has no challenge at all. */
function assertRealAccount() {
    if (isDemoMode()) throw new Error("Challenge API is not available in demo mode")
}

const pathOf = (linkId: string, suffix = "") => `/api/trainer/challenges/${encodeURIComponent(linkId)}${suffix}`

/** Writes answer 204; the screen reloads the board, so it never shows a guess of the server state. */
const challengeApi = {
    groups: async (signal?: AbortSignal): Promise<ChallengeGroup[]> => {
        assertRealAccount()
        return AxiosController.get<ChallengeGroup[]>("/api/trainer/links", { signal })
    },

    board: async (linkId: string, signal?: AbortSignal): Promise<ChallengeBoard> => {
        assertRealAccount()
        return AxiosController.get<ChallengeBoard>(pathOf(linkId), { signal })
    },

    join: async (linkId: string, profile: ChallengeProfile): Promise<void> => {
        assertRealAccount()
        await AxiosController.post<void>(pathOf(linkId, "/participation"), {
            ...profile,
            noticeVersion: JOIN_NOTICE_VERSION,
            confirmed: true,
        })
    },

    update: async (linkId: string, profile: ChallengeProfile): Promise<void> => {
        assertRealAccount()
        await AxiosController.put<void>(pathOf(linkId, "/participation"), profile)
    },

    leave: async (linkId: string): Promise<void> => {
        assertRealAccount()
        await AxiosController.delete<void>(pathOf(linkId, "/participation"))
    },

    shareDelta: async (linkId: string): Promise<void> => {
        assertRealAccount()
        await AxiosController.put<void>(pathOf(linkId, "/delta-consent"), {
            noticeVersion: DELTA_NOTICE_VERSION,
            confirmed: true,
        })
    },

    stopDelta: async (linkId: string): Promise<void> => {
        assertRealAccount()
        await AxiosController.delete<void>(pathOf(linkId, "/delta-consent"))
    },

    report: async (linkId: string, entryId: string): Promise<void> => {
        assertRealAccount()
        await AxiosController.post<void>(pathOf(linkId, "/reports"), { entryId })
    },
}

export default challengeApi
