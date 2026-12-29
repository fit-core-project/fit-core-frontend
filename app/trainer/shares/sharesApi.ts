import AxiosController from "@/lib/axios/AxiosController"
import { actAsTrainer } from "../actingRole"

export type ShareItemType = "ROUTINE" | "WORKOUT" | "DIET"

export interface TrainerMe {
    role: "ADMIN" | "TRAINER" | "MEMBER"
    owner?: boolean
}

export interface TrainerLink {
    linkId: string
    partnerAlias: string
    createdAt: string
}

export interface ShareConsent {
    linkId: string
    granted: boolean
    grantedAt: string | null
    /** The separate sensitive-data consent (V17). Sharing is impossible without it. */
    sensitiveAllowed: boolean
    noticeVersion: string
    notice: { title: string; text: string }[]
}

export interface ShareSet {
    setIndex: number
    setType: string
    reps: number
    weightKg: number | null
    restSec: number | null
}

export interface ShareFood {
    mealType: string | null
    name: string
    amountG: number | null
    kcal: number
    proteinG: number | null
    carbsG: number | null
    fatG: number | null
}

export interface ShareContent {
    date: string | null
    minutes: number | null
    exercises: { name: string; sets: ShareSet[] }[] | null
    food: ShareFood | null
}

export interface SharePreview {
    linkId: string
    itemType: ShareItemType
    itemId: string
    previewHash: string
    noticeVersion: string
    shareDays: number
    content: ShareContent
}

export interface MemberShare {
    shareId: string
    itemType: ShareItemType
    itemId: string
    approvedAt: string
    expiresAt: string
    content: ShareContent
}

export interface ReceivedShare {
    shareId: string
    itemType: ShareItemType
    date: string | null
    approvedAt: string
    expiresAt: string
}

export interface ReceivedShareDetail {
    shareId: string
    itemType: ShareItemType
    approvedAt: string
    expiresAt: string
    content: ShareContent
}

const BASE = "/api/trainer/shares"
const linkPath = (linkId: string) => `${BASE}/links/${encodeURIComponent(linkId)}`
const receivedPath = (linkId: string) => `${BASE}/received/${encodeURIComponent(linkId)}`

/**
 * Record ids travel in the body only. `confirmed` is a required literal so that no caller can approve
 * without having the user's explicit yes at hand.
 */
export const sharesApi = {
    me: () => AxiosController.get<TrainerMe>("/api/trainer/me"),
    /** The role to show on the sharing page, where the owner can be a trainer. */
    actingMe: async () => actAsTrainer(await sharesApi.me(), (path) => AxiosController.get<unknown>(path)),
    links: () => AxiosController.get<TrainerLink[]>("/api/trainer/links"),

    consent: (linkId: string) => AxiosController.get<ShareConsent>(`${linkPath(linkId)}/consent`),
    grant: (linkId: string, noticeVersion: string, confirmed: true) =>
        AxiosController.put<ShareConsent>(`${linkPath(linkId)}/consent`, { noticeVersion, confirmed }),
    withdraw: (linkId: string) => AxiosController.delete<void>(`${linkPath(linkId)}/consent`),

    mine: (linkId: string) => AxiosController.get<MemberShare[]>(linkPath(linkId)),
    preview: (linkId: string, itemType: ShareItemType, itemId: string) =>
        AxiosController.post<SharePreview>(`${BASE}/preview`, { linkId, itemType, itemId }),
    share: ({ linkId, itemType, itemId, previewHash, noticeVersion }: SharePreview, confirmed: true) =>
        AxiosController.post<MemberShare>(BASE, { linkId, itemType, itemId, previewHash, noticeVersion, confirmed }),
    revoke: (shareId: string) => AxiosController.delete<void>(`${BASE}/${encodeURIComponent(shareId)}`),

    received: (linkId: string) => AxiosController.get<ReceivedShare[]>(receivedPath(linkId)),
    receivedOne: (linkId: string, shareId: string) =>
        AxiosController.get<ReceivedShareDetail>(`${receivedPath(linkId)}/${encodeURIComponent(shareId)}`),
}
