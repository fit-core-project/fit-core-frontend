import {
    CAPACITY_MAX,
    CAPACITY_MIN,
    isIdentifier,
    isOutcomeUnknown,
    type AccountSearch,
    type AccountState,
    type AccountStatus,
    type AccountSummary,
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
export const LINK_STATUS_LABEL: Record<LinkStatus, string> = { ACTIVE: "연결 중", PAUSED: "일시 중지", ENDED: "끝난 연결" }
export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
    APPLICATION_APPROVED: "신청 승인",
    APPLICATION_REJECTED: "신청 거절",
    TRAINER_REVOKED: "트레이너 자격 취소",
    ACCOUNT_SUSPENDED: "계정 정지",
    ACCOUNT_RESTORED: "계정 복구",
    MASTER_BOOTSTRAPPED: "관리자 최초 지정",
    MASTER_REPLACED: "관리자 교체",
    TRAINER_GRANTED: "트레이너 역할 부여",
    ADMIN_GRANTED: "관리자 역할 부여",
}
export const REASON_LABEL: Record<ReasonCode, string> = {
    INCOMPLETE_APPLICATION: "신청 내용 부족",
    IDENTITY_UNCONFIRMED: "본인 확인 안 됨",
    POLICY_VIOLATION: "운영 정책 위반",
    SECURITY_RISK: "보안 위험",
    OWNER_REQUEST: "소유자 요청",
    OTHER: "기타",
}

export const UNCONFIRMED = "확인 필요"

export function labelOf<T extends string>(labels: Record<T, string>, value: NoInfer<T> | Unknown | null, empty = "없음"): string {
    if (value === null) return empty
    return value === "UNKNOWN" ? UNCONFIRMED : labels[value]
}

export const toOptions = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
    values.map((value) => ({ value, label: labels[value] }))

const STATE_LABEL: Record<string, string> = {
    ...ROLE_LABEL,
    ...ACCOUNT_STATUS_LABEL,
    ...TRAINER_STATUS_LABEL,
    // Only in entries written while trainers still applied.
    PENDING: "심사 대기",
    REJECTED: "거절",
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

export const ROLE_ACTIONS = ["grant", "grantAdmin", "demote"] as const
export type RoleAction = (typeof ROLE_ACTIONS)[number]
export type DecisionKind = RoleAction | "suspend" | "restore"

/** The role each decision sends. */
export const TARGET_ROLE: Record<RoleAction, Role> = { grant: "TRAINER", grantAdmin: "ADMIN", demote: "MEMBER" }

/** What has to be ticked before a role change or a suspension can be sent. Both end the target's connections for good. */
export const ACKNOWLEDGEMENT: Record<Exclude<DecisionKind, "restore">, string> = {
    grant: "대상 계정과 바뀔 역할을 확인했어요",
    grantAdmin: "대상 계정과 관리자 권한의 범위를 확인했어요",
    demote: "대상 계정과 바뀔 역할을 확인했어요",
    suspend: "대상 계정과 끝나는 연결을 확인했어요",
}

/** Said before a decision that ends connections. Null when the current number could not be loaded. */
export const endingLinksText = (count: number | null): string =>
    count === null
        ? "지금 연결된 수를 확인하지 못했어요. 연결이 있으면 모두 끝나요."
        : count === 0
          ? "지금 연결된 상대가 없어요."
          : `지금 연결된 ${count}건이 바로 끝나요.`

export const isRoleAction = (kind: DecisionKind): kind is RoleAction => ROLE_ACTIONS.some((action) => action === kind)

interface DecisionCopy {
    title: string
    confirm: string
    done: string
    danger: boolean
    effects: string[]
    /** Empty when the endpoint takes no reason. */
    reasons: ReasonCode[]
}

/** True for every role change, whatever the roles are. */
const ROLE_CHANGE_ENDS = "대상 계정은 로그아웃되고 기존 동의, 연결, 공유가 모두 끝나요. 다시 로그인해야 이용할 수 있어요."
const TRAINER_CAPACITY = "바꾼 뒤 이 화면에서 회원 정원을 확인하세요. 저장된 정원이 없으면 저장해야 트레이너가 회원을 승인할 수 있어요."

export const DECISION: Record<DecisionKind, DecisionCopy> = {
    grant: {
        title: "트레이너로 바꿀까요?",
        confirm: "트레이너로 변경",
        done: "트레이너로 바꿨어요",
        danger: false,
        effects: [
            "트레이너 기능을 쓸 수 있게 돼요.",
            ROLE_CHANGE_ENDS,
            "회원이 자동으로 배정되지는 않아요. 회원이 신청하고 트레이너가 승인해야 연결돼요.",
            TRAINER_CAPACITY,
        ],
        reasons: [],
    },
    grantAdmin: {
        title: "관리자로 바꿀까요?",
        confirm: "관리자로 변경",
        done: "관리자로 바꿨어요",
        danger: true,
        effects: [
            "모든 계정을 검색하고 계정 정보, 관리 이력, AI 품질 보고서를 볼 수 있게 돼요.",
            "회원과 트레이너 계정을 정지하거나 복구하고, 트레이너의 회원 정원을 바꿀 수 있게 돼요.",
            "역할은 계속 소유자만 바꿀 수 있어요.",
            ROLE_CHANGE_ENDS,
        ],
        reasons: [],
    },
    demote: {
        title: "일반 회원으로 되돌릴까요?",
        confirm: "회원으로 변경",
        done: "일반 회원으로 되돌렸어요",
        danger: true,
        effects: [
            "트레이너 기능을 바로 쓸 수 없고, 발급한 초대도 끝나요.",
            ROLE_CHANGE_ENDS,
        ],
        reasons: [],
    },
    suspend: {
        title: "계정을 정지할까요?",
        confirm: "정지",
        done: "계정을 정지했어요",
        danger: true,
        effects: [
            "로그인된 기기에서도 바로 이용할 수 없어요.",
            "초대, 연결, 공유가 모두 끝나고 복구해도 되살아나지 않아요.",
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
}

const ADMIN_LOSS = "계정 관리 화면과 관리자 기능을 바로 쓸 수 없어요."
const EFFECTS_FROM_ADMIN: Partial<Record<DecisionKind, string[]>> = {
    grant: [ADMIN_LOSS, "트레이너 기능을 쓸 수 있게 돼요.", ROLE_CHANGE_ENDS, TRAINER_CAPACITY],
    demote: [ADMIN_LOSS, ROLE_CHANGE_ENDS],
    suspend: ["복구해도 관리자 역할은 돌아오지 않고 일반 회원이 돼요.", ...DECISION.suspend.effects],
    restore: ["관리자 역할은 돌아오지 않고 일반 회원으로 복구돼요.", ...DECISION.restore.effects],
}

/** What the decision does to an account that has the role `from` now. */
export const decisionEffects = (kind: DecisionKind, from: Role | Unknown): string[] =>
    (from === "ADMIN" && EFFECTS_FROM_ADMIN[kind]) || DECISION[kind].effects

/** Who is deciding: the id of the current login, and whether GET /api/trainer/me confirmed it as the owner. */
export interface Actor {
    accountId: string | null
    owner: boolean
}

type Target = Pick<AccountSummary, "accountId" | "role" | "status" | "owner">

const isSelf = (actor: Actor, target: Target): boolean => target.accountId.toLowerCase() === actor.accountId?.toLowerCase()

/**
 * Actions the UI may offer, and the check before a role change is sent. Nobody changes the owner or themselves, only the
 * owner changes roles or touches another ADMIN, and an unconfirmed role, status or `owner` gets nothing. The server
 * decides again.
 */
export function availableActions(actor: Actor, target: Target): DecisionKind[] {
    const { role, status } = target
    if (!actor.accountId || isSelf(actor, target) || target.owner !== false || role === "UNKNOWN") return []
    if (role === "ADMIN" && !actor.owner) return []
    if (status === "BANNED") return ["restore"]
    if (status !== "ACTIVE") return []
    return [...(actor.owner ? ROLE_ACTIONS.filter((kind) => TARGET_ROLE[kind] !== role) : []), "suspend"]
}

/** What restoring does with the trainer role: the owner chooses, it always comes back, or no trainer is involved. */
export type TrainerRestore = "choice" | "always" | "none"

/**
 * Without an explicit yes the server turns a restored trainer into a member. That is a role change, so only the owner may
 * leave it out. A restored ADMIN always becomes a member.
 */
export function trainerRestore(actor: Actor, { role, trainerStatus }: Pick<AccountSummary, "role" | "trainerStatus">): TrainerRestore {
    if (role === "ADMIN" || (role !== "TRAINER" && trainerStatus !== "SUSPENDED")) return "none"
    return actor.owner ? "choice" : "always"
}

/** Why something is not offered. Null when nothing needs explaining. */
export function actionsNote(actor: Actor, target: Target): string | null {
    if (target.owner) return "소유자 계정의 역할과 상태는 바꿀 수 없어요."
    if (isSelf(actor, target)) return "본인 계정의 역할과 상태는 바꿀 수 없어요."
    if (target.owner === null) return "소유자 계정인지 확인하지 못해 역할과 상태를 바꿀 수 없어요."
    if (target.role === "ADMIN" && !actor.owner) return "관리자 계정의 역할과 상태는 소유자만 바꿀 수 있어요."
    if (availableActions(actor, target).length === 0) return "지금 상태에서는 할 수 있는 작업이 없어요."
    return actor.owner ? null : "역할은 소유자만 바꿀 수 있어요."
}

/** What to say once the server has answered. `changed: false` means it did nothing, so nothing new was saved either. */
export function decisionOutcome(kind: DecisionKind, changed: boolean, targetLabel: string): Message {
    if (changed) return { title: DECISION[kind].done, body: targetLabel }
    return { title: "이미 처리된 상태예요", body: "바뀐 내용이 없어 이력도 추가되지 않았어요." }
}

// ---- Capacity ----

/** Only what the capacity form starts with. It is never applied until the admin saves it. */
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

/** Editing needs an active trainer who is not suspended. A role given directly may come without a trainer status. */
export const canEditCapacity = ({ role, status, trainerStatus }: AccountState): boolean =>
    role === "TRAINER" && status === "ACTIVE" && (trainerStatus === "APPROVED" || trainerStatus === null)

// ---- Forms ----

/** Statuses the server can filter by. A dormant account still appears in the unfiltered list. */
export const FILTER_STATUSES = ["ACTIVE", "BANNED"] as const satisfies readonly AccountStatus[]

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

/** What the list on screen is limited to. A searched email is not written out again. */
export function searchConditions({ queryType, query, role, status }: AccountSearch): string[] {
    return [
        ...(query ? [queryType === "EMAIL_EXACT" ? "입력한 이메일" : `닉네임 "${query}"`] : []),
        ...(role ? [ROLE_LABEL[role]] : []),
        ...(status ? [ACCOUNT_STATUS_LABEL[status]] : []),
    ]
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

// ---- Messages ----

export interface Message {
    title: string
    body: string
}

const CODE_MESSAGE: Record<string, Message> = {
    SELF_ACTION_FORBIDDEN: { title: "본인 계정에는 할 수 없어요", body: "역할 변경과 정지는 다른 계정에만 할 수 있어요." },
    INVALID_STATE: { title: "상태가 이미 바뀌었어요", body: "최신 상태를 확인한 뒤 다시 결정하세요." },
}

const KIND_MESSAGE: Record<FailureKind, Message> = {
    disabled: { title: "지금은 사용할 수 없는 기능이에요", body: "기능이 열리면 이 화면에서 이용할 수 있어요." },
    demo: { title: "다시 로그인해 주세요", body: "실제 계정으로 로그인하면 이용할 수 있어요." },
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

/** A role change has no input to correct, so a refusal means that the account has changed since it was shown. */
export const decisionFailureMessage = (kind: DecisionKind, error: TrainerAdminError): Message =>
    isRoleAction(kind) && (error.kind === "invalid" || error.kind === "conflict") && !(error.code && CODE_MESSAGE[error.code])
        ? { title: "역할을 바꾸지 못했어요", body: "그사이 계정 상태가 바뀌었을 수 있어요. 최신 상태를 확인한 뒤 다시 결정하세요." }
        : writeFailureMessage(error)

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
