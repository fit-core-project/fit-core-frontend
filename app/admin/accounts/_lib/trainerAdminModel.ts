import {
    isIdentifier,
    isOutcomeUnknown,
    type AccountSearch,
    type AccountStatus,
    type AccountSummary,
    type ApplicationStatus,
    type AuditAction,
    type AuditFilter,
    type AuditTarget,
    type FailureKind,
    type LinkStatus,
    type ReasonCode,
    type Role,
    type TrainerAdminError,
    type TrainerStatus,
    type Unknown,
} from "./trainerAdminApi"

/** Wording and rules for the account screens. No React and no requests, so all of it is unit-testable. */

export const ROLE_LABEL: Record<Role, string> = { ADMIN: "관리자", TRAINER: "트레이너", MEMBER: "회원" }
export const ACCOUNT_STATUS_LABEL: Record<AccountStatus, string> = { ACTIVE: "이용 중", SLEEP: "휴면", BANNED: "정지" }
export const TRAINER_STATUS_LABEL: Record<TrainerStatus, string> = {
    APPROVED: "승인됨",
    SUSPENDED: "일시 정지",
    REVOKED: "취소됨",
}
export const APPLICATION_STATUS_LABEL: Record<ApplicationStatus, string> = {
    PENDING: "심사 대기",
    APPROVED: "승인",
    REJECTED: "거절",
    REVOKED: "자격 취소",
}
export const LINK_STATUS_LABEL: Record<LinkStatus, string> = { ACTIVE: "연결 중", ENDED: "끝난 연결" }
export const AUDIT_TARGET_LABEL: Record<AuditTarget, string> = { ACCOUNT: "계정", APPLICATION: "신청" }
export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
    MASTER_BOOTSTRAPPED: "소유자 계정 설정",
    MASTER_REPLACED: "소유자 계정 변경",
    ACCOUNT_SUSPENDED: "계정 정지",
    ACCOUNT_RESTORED: "계정 복구",
    APPLICATION_APPROVED: "신청 승인",
    APPLICATION_REJECTED: "신청 거절",
    TRAINER_REVOKED: "트레이너 자격 취소",
}
export const REASON_LABEL: Record<ReasonCode, string> = {
    INCOMPLETE_APPLICATION: "신청 내용 부족",
    IDENTITY_UNCONFIRMED: "본인 확인 안 됨",
    POLICY_VIOLATION: "운영 정책 위반",
    SECURITY_RISK: "보안 위험",
    OWNER_REQUEST: "소유자 요청",
    OTHER: "기타",
}

/** What the applicant reads after a rejection. Internal wording such as "보안 위험" is not repeated to them. */
const APPLICANT_REASON: Partial<Record<ReasonCode, string>> = {
    INCOMPLETE_APPLICATION: "신청 내용이 부족해요.",
    IDENTITY_UNCONFIRMED: "본인 확인이 되지 않았어요.",
    POLICY_VIOLATION: "운영 정책에 맞지 않아요.",
}

export const UNCONFIRMED = "확인 필요"

export function labelOf<T extends string>(labels: Record<T, string>, value: NoInfer<T> | Unknown | null, empty = "없음"): string {
    if (value === null) return empty
    return value === "UNKNOWN" ? UNCONFIRMED : labels[value]
}

export const toOptions = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
    values.map((value) => ({ value, label: labels[value] }))

export function applicantReason(reason: ReasonCode | Unknown | null): string {
    return (reason && reason !== "UNKNOWN" && APPLICANT_REASON[reason]) || "운영 검토 결과 승인되지 않았어요."
}

const STATE_LABEL: Record<string, string> = {
    ...ACCOUNT_STATUS_LABEL,
    ...TRAINER_STATUS_LABEL,
    PENDING: APPLICATION_STATUS_LABEL.PENDING,
    REJECTED: APPLICATION_STATUS_LABEL.REJECTED,
    ...ROLE_LABEL,
}

/** Audit before/after token; a combined value such as "BANNED/SUSPENDED" is labelled part by part. */
export function stateLabel(state: string | null): string {
    if (!state) return "기록 없음"
    return state
        .split(/[/,:|]/)
        .map((part) => STATE_LABEL[part] ?? part)
        .join(" / ")
}

const DATE_TIME = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
})

/** Korean time regardless of the device time zone. */
export const formatDateTime = (instant: string | null): string => (instant ? DATE_TIME.format(new Date(instant)) : UNCONFIRMED)

export const accountName = (account: { nickname: string | null }): string => account.nickname ?? "닉네임 없음"
export const countLabel = (count: number | null, unit: string): string => (count === null ? UNCONFIRMED : `${count}${unit}`)

// ---- Decisions ----

export type AccountAction = "suspend" | "restore" | "revoke"
export type DecisionKind = AccountAction | "approve" | "reject"

interface DecisionCopy {
    title: string
    confirm: string
    done: string
    danger: boolean
    effects: string[]
    reasons: ReasonCode[]
}

export const DECISION: Record<DecisionKind, DecisionCopy> = {
    approve: {
        title: "트레이너 신청을 승인할까요?",
        confirm: "승인",
        done: "신청을 승인했어요",
        danger: false,
        effects: [
            "트레이너 기능을 쓸 수 있게 돼요.",
            "회원으로 맺은 기존 연결과 공유는 끝나요.",
            "자격을 확인했다는 표시는 붙지 않아요.",
        ],
        reasons: ["OWNER_REQUEST", "OTHER"],
    },
    reject: {
        title: "트레이너 신청을 거절할까요?",
        confirm: "거절",
        done: "신청을 거절했어요",
        danger: true,
        effects: ["트레이너 기능은 열리지 않아요.", "선택한 사유는 신청자에게 안내돼요."],
        reasons: ["INCOMPLETE_APPLICATION", "IDENTITY_UNCONFIRMED", "POLICY_VIOLATION", "SECURITY_RISK", "OWNER_REQUEST", "OTHER"],
    },
    suspend: {
        title: "계정을 정지할까요?",
        confirm: "정지",
        done: "계정을 정지했어요",
        danger: true,
        effects: [
            "로그인된 기기에서도 바로 이용할 수 없어요.",
            "초대, 연결, 공유가 모두 끝나고 복구해도 되살아나지 않아요.",
            "대기 중인 트레이너 신청은 취소돼요.",
        ],
        reasons: ["IDENTITY_UNCONFIRMED", "POLICY_VIOLATION", "SECURITY_RISK", "OWNER_REQUEST", "OTHER"],
    },
    restore: {
        title: "계정을 복구할까요?",
        confirm: "복구",
        done: "계정을 복구했어요",
        danger: false,
        effects: ["다시 로그인해야 이용할 수 있어요.", "끝난 초대, 연결, 공유, 동의는 되살아나지 않아요."],
        reasons: ["OWNER_REQUEST", "OTHER"],
    },
    revoke: {
        title: "트레이너 자격을 취소할까요?",
        confirm: "자격 취소",
        done: "트레이너 자격을 취소했어요",
        danger: true,
        effects: [
            "트레이너 기능을 바로 쓸 수 없어요.",
            "발급한 초대와 트레이너로 맺은 연결, 공유가 끝나요.",
            "회원 계정은 그대로 이용할 수 있어요.",
        ],
        reasons: ["IDENTITY_UNCONFIRMED", "POLICY_VIOLATION", "SECURITY_RISK", "OWNER_REQUEST", "OTHER"],
    },
}

/** Actions the UI may offer. The owner's account and any unconfirmed role or status get none. */
export function availableActions({ role, status, trainerStatus }: Pick<AccountSummary, "role" | "status" | "trainerStatus">): AccountAction[] {
    if (role !== "MEMBER" && role !== "TRAINER") return []
    if (status === "BANNED") return ["restore"]
    if (status !== "ACTIVE") return []
    return trainerStatus === "APPROVED" ? ["revoke", "suspend"] : ["suspend"]
}

// ---- Forms ----

export interface AccountSearchDraft {
    queryType: "EMAIL_EXACT" | "NICKNAME_PREFIX"
    query: string
    role: Role | ""
    status: AccountStatus | ""
}

export const EMPTY_SEARCH: AccountSearchDraft = { queryType: "NICKNAME_PREFIX", query: "", role: "", status: "" }

export function buildAccountSearch(draft: AccountSearchDraft): { search: AccountSearch } | { error: string } {
    const query = draft.query.trim()
    if (query && draft.queryType === "EMAIL_EXACT" && !/^[^\s@]+@[^\s@]+$/.test(query)) {
        return { error: "이메일 주소 전체를 입력하세요." }
    }
    return {
        search: {
            page: 0,
            ...(query ? { queryType: draft.queryType, query } : {}),
            ...(draft.role ? { role: draft.role } : {}),
            ...(draft.status ? { status: draft.status } : {}),
        },
    }
}

export interface AuditFilterDraft {
    action: AuditAction | ""
    targetId: string
    fromDay: string
    toDay: string
}

export const EMPTY_AUDIT_FILTER: AuditFilterDraft = { action: "", targetId: "", fromDay: "", toDay: "" }

function kstInstant(day: string, time: string): string | null {
    const date = new Date(`${day}T${time}+09:00`)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Turns Korean calendar days into UTC instants; the end day is included through its last millisecond. */
export function buildAuditFilter(draft: AuditFilterDraft): { filter: AuditFilter } | { field: "targetId" | "range"; error: string } {
    const targetId = draft.targetId.trim()
    if (targetId && !isIdentifier(targetId)) return { field: "targetId", error: "대상 ID 형식을 확인하세요." }
    const from = draft.fromDay ? kstInstant(draft.fromDay, "00:00:00.000") : undefined
    const to = draft.toDay ? kstInstant(draft.toDay, "23:59:59.999") : undefined
    if (from === null || to === null) return { field: "range", error: "날짜를 확인하세요." }
    if (from && to && from > to) return { field: "range", error: "시작일은 종료일보다 늦을 수 없어요." }
    return {
        filter: {
            ...(draft.action ? { action: draft.action } : {}),
            ...(targetId ? { targetId } : {}),
            ...(from ? { from } : {}),
            ...(to ? { to } : {}),
        },
    }
}

/** Must equal the version the backend accepts for the notice shown in ApplicationForm. See adminui-wiring.md. */
export const APPLICATION_NOTICE_VERSION = "trainer-apply-v1"

export const DISPLAY_NAME_MAX = 30
export const INTRODUCTION_MAX = 300
const DISPLAY_NAME_MIN = 2
const RESERVED_NAME_WORDS = ["인증", "공인", "공식", "관리자"]

export interface ApplicationDraft {
    displayName: string
    introduction: string
    confirmed: boolean
}

export const EMPTY_APPLICATION: ApplicationDraft = { displayName: "", introduction: "", confirmed: false }

/** The text that is both checked and sent. NFC so decomposed Hangul cannot slip past the reserved words. */
export const cleanText = (value: string): string => value.normalize("NFC").trim()

export function validateApplication(draft: ApplicationDraft): Partial<Record<keyof ApplicationDraft, string>> {
    const errors: Partial<Record<keyof ApplicationDraft, string>> = {}
    const name = cleanText(draft.displayName)
    const reserved = RESERVED_NAME_WORDS.find((word) => name.includes(word))
    if (name.length < DISPLAY_NAME_MIN || name.length > DISPLAY_NAME_MAX) {
        errors.displayName = `활동명은 ${DISPLAY_NAME_MIN}~${DISPLAY_NAME_MAX}자로 입력하세요.`
    } else if (reserved) {
        errors.displayName = `활동명에 쓸 수 없는 말이 있어요: ${reserved}`
    }
    if (cleanText(draft.introduction).length > INTRODUCTION_MAX) {
        errors.introduction = `소개는 ${INTRODUCTION_MAX}자까지 쓸 수 있어요.`
    }
    if (!draft.confirmed) errors.confirmed = "안내를 읽고 확인해 주세요."
    return errors
}

// ---- Messages ----

export interface Message {
    title: string
    body: string
}

const CODE_MESSAGE: Record<string, Message> = {
    SELF_ACTION_FORBIDDEN: { title: "본인 계정에는 할 수 없어요", body: "정지, 자격 취소, 승인은 다른 계정에만 할 수 있어요." },
    INVALID_STATE: { title: "상태가 이미 바뀌었어요", body: "최신 상태를 확인한 뒤 다시 결정하세요." },
    APPLICATION_COOLDOWN: { title: "아직 다시 신청할 수 없어요", body: "거절된 뒤 일정 시간이 지나야 해요. 나중에 다시 신청하세요." },
    CONSENT_NOTICE_CHANGED: { title: "안내 내용이 바뀌었어요", body: "페이지를 새로고침해 바뀐 안내를 확인하세요." },
    CONSENT_NOTICE_INACTIVE: { title: "지금은 신청을 받지 않아요", body: "나중에 다시 확인하세요." },
}

const KIND_MESSAGE: Record<FailureKind, Message> = {
    disabled: { title: "지금은 사용할 수 없는 기능이에요", body: "기능이 열리면 이 화면에서 이용할 수 있어요." },
    demo: { title: "테스트 모드에서는 사용할 수 없어요", body: "실제 계정으로 로그인하면 이용할 수 있어요." },
    canceled: { title: "요청이 취소됐어요", body: "다시 시도하세요." },
    unauthenticated: { title: "로그인이 필요해요", body: "로그인한 뒤 다시 확인하세요." },
    forbidden: { title: "이 계정으로는 볼 수 없어요", body: "권한이 바뀌었다면 다시 확인하세요." },
    "not-found": { title: "찾을 수 없어요", body: "이미 처리됐거나 탈퇴한 계정일 수 있어요." },
    conflict: { title: "요청을 처리할 수 없어요", body: "최신 상태를 확인한 뒤 다시 시도하세요." },
    invalid: { title: "입력을 확인하세요", body: "서버가 요청을 받지 않았어요. 입력 내용을 고친 뒤 다시 시도하세요." },
    "rate-limited": { title: "요청이 너무 많아요", body: "잠시 후 다시 시도하세요." },
    unreachable: { title: "서버에 연결하지 못했어요", body: "네트워크 상태를 확인하고 다시 시도하세요." },
    server: { title: "서버에서 문제가 생겼어요", body: "잠시 후 다시 시도하세요." },
    malformed: { title: "응답을 확인할 수 없어요", body: "안전을 위해 내용을 표시하지 않았어요. 잠시 후 다시 시도하세요." },
}

/** Server `message` text is never shown: only known codes and kinds are worded here. */
export const failureMessage = (error: TrainerAdminError): Message =>
    (error.code && CODE_MESSAGE[error.code]) || KIND_MESSAGE[error.kind]

/** Wording for a write that failed. Without a clear answer the change may have been applied. */
export const writeFailureMessage = (error: TrainerAdminError): Message =>
    isOutcomeUnknown(error)
        ? { title: "처리됐는지 확인하지 못했어요", body: "이미 반영됐을 수 있어요. 최신 상태를 확인한 뒤 다시 시도하세요." }
        : failureMessage(error)
