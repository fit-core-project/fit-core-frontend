import type { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { writeFailureMessage, type Message } from "@/app/admin/accounts/_lib/trainerAdminModel"
import { ACCEPT_PATH, GRANT_LABEL, type GrantType } from "@/lib/api/staff/delegationAccessApi"
import type { DelegationAuditAction, Grant, Invite } from "./delegationApi"

/** Wording for the owner's delegation screen. No React and no requests. */

export const GRANT_SCOPE: Record<GrantType, string> = {
    OPERATOR: "소유자가 맡긴 운영 화면만 열 수 있어요. 역할 변경, 초대, 기존 계정 관리는 할 수 없어요.",
    RESEARCHER: "분석에 동의한 회원 10명 이상을 합친 주간 집계만 볼 수 있어요. 개인 기록은 볼 수 없어요.",
}

/** What stays with the owner whatever is granted (role.md, section 6). */
export const OWNER_ONLY = ["관리자와 연구원 초대, 해제", "회원과 트레이너의 역할 변경", "테스트 역할로 들어가기"]

const AUDIT_LABEL: Record<DelegationAuditAction, string> = {
    INVITE_CREATED: "초대 만듦",
    INVITE_CANCELLED: "초대 취소",
    GRANT_ACTIVATED: "권한 시작",
    GRANT_REVOKED: "권한 해제",
    MFA_VERIFIED: "추가 인증 통과",
    MFA_LOCKED: "추가 인증 잠김",
}

export const auditLabel = (action: DelegationAuditAction | "UNKNOWN"): string => (action === "UNKNOWN" ? "알 수 없는 작업" : AUDIT_LABEL[action])

export const personName = ({ nickname }: Pick<Grant, "nickname">): string => nickname ?? "닉네임 없음"

/** Nicknames repeat, so the masked email tells two people apart. */
export const personLabel = ({ nickname, maskedEmail }: Pick<Grant, "nickname" | "maskedEmail">): string =>
    `${personName({ nickname })} (${maskedEmail ?? "이메일 비공개"})`

export const inviteLabel = ({ grantType, maskedEmail }: Pick<Invite, "grantType" | "maskedEmail">): string =>
    `${GRANT_LABEL[grantType]} 초대, ${maskedEmail ?? "이메일 비공개"}`

/** The audit has ids only. Someone who still holds a grant is shown by name, anybody else by the start of the id. */
export function auditPerson(accountId: string, grants: readonly Grant[]): string {
    const grant = grants.find((item) => item.accountId === accountId)
    return grant ? personLabel(grant) : `ID ${accountId.slice(0, 8)}`
}

/** The token is the fragment, so it stays out of every server and proxy log. */
export const inviteLink = (origin: string, token: string): string => `${origin}${ACCEPT_PATH}#${token}`

const CODE_MESSAGE: Record<string, Message> = {
    INVITE_NOT_FOUND: { title: "이미 끝난 초대예요", body: "그사이 상대가 수락했거나 취소된 초대예요. 아래 목록을 확인하세요." },
    GRANT_NOT_FOUND: { title: "이미 해제된 권한이에요", body: "아래 목록에서 지금 상태를 확인하세요." },
    DELEGATION_BUSY: { title: "잠시 후 다시 시도하세요", body: "다른 요청과 겹쳤어요. 바뀐 내용은 없어요." },
}

export const delegationFailureMessage = (error: TrainerAdminError): Message => (error.code && CODE_MESSAGE[error.code]) || writeFailureMessage(error)
