/** Wording and small rules of the invitation screens. No React. */
import { httpStatusOf } from "@/utils/activeWorkout"
import { classifyTrainerError, type TrainerErrorKind, trainerErrorMessage } from "../errors"
import type { Invitation, InvitationKind, InvitationStatus } from "./invitationsApi"

/** CLAIMED: signed up with it, but the consent is still missing, so there is no connection yet. */
export const INVITATION_STATUS_LABEL: Record<InvitationStatus, string> = {
    ACTIVE: "대기",
    CLAIMED: "가입함 · 동의 전",
    COMPLETED: "사용됨",
    REVOKED: "취소됨",
    EXPIRED: "만료됨",
}

/** The last answer can be older than the deadline: a link that has run out must not be called usable. */
export const shownStatus = ({ status, expiresAt }: Pick<Invitation, "status" | "expiresAt">, now: number): InvitationStatus =>
    status === "ACTIVE" && Date.parse(expiresAt) <= now ? "EXPIRED" : status

/** Can still become a connection, so it can still be taken back. */
export const isOpen = (invitation: Pick<Invitation, "status" | "expiresAt">, now: number): boolean =>
    ["ACTIVE", "CLAIMED"].includes(shownStatus(invitation, now))

/** What the chat message says. It names nobody: neither side agreed to that. */
export const SHARE_TEXT: Record<InvitationKind | "APPLICATION", string> = {
    MEMBER: "Fit Core 회원 초대예요. 링크를 열어 로그인하면 트레이너와 연결돼요.",
    TRAINER: "Fit Core 트레이너 초대예요. 링크를 열어 로그인하면 트레이너로 시작할 수 있어요.",
    APPLICATION: "Fit Core 회원 신청 링크예요. 링크를 열어 로그인하면 트레이너에게 신청할 수 있어요.",
}

export type InvitationErrorKind = TrainerErrorKind | "conflict"

export const classifyInvitationError = (error: unknown): InvitationErrorKind =>
    httpStatusOf(error) === 409 ? "conflict" : classifyTrainerError(error)

/** For the list, the QR and a new link a missing path is a server that has no invitations. */
export function loadErrorMessage(kind: InvitationErrorKind): string {
    if (kind === "notFound") return "지금 서버에서는 초대 링크를 만들 수 없어요."
    if (kind === "forbidden") return "이 계정으로는 초대를 만들 수 없어요."
    return trainerErrorMessage("load", kind === "conflict" ? "unavailable" : kind)
}

/** The server may have done it although its answer was lost. */
const isLost = (kind: InvitationErrorKind): boolean => kind === "malformed" || kind === "unavailable"

export const issueErrorMessage = (kind: InvitationErrorKind): string =>
    isLost(kind) ? "링크를 받지 못했어요. 보낸 초대에 새 초대가 있으면 취소하고 다시 만들어 주세요." : loadErrorMessage(kind)

export const qrErrorMessage = (kind: InvitationErrorKind): string =>
    isLost(kind) ? "QR을 확인하지 못했어요. 이전 QR은 이미 바뀌었을 수 있으니 다시 열어 확인해 주세요." : loadErrorMessage(kind)

export function revokeErrorMessage(kind: InvitationErrorKind): string {
    if (kind === "notFound") return "이미 없어진 초대예요."
    if (kind === "conflict") return "이미 사용된 초대라 취소할 수 없어요. 연결은 회원 목록에서 끊을 수 있어요."
    if (isLost(kind)) return "취소됐는지 확인하지 못했어요. 보낸 초대에서 상태를 확인해 주세요."
    return loadErrorMessage(kind)
}

export type ShareResult = "opened" | "canceled" | "unavailable"

export const canShare = (): boolean => typeof navigator !== "undefined" && typeof navigator.share === "function"

/**
 * Opens the share sheet of the phone, where KakaoTalk is one of the apps. Its answer says that an app was picked and not
 * that a message was sent, so the screen must not claim that either. Browsers allow it only right after a press.
 */
export async function shareLink(url: string, text: string): Promise<ShareResult> {
    if (!canShare()) return "unavailable"
    try {
        await navigator.share({ text, url })
        return "opened"
    } catch (cause) {
        return (cause as { name?: unknown } | null)?.name === "AbortError" ? "canceled" : "unavailable"
    }
}
