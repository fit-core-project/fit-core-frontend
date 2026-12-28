import {
    CAPACITY_MAX,
    CAPACITY_MIN,
    isIdentifier,
    isOutcomeUnknown,
    type AccountSearch,
    type AccountState,
    type AccountStatus,
    type AdminApplication,
    type ApplicationStatus,
    type AuditAction,
    type AuditFilter,
    type Capacity,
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
export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
    APPLICATION_APPROVED: "신청 승인",
    APPLICATION_REJECTED: "신청 거절",
    TRAINER_REVOKED: "트레이너 자격 취소",
    ACCOUNT_SUSPENDED: "계정 정지",
    ACCOUNT_RESTORED: "계정 복구",
    MASTER_BOOTSTRAPPED: "관리자 최초 지정",
    MASTER_REPLACED: "관리자 교체",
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
    ...ROLE_LABEL,
    ...ACCOUNT_STATUS_LABEL,
    ...TRAINER_STATUS_LABEL,
    PENDING: APPLICATION_STATUS_LABEL.PENDING,
    REJECTED: APPLICATION_STATUS_LABEL.REJECTED,
}

/** Audit before/after token; a combined value such as "TRAINER/ACTIVE" is labelled part by part. */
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
            "회원이 자동으로 배정되지는 않아요. 회원이 신청하고 트레이너가 승인해야 연결돼요.",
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
export function availableActions({ role, status, trainerStatus }: AccountState): AccountAction[] {
    if (role !== "MEMBER" && role !== "TRAINER") return []
    if (status === "BANNED") return ["restore"]
    if (status !== "ACTIVE") return []
    return trainerStatus === "APPROVED" ? ["revoke", "suspend"] : ["suspend"]
}

/**
 * Why a pending application cannot be approved, or null when it can. The server decides again under a lock.
 * The owner's own application is covered by the role check: an admin is never a MEMBER.
 */
export function approvalBlock({ applicant }: Pick<AdminApplication, "applicant">): string | null {
    if (applicant === undefined) return null
    if (applicant === null) return "신청한 뒤 탈퇴한 계정이라 승인할 수 없어요. 거절하면 대기 목록에서 정리돼요."
    if (applicant.role !== "MEMBER") return "일반 회원 계정의 신청만 승인할 수 있어요."
    if (applicant.status !== "ACTIVE") return "이용 중인 계정의 신청만 승인할 수 있어요."
    return null
}

const PROVIDER_LABEL: Record<string, string> = { google: "Google", kakao: "카카오", naver: "네이버" }

export const providerLabels = (providers: string[]): string =>
    providers.map((provider) => PROVIDER_LABEL[provider.toLowerCase()] ?? "기타").join(", ") || "없음"

/** An older login matched by email alone can belong to someone else, and approval would open the trainer role to it. */
export const identityCaution = (providers: string[] = []): string | undefined =>
    providers.length > 1
        ? `로그인 계정이 ${providers.length}개 연결돼 있어요(${providerLabels(providers)}). 모두 신청자 본인의 것인지 확인한 뒤 승인하세요.`
        : undefined

/** What to say once the server has answered. `changed: false` means it did nothing, so nothing new was saved either. */
export function decisionOutcome(kind: DecisionKind, changed: boolean, targetLabel: string): Message {
    if (changed) return { title: DECISION[kind].done, body: targetLabel }
    return {
        title: "이미 처리된 상태예요",
        body:
            kind === "approve"
                ? "이번에 입력한 정원은 저장되지 않았을 수 있어요. 계정 상세에서 정원을 확인하세요."
                : "바뀐 내용이 없어 이력도 추가되지 않았어요.",
    }
}

// ---- Capacity ----

/** Only what the approval form starts with. It is never applied until the admin sends it. */
export const DEFAULT_MAX_MEMBERS = 10

/** Reads what the admin typed. `activeCount` is the lowest value allowed: existing members are never dropped. */
export function readMaxMembers(text: string, activeCount = 0): { maxMembers: number } | { error: string } {
    const digits = text.trim()
    if (!digits) return { error: "최대 회원 수를 입력하세요." }
    if (!/^\d+$/.test(digits)) return { error: "소수점, 쉼표, 기호 없이 숫자만 입력하세요." }
    const maxMembers = Number(digits)
    if (maxMembers < CAPACITY_MIN || maxMembers > CAPACITY_MAX) {
        return { error: `${CAPACITY_MIN}명부터 ${CAPACITY_MAX}명까지 정할 수 있어요.` }
    }
    if (maxMembers < activeCount) return { error: `현재 회원이 ${activeCount}명이라 그보다 적게 정할 수 없어요.` }
    return { maxMembers }
}

export const capacityLabel = ({ maxMembers, activeCount, remaining }: Capacity): string =>
    maxMembers === null ? "정원 미설정" : `정원 ${activeCount}/${maxMembers}명, ${remaining}자리 남음`

export function capacityNotice({ maxMembers, remaining }: Capacity): string | null {
    if (maxMembers === null) return "정원을 저장하기 전에는 새 회원을 승인할 수 없어요."
    return remaining === 0 ? "남은 자리가 없어 새 회원을 승인할 수 없어요." : null
}

/** Editing needs an active, approved trainer. Anything else shows the numbers only. */
export const canEditCapacity = ({ role, status, trainerStatus }: AccountState): boolean =>
    role === "TRAINER" && status === "ACTIVE" && trainerStatus === "APPROVED"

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

/** Names the notice shown in ApplicationForm. The backend stores it and refuses anything over 20 characters. */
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
    TRAINER_APPLICATIONS_CLOSED: { title: "지금은 신청을 받지 않아요", body: "나중에 다시 확인하세요." },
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

/** A refused capacity was valid when it was typed, so the member count or the trainer's status has moved since. */
export function capacityFailureMessage(error: TrainerAdminError): Message {
    if (error.kind === "invalid" || error.kind === "conflict") {
        return { title: "정원을 저장하지 못했어요", body: "그사이 회원 수나 자격 상태가 바뀌었을 수 있어요. 현재 회원 수를 확인한 뒤 다시 저장하세요." }
    }
    if (error.kind === "not-found") {
        return { title: "정원을 저장하지 못했어요", body: "이 계정의 정원을 찾을 수 없어요. 계정 목록에서 역할과 상태를 확인하세요." }
    }
    return writeFailureMessage(error)
}
