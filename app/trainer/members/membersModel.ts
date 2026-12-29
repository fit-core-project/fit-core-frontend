import { httpStatusOf } from "@/utils/activeWorkout"
import { classifyTrainerError, errorCodeOf, INVALID_CODE_MESSAGE, type TrainerErrorKind, trainerErrorMessage } from "../errors"
import type { Capacity, Membership, MembershipStatus } from "./membersApi"

export const MEMBERS_PATH = "/trainer/members"

export const STATUS_LABEL: Record<MembershipStatus, string> = {
    PENDING: "승인 대기",
    ACTIVE: "활성",
    PAUSED: "비활성",
    REJECTED: "거절됨",
    CANCELED: "신청 취소됨",
    RELEASED: "연결 해제됨",
}

const FILTERS = {
    ACTIVE: { label: "활성", statuses: ["ACTIVE"] },
    PENDING: { label: "승인 대기", statuses: ["PENDING"] },
    PAUSED: { label: "비활성", statuses: ["PAUSED"] },
    ENDED: { label: "종료", statuses: ["REJECTED", "RELEASED", "CANCELED"] },
    ALL: { label: "전체", statuses: ["PENDING", "ACTIVE", "PAUSED", "REJECTED", "RELEASED", "CANCELED"] },
} satisfies Record<string, { label: string; statuses: MembershipStatus[] }>

export type MemberFilter = keyof typeof FILTERS
export const MEMBER_FILTERS = Object.keys(FILTERS) as MemberFilter[]
export const filterLabel = (filter: MemberFilter): string => FILTERS[filter].label

/** NFC: Hangul pasted from macOS arrives decomposed and would match nothing. */
export const searchable = (value: string): string => value.normalize("NFC").trim().toLowerCase()

/** Search and filter run on the loaded rows only. The search text is never sent or stored. */
export function filterMemberships(rows: readonly Membership[], filter: MemberFilter, query = ""): Membership[] {
    const statuses: readonly MembershipStatus[] = FILTERS[filter].statuses
    const needle = searchable(query)
    return rows
        .filter((row) => statuses.includes(row.status) && searchable(row.partnerAlias).includes(needle))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** Members already connected come first. Before there are any, the applications are what the trainer is here for. */
export const firstFilter = (rows: readonly Membership[]): MemberFilter =>
    !rows.some((row) => row.status === "ACTIVE") && rows.some((row) => row.status === "PENDING") ? "PENDING" : "ACTIVE"

export function upsertMembership(rows: readonly Membership[], next: Membership): Membership[] {
    return [next, ...rows.filter((row) => row.applicationId !== next.applicationId)]
}

/** A row without its link: ended, or paused, whose link only the relationship list still names. */
export function endMembership(rows: readonly Membership[], applicationId: string, status: "CANCELED" | "RELEASED" | "PAUSED"): Membership[] {
    return rows.map((row) => (row.applicationId === applicationId ? { ...row, status, linkId: null } : row))
}

/** Only for the screen. The server decides, so an unknown capacity does not block an approval. */
export function approvalBlock(capacity: Capacity | null): "unset" | "full" | null {
    if (!capacity) return null
    if (capacity.maxMembers === null) return "unset"
    return capacity.remaining === 0 ? "full" : null
}

export type MembershipAction =
    | "apply"
    | "cancel"
    | "release"
    | "approve"
    | "reject"
    | "issueCode"
    | "revokeCode"
    | "pause"
    | "resume"
    | "transfer"
    | "cancelTransfer"

/** The shared classifier has no 409 and would report it as a connection failure. */
export type MembershipErrorKind = TrainerErrorKind | "conflict"

export function classifyMembershipError(error: unknown): MembershipErrorKind {
    return httpStatusOf(error) === 409 ? "conflict" : classifyTrainerError(error)
}

const LOST_ANSWER = "응답을 확인하지 못했어요. 이미 처리됐을 수 있으니 아래 상태를 먼저 확인해 주세요."
const ALREADY_HANDLED = "이미 처리됐거나 취소된 신청이에요. 아래 상태를 확인해 주세요."
const NOT_CONNECTED = "연결을 찾을 수 없어요. 그 사이 끊겼을 수 있으니 아래 상태를 확인해 주세요."
const LOST_CODE = "코드를 받지 못했어요. 이전 코드는 이미 바뀌었을 수 있으니 새 코드를 만들어 주세요."

const MESSAGES: Record<MembershipAction, Partial<Record<MembershipErrorKind, string>>> = {
    apply: {
        // A code works once. After a lost answer the retry gets a 404 although the application exists.
        notFound: `${INVALID_CODE_MESSAGE} 방금 신청했다면 신청 내역을 확인해 주세요.`,
        badRequest: INVALID_CODE_MESSAGE,
        conflict: "지금은 신청할 수 없어요. 이미 신청했거나 연결된 트레이너인지 신청 내역을 확인해 주세요.",
        malformed: LOST_ANSWER,
        unavailable: LOST_ANSWER,
    },
    cancel: { conflict: ALREADY_HANDLED, malformed: LOST_ANSWER, unavailable: LOST_ANSWER },
    release: { malformed: LOST_ANSWER, unavailable: LOST_ANSWER },
    approve: {
        notFound: ALREADY_HANDLED,
        conflict: "승인하지 못했어요. 남은 자리가 없거나 신청 상태가 바뀌었어요. 정원과 목록을 확인해 주세요.",
        malformed: LOST_ANSWER,
        unavailable: `${LOST_ANSWER} 다시 승인해도 자리는 한 번만 써요.`,
    },
    reject: { notFound: ALREADY_HANDLED, conflict: ALREADY_HANDLED, malformed: LOST_ANSWER, unavailable: LOST_ANSWER },
    issueCode: { malformed: LOST_CODE, unavailable: LOST_CODE },
    revokeCode: { unavailable: "철회됐는지 확인하지 못했어요. 다시 철회해 주세요." },
    pause: { notFound: NOT_CONNECTED, malformed: LOST_ANSWER, unavailable: LOST_ANSWER },
    resume: { notFound: NOT_CONNECTED, malformed: LOST_ANSWER, unavailable: LOST_ANSWER },
    transfer: { notFound: ALREADY_HANDLED, malformed: LOST_ANSWER, unavailable: LOST_ANSWER },
    cancelTransfer: { notFound: ALREADY_HANDLED, malformed: LOST_ANSWER, unavailable: LOST_ANSWER },
}

/** A 409 that says what is in the way (active.md section 3). The trainer is not told who the other trainer is. */
const CONFLICTS: Partial<Record<string, Partial<Record<MembershipAction, string>> & { any: string }>> = {
    TRAINER_MEMBER_HAS_TRAINER: {
        any: "지금 연결된 다른 트레이너가 있어요. 먼저 그 연결을 끝내야 해요.",
        approve:
            "이 회원은 지금 다른 트레이너와 연결돼 있어 승인하지 못했어요. 회원이 앱의 회원 신청 화면에서 트레이너 변경에 동의하면, 그 뒤에 다시 승인해 주세요.",
    },
    TRAINER_CAPACITY_FULL: {
        any: "트레이너에게 남은 자리가 없어요. 자리가 생기면 다시 시도해 주세요.",
        approve: "남은 자리가 없어 승인하지 못했어요. 쉬는 회원을 비활성으로 바꾸거나 연결을 끊으면 자리가 생겨요.",
    },
    TRAINER_CAPACITY_NOT_SET: { any: "트레이너의 정원이 아직 정해지지 않아 처리하지 못했어요." },
    TRAINER_RELATIONSHIP_ENDED: { any: "이미 끊긴 연결이에요." },
    TRAINER_RELATIONSHIP_PAUSED: { any: "비활성 회원이에요. 회원이 직접 다시 활성으로 바꿔야 해요." },
    TRAINER_NOTICE_CHANGED: { any: "안내 내용이 바뀌었어요. 새 안내를 읽고 다시 진행해 주세요." },
    TRAINER_TRANSFER_CHANGED: { any: "그 사이 연결된 트레이너가 바뀌었어요. 아래 내용을 다시 확인해 주세요." },
}

export function membershipErrorMessage(action: MembershipAction, kind: MembershipErrorKind): string {
    const specific = MESSAGES[action][kind]
    if (specific) return specific
    return kind === "conflict" ? "상태가 바뀌어 처리하지 못했어요. 다시 확인해 주세요." : trainerErrorMessage("load", kind)
}

/** For these a 404 means there is nothing left to undo, which is what the user asked for. */
const GONE: Partial<Record<MembershipAction, string>> = {
    cancel: ALREADY_HANDLED,
    release: "이미 끊긴 연결이에요.",
    revokeCode: "철회할 참여 코드가 없어요.",
}

/** Asking again right away cannot help with these. */
const NO_REFRESH: ReadonlySet<MembershipErrorKind> = new Set<MembershipErrorKind>(["session", "unauthorized", "rateLimited"])

export type Settled<T> =
    | { type: "done"; value: T }
    | { type: "gone"; message: string }
    | { type: "forbidden" }
    | { type: "failed"; message: string; refresh: boolean }

/** Runs one request. A failure is reported by kind only: the error object holds the request body, code included. */
export async function settle<T>(action: MembershipAction, request: () => Promise<T>): Promise<Settled<T>> {
    try {
        return { type: "done", value: await request() }
    } catch (cause) {
        const kind = classifyMembershipError(cause)
        if (kind === "forbidden") return { type: "forbidden" }
        const gone = GONE[action]
        if (kind === "notFound" && gone) return { type: "gone", message: gone }
        const conflict = kind === "conflict" ? CONFLICTS[errorCodeOf(cause) ?? ""] : undefined
        return { type: "failed", message: conflict?.[action] ?? conflict?.any ?? membershipErrorMessage(action, kind), refresh: !NO_REFRESH.has(kind) }
    }
}

/** What the server says happened, not what was asked for. */
export function appliedMessage({ status, partnerAlias }: Membership): string {
    if (status === "PENDING") return `${partnerAlias} 트레이너에게 신청했어요. 아는 트레이너가 아니면 신청을 취소해 주세요.`
    if (status === "ACTIVE") return `${partnerAlias} 트레이너와 이미 연결돼 있어요.`
    return "신청 상태를 아래에서 확인해 주세요."
}

export function decidedMessage({ status, partnerAlias }: Membership): string {
    if (status === "ACTIVE") return `${partnerAlias} 님을 승인했어요. 회원의 기록은 회원이 따로 공유해야 볼 수 있어요.`
    if (status === "REJECTED") return `${partnerAlias} 님의 신청을 거절했어요.`
    return "신청 상태가 바뀌었어요. 아래에서 확인해 주세요."
}
