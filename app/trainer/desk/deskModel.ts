/** Wording and small rules of the desk screens. No React and no network. */
import { httpStatusOf } from "@/utils/activeWorkout"
import { classifyTrainerError, errorCodeOf, type TrainerErrorKind, trainerErrorMessage } from "../errors"
import type { DeskGroup, DeskLesson, DeskMember, Delivery, SeriesDate, SeriesDay } from "./deskApi"

/**
 * "unsupported": this server has no desk, or its lessons are off. A 404 of the desk itself always carries DESK_NOT_FOUND, so
 * one without it is a missing path. "busy": nothing was stored, and the same request may be sent again.
 */
export type DeskErrorKind = TrainerErrorKind | "unsupported" | "conflict" | "taken" | "limit" | "busy" | "reused"

const BY_CODE: Partial<Record<string, DeskErrorKind>> = {
    DESK_SERIES_CONFLICT: "taken",
    DESK_LIMIT: "limit",
    DESK_BUSY: "busy",
    DESK_REQUEST_REUSED: "reused",
    DESK_PT_UNAVAILABLE: "unsupported",
}

export function classifyDeskError(error: unknown): DeskErrorKind {
    const known = BY_CODE[errorCodeOf(error) ?? ""]
    if (known) return known
    const status = httpStatusOf(error)
    if (status === 409) return "conflict"
    if (status === 405 || status === 501 || (status === 404 && errorCodeOf(error) !== "DESK_NOT_FOUND")) return "unsupported"
    return classifyTrainerError(error)
}

/** The server may have carried it out: a timeout, a 5xx or an unreadable answer. */
export const isUnknown = (kind: DeskErrorKind): boolean => kind === "unavailable" || kind === "malformed"

/** Sending the very same request again is safe and is the way to find out. */
export const keepsRequest = (kind: DeskErrorKind): boolean => isUnknown(kind) || ["busy", "rateLimited", "unauthorized"].includes(kind)

export function deskErrorMessage(kind: DeskErrorKind): string {
    switch (kind) {
        case "unsupported":
            return "지금 서버에서는 이 기능을 쓸 수 없어요."
        case "conflict":
        case "reused":
            return "그 사이 내용이 바뀌었어요. 최신 내용을 확인한 뒤 다시 해 주세요."
        case "taken":
            return "그 사이 겹치는 일정이 생겨 하나도 잡지 않았어요. 날짜를 다시 확인해 주세요."
        case "limit":
            return "보관할 수 있는 개수를 넘었어요. 오래된 것을 정리한 뒤 다시 해 주세요."
        case "busy":
            return "지금 다른 요청을 처리하고 있어 저장하지 않았어요. 잠시 뒤 다시 눌러 주세요."
        case "notFound":
            return "연결이 끝났거나 이미 없어진 내용이에요."
        case "unavailable":
        case "malformed":
            return "응답을 확인하지 못했어요. 다시 눌러도 두 번 처리되지 않아요."
        default:
            return trainerErrorMessage("load", kind)
    }
}

/** Names repeat, so the day of the application tells two members apart. */
export const memberLabel = ({ name, sameName, appliedOn }: DeskMember): string => {
    if (!sameName) return name
    const [, month, day] = appliedOn.split("-").map(Number)
    return `${name} (${month}월 ${day}일 신청)`
}

export const labelsOf = (members: readonly DeskMember[]): Map<string, string> => new Map(members.map((member) => [member.linkId, memberLabel(member)]))

const byTime = (a: DeskLesson, b: DeskLesson): number => (a.date + a.startTime).localeCompare(b.date + b.startTime)

export const lessonsOn = (lessons: readonly DeskLesson[], date: string): DeskLesson[] => lessons.filter((lesson) => lesson.date === date).sort(byTime)

export const lessonStatus = ({ status, expired, outcome }: Pick<DeskLesson, "status" | "expired" | "outcome">): string => {
    if (outcome === "COMPLETED") return "완료"
    if (outcome === "NO_SHOW") return "불참"
    if (status === "CONFIRMED") return "확정"
    return expired ? "수락 없이 지남" : "수락 대기"
}

/** Unknown stays unknown: "확인 못함" is never shown as 0. */
export const groupCount = (group: DeskGroup | null): string => (group === null ? "확인 안 됨" : `${group.count}건`)

export const DELIVERY_LABEL: Record<Delivery["status"], string> = {
    PENDING: "회원 확인 전",
    ACCEPTED: "회원이 저장함",
    DECLINED: "회원이 거절함",
    WITHDRAWN: "보내기 취소함",
}

export const DAY_LABEL: Record<SeriesDay, string> = { MON: "월", TUE: "화", WED: "수", THU: "목", FRI: "금", SAT: "토", SUN: "일" }

export const conflictLabel = ({ conflict }: SeriesDate): string | null =>
    conflict === "OVERLAP" ? "이미 일정이 있음" : conflict === "PAST" ? "지난 시간" : null

export const SERIES_MAX_WEEKS = 12
export const SERIES_MAX_LESSONS = 36
