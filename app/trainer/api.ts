/**
 * /api/trainer/** client. Codes travel only in POST bodies, never in a URL, and nothing here writes to
 * storage or logs: an Axios error keeps the request body, so logging one would leak the code.
 */
import AxiosController from "@/lib/axios/AxiosController"
import routineApiClient from "@/lib/api/routine/routineApiClient"
import type { Page } from "@/types/project"
import type { RoutineFinalResponse } from "@/types/routine"
import { actAsTrainer } from "./actingRole"
import {
    type AcceptedInvite,
    type CreatedInvite,
    type InvitePreview,
    type InviteSummary,
    parseAccepted,
    parseCreatedInvite,
    parseInvites,
    parseLinks,
    parseMe,
    parsePreview,
    type TrainerLink,
    type TrainerMe,
} from "./contract"
import { runForAccount } from "./session"

const BASE = "/api/trainer"
const ROUTINE_PAGE_SIZE = 20

const trainerApi = {
    getMe: (accountId: string): Promise<TrainerMe> =>
        runForAccount(accountId, async () => parseMe(await AxiosController.get<unknown>(`${BASE}/me`))),

    /** For the screens of the trainer area only: the owner is a trainer there. Everywhere else `getMe` is the answer. */
    getActingMe: async (accountId: string): Promise<TrainerMe> =>
        actAsTrainer(await trainerApi.getMe(accountId), (path) => runForAccount(accountId, () => AxiosController.get<unknown>(path))),

    listOwnRoutines: (accountId: string, page = 0): Promise<Page<RoutineFinalResponse>> =>
        runForAccount(accountId, () => routineApiClient.getMyFinals(page, ROUTINE_PAGE_SIZE)),

    listInvites: (accountId: string): Promise<InviteSummary[]> =>
        runForAccount(accountId, async () => parseInvites(await AxiosController.get<unknown>(`${BASE}/invites`))),

    createInvite: (accountId: string, routineFinalId: string): Promise<CreatedInvite> =>
        runForAccount(accountId, async () => parseCreatedInvite(await AxiosController.post<unknown>(`${BASE}/invites`, { routineFinalId }))),

    revokeInvite: (accountId: string, inviteId: string): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.delete(`${BASE}/invites/${encodeURIComponent(inviteId)}`)
        }),

    previewInvite: (accountId: string, code: string): Promise<InvitePreview> =>
        runForAccount(accountId, async () => parsePreview(await AxiosController.post<unknown>(`${BASE}/invites/preview`, { code }))),

    /** Call only from the member's explicit confirmation: `confirmed: true` states that they agreed. */
    acceptInvite: (accountId: string, invite: { code: string; inviteId: string }): Promise<AcceptedInvite> =>
        runForAccount(accountId, async () =>
            parseAccepted(
                await AxiosController.post<unknown>(`${BASE}/invites/accept`, { code: invite.code, inviteId: invite.inviteId, confirmed: true }),
            ),
        ),

    listLinks: (accountId: string): Promise<TrainerLink[]> =>
        runForAccount(accountId, async () => parseLinks(await AxiosController.get<unknown>(`${BASE}/links`))),

    revokeLink: (accountId: string, linkId: string): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.delete(`${BASE}/links/${encodeURIComponent(linkId)}`)
        }),
}

export default trainerApi
