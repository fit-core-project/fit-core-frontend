/** Copy and small rules of the PT part. No React and no network. */
import { dateLabel } from "@/app/coaching/coachingLogic"
import { kstClock, type SlotProblem, timeLabel } from "@/app/pt-calendar/calendar"
import type { Appointment, AppointmentStatus, Decision, Slot } from "@/app/pt-calendar/contract"
import type { Summary } from "@/app/pt-sessions/ptSessionContract"
import type { Intent } from "@/app/pt-sessions/ptSessionStore"
import { type ConfirmCopy, confirmCopy, doneMessage } from "@/app/pt-sessions/ptSessionText"
import type { LessonWrite } from "./api"

/** Without the year, like the lesson count: this screen never looks further than six weeks. */
export const slotText = (slot: Slot): string => `${dateLabel(slot.date)} ${timeLabel(slot)}`

export type Booking = { kind: "propose"; slot: Slot } | { kind: Decision; target: Appointment }

const BOOKING: Record<Booking["kind"], Omit<ConfirmCopy, "description">> = {
    propose: {
        title: "이 시간으로 제안할까요?",
        confirmLabel: "제안 보내기",
        danger: false,
        notes: ["회원이 시작 시각 전에 수락해야 확정돼요."],
    },
    accept: {
        title: "이 일정을 수락할까요?",
        confirmLabel: "일정 수락하기",
        danger: false,
        notes: ["수락하면 확정되고 트레이너에게도 확정으로 보여요."],
    },
    decline: {
        title: "이 제안을 거절할까요?",
        confirmLabel: "제안 거절하기",
        danger: true,
        notes: ["거절한 제안은 되돌릴 수 없어요."],
    },
    cancel: {
        title: "이 일정을 취소할까요?",
        confirmLabel: "일정 취소하기",
        danger: true,
        notes: ["두 사람 모두에게 취소된 일정으로 보여요.", "취소하면 되돌릴 수 없어요."],
    },
}

export const bookingCopy = (booking: Booking, partner: string): ConfirmCopy => ({
    ...BOOKING[booking.kind],
    description: `${partner} · ${slotText("slot" in booking ? booking.slot : booking.target)}`,
})

export const BOOKED: Record<AppointmentStatus, string> = {
    PENDING: "제안을 보냈어요. 회원이 수락하면 확정돼요.",
    CONFIRMED: "일정을 확정했어요.",
    DECLINED: "제안을 거절했어요.",
    CANCELLED: "일정을 취소했어요.",
}

export const BOOKING_UNKNOWN =
    "응답을 확인하지 못했어요. 이미 처리됐을 수 있으니 아래 일정에서 상태를 먼저 확인해 주세요."

export const PROBLEM: Partial<Record<SlotProblem, string>> = {
    incomplete: "시작과 종료 시각을 넣어 주세요.",
    order: "종료 시각은 같은 날의 시작 시각보다 늦어야 해요.",
    past: "이미 지난 시간이에요. 지금보다 늦은 시간을 골라 주세요.",
}

/** The app's notes promise a deduction from any remainder and a correction screen. Neither holds here. */
function outcomeNotes(completed: boolean, remaining: number | null): string[] {
    const final = "이 화면에서는 기록을 되돌릴 수 없어요."
    if (!completed) return ["잔여 횟수는 차감하지 않아요.", final]
    if (remaining === null) return ["등록된 횟수가 없어 차감 없이 완료 기록만 남아요.", final]
    if (remaining === 0) return ["잔여 횟수가 없어 처리되지 않을 수 있어요. 먼저 횟수를 연장해 주세요.", final]
    return [`잔여 ${remaining}회에서 1회 차감해요.`, "수업이 끝난 뒤에 처음 등록한 횟수라면 차감하지 않아요.", final]
}

export function lessonCopy(intent: Intent, { version, remaining }: Summary): ConfirmCopy {
    const copy = confirmCopy({ intent, version, remaining, error: null })
    if (intent.kind !== "OUTCOME") return copy
    return { ...copy, notes: outcomeNotes(intent.outcome === "COMPLETED", remaining) }
}

/** The remainder is the server's own answer to this write, so it also tells when nothing was deducted. */
export const lessonDone = (write: LessonWrite, { remaining }: Summary): string =>
    `${doneMessage(write)} ${remaining === null ? "등록된 횟수는 없어요." : `지금 잔여는 ${remaining}회예요.`}`

const MINUTE_MS = 60_000

/**
 * A lesson can be settled only after it ended, so a test needs one that ends soon: five minutes to accept it, then
 * one minute long. A slot stays within one day, so just before midnight it moves on by one minute.
 */
export function soonSlot(now: number = Date.now()): Slot {
    const at = (minutes: number) => kstClock(now + minutes * MINUTE_MS)
    const lead = at(5).date === at(6).date ? 5 : 6
    const start = at(lead)
    return { date: start.date, startTime: start.time, endTime: at(lead + 1).time }
}
