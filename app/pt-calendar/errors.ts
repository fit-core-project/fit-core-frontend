import { classifyTrainerError, type TrainerErrorKind, trainerErrorMessage } from "@/app/trainer/errors"
import { httpStatusOf } from "@/utils/activeWorkout"
import type { AppointmentAction } from "./calendar"

/** "busy": the server was handling another request and did nothing with this one. The data itself is not in conflict. */
export type PtErrorKind = TrainerErrorKind | "conflict" | "busy"

/** Sent with a 409 by appointments (V24) and by the lesson count (V25). */
const BUSY_CODE = "TRAINER_PT_BUSY"

/** The shared classifier has no 409 and would report it as a connection failure. */
export function classifyPtError(error: unknown): PtErrorKind {
    if (httpStatusOf(error) !== 409) return classifyTrainerError(error)
    const { response } = error as { response?: { data?: { code?: unknown } | null } }
    return response?.data?.code === BUSY_CODE ? "busy" : "conflict"
}

const LOST_KINDS: ReadonlySet<PtErrorKind> = new Set<PtErrorKind>(["forbidden", "notFound", "session", "unauthorized"])

/** Access is gone, so whatever is on screen must go too. */
export const isAccessLost = (kind: PtErrorKind): boolean => LOST_KINDS.has(kind)

/** The server may have carried the request out: a timeout, a 5xx or an unreadable answer. */
export const isOutcomeUnknown = (kind: PtErrorKind): boolean => kind === "unavailable" || kind === "malformed"

export function lostMessage(kind: PtErrorKind): string {
    // 403 and 404 mean the same here. Which of the two it was says something about the other person.
    return kind === "session" || kind === "unauthorized"
        ? trainerErrorMessage("load", kind)
        : "연결이 끝났거나 이용 권한이 바뀌었을 수 있어요. 지금 연결을 다시 확인해 주세요."
}

export function loadErrorMessage(kind: PtErrorKind): string {
    if (kind === "busy") return "지금 다른 요청을 처리하고 있어요. 잠시 뒤 다시 시도해 주세요."
    return trainerErrorMessage("load", kind === "conflict" ? "unavailable" : kind)
}

export type WriteKind = "propose" | AppointmentAction

const CHANGED = "그 사이 일정이 바뀌었어요. 최신 내용을 확인한 뒤 다시 골라 주세요."
/** The server does not say whose booking is in the way, and neither does this. */
const CONFLICT: Record<WriteKind, string> = {
    propose: "이 시간에는 예약할 수 없어요. 다른 시간을 골라 주세요.",
    reschedule: "그 사이 일정이 바뀌었거나 이 시간에는 예약할 수 없어요. 최신 내용을 확인한 뒤 다른 시간을 골라 주세요.",
    accept: CHANGED,
    decline: CHANGED,
    cancel: CHANGED,
}

export const CHANGED_MESSAGE = CHANGED
export const BUSY_MESSAGE = "지금 다른 요청을 처리하고 있어서 이번 요청은 처리하지 않았어요. 최신 내용을 확인한 뒤 다시 시도해 주세요."
export const TOO_LATE_MESSAGE = "그 사이 시작 시각이 지나서 보내지 않았어요."
export const ENDED_MESSAGE = "이미 끝난 일정이라 바꾸거나 취소할 수 없어요."

export function writeErrorMessage(action: WriteKind, kind: PtErrorKind): string {
    if (kind === "conflict") return CONFLICT[action]
    if (kind === "busy") return BUSY_MESSAGE
    if (isOutcomeUnknown(kind)) return "응답을 확인하지 못했어요. 이미 처리됐을 수 있으니 달력에서 상태를 먼저 확인해 주세요."
    if (kind === "badRequest") return "처리하지 못했어요. 날짜와 시간을 다시 확인해 주세요."
    return trainerErrorMessage("load", kind)
}
