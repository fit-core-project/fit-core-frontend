/** Pure helpers for the coaching screens. No React and no network, so they are unit-testable. */
import type { CoachingComment, CoachingSchedule, ScheduleStatus } from "@/app/coaching/coachingTypes"
import { pressedHash } from "@/lib/careNavigation"

/** Off unless the build sets exactly "true". The server has its own flag and stays the real gate. */
export function isCoachingEnabled(flag: string | undefined = process.env.NEXT_PUBLIC_TRAINER_ENABLED): boolean {
    return flag === "true"
}

const UUID = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"
const THREAD_HASH = new RegExp(`^#thread=(${UUID})\\.(${UUID})$`)

/** Identifiers go after "#", which browsers do not send, so they never reach the web server log. */
export function coachingThreadHref(linkId: string, shareId: string): string {
    return `/coaching#thread=${linkId}.${shareId}`
}

export function parseThreadHash(hash: string): { linkId: string; shareId: string } | null {
    const match = THREAD_HASH.exec(pressedHash(hash))
    return match ? { linkId: match[1], shareId: match[2] } : null
}

export interface PendingRequest {
    requestId: string
    fingerprint: string
}

export function newRequestId(source: Pick<Crypto, "getRandomValues"> & { randomUUID?: () => string } = globalThis.crypto): string {
    if (typeof source.randomUUID === "function") return source.randomUUID()
    // randomUUID needs a secure context; plain-http LAN testing does not have one.
    const bytes = source.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-")
}

/** Retrying the same content reuses its id, so a lost response cannot create a second comment or proposal. */
export function requestFor(previous: PendingRequest | null, fingerprint: string, createId: () => string = newRequestId): PendingRequest {
    return previous?.fingerprint === fingerprint ? previous : { requestId: createId(), fingerprint }
}

export const MAX_COMMENT_LENGTH = 500

export function groupComments(comments: CoachingComment[]): { root: CoachingComment; replies: CoachingComment[] }[] {
    return comments
        .filter((comment) => comment.parentId === null)
        .map((root) => ({ root, replies: comments.filter((comment) => comment.parentId === root.commentId) }))
}

export function addDays(ymd: string, days: number): string {
    const date = new Date(`${ymd}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + days)
    return date.toISOString().slice(0, 10)
}

/** Four Monday-first weeks starting with the current one; past days are shown but cannot be picked. */
export function planningDays(today: string): { date: string; selectable: boolean }[] {
    const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7
    const monday = addDays(today, -weekday)
    return Array.from({ length: 28 }, (_, index) => {
        const date = addDays(monday, index)
        return { date, selectable: date >= today }
    })
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"]

export function dateLabel(ymd: string): string {
    const [, month, day] = ymd.split("-").map(Number)
    return `${month}월 ${day}일 (${WEEKDAYS[new Date(`${ymd}T00:00:00Z`).getUTCDay()]})`
}

export function timeLabel(iso: string): string {
    return new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    }).format(new Date(iso))
}

/** What accepting would change compared with the schedule that is in force now. */
export function scheduleChange(current: string[], proposed: string[]): { added: string[]; removed: string[]; kept: string[] } {
    return {
        added: proposed.filter((date) => !current.includes(date)),
        removed: current.filter((date) => !proposed.includes(date)),
        kept: proposed.filter((date) => current.includes(date)),
    }
}

export function findSchedule(schedules: CoachingSchedule[], copyId: string, status: ScheduleStatus): CoachingSchedule | null {
    return schedules.find((schedule) => schedule.copyId === copyId && schedule.status === status) ?? null
}

export const SCHEDULE_STATUS_LABEL: Record<ScheduleStatus, string> = {
    PROPOSED: "수락 대기",
    ACCEPTED: "진행 중",
    DECLINED: "거절됨",
    WITHDRAWN: "제안 취소됨",
    SUPERSEDED: "변경됨",
    CANCELLED: "중단됨",
}

const NOTICE_LABEL: Record<string, string> = {
    COMMENT: "공유한 항목에 새 코멘트가 있어요",
    SCHEDULE_PROPOSED: "새 일정 제안이 있어요",
    SCHEDULE_ACCEPTED: "회원이 일정을 수락했어요",
    SCHEDULE_DECLINED: "회원이 일정 제안을 거절했어요",
    SCHEDULE_WITHDRAWN: "트레이너가 일정 제안을 취소했어요",
    SCHEDULE_CANCELLED: "회원이 일정을 중단했어요",
}

export function noticeLabel(kind: string): string {
    return NOTICE_LABEL[kind] ?? "새 알림이 있어요"
}

export function percentLabel(rate: number | null): string {
    return rate === null ? "아직 없음" : `${Math.round(rate * 100)}%`
}

export function scoreLabel(value: number | null): string {
    return value === null ? "기록 없음" : `${value.toFixed(1)} / 5`
}

export function statusOf(error: unknown): number | null {
    const status = (error as { response?: { status?: unknown } } | null)?.response?.status
    return typeof status === "number" ? status : null
}

/** 403/404 mean access ended: whatever is on screen must be dropped, not kept as stale content. */
export function isAccessLost(error: unknown): boolean {
    const status = statusOf(error)
    return status === 403 || status === 404
}

export function coachingErrorMessage(error: unknown): string {
    switch (statusOf(error)) {
        case 400:
            return "입력한 내용을 다시 확인해 주세요."
        case 401:
            return "로그인이 만료됐어요. 다시 로그인해 주세요."
        case 403:
        case 404:
            return "지금은 볼 수 없어요. 연결이나 공유가 끝났을 수 있어요."
        case 409:
            return "지금 상태에서는 처리할 수 없어요. 최신 내용을 확인한 뒤 다시 시도해 주세요."
        case 429:
            return "요청이 너무 많아요. 잠시 후 다시 시도해 주세요."
        default:
            return "연결하지 못했어요. 네트워크를 확인하고 다시 시도해 주세요."
    }
}
