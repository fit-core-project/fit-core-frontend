/** Korean copy and small rules of the PT session screens. No React and no network. */
import { dateLabel } from "@/app/coaching/coachingLogic"
import { trainerErrorMessage } from "@/app/trainer/errors"
import type { MembershipErrorKind } from "@/app/trainer/members/membersModel"
import type { Appointment, ReversalReason, SessionEvent, SessionWrite, Summary } from "./ptSessionContract"
import type { Confirmation } from "./ptSessionStore"

/** Typing guard only; the contract asks for a positive integer. */
export const MAX_QUANTITY = 999
export const isValidQuantity = (value: number): boolean => Number.isInteger(value) && value >= 1 && value <= MAX_QUANTITY

export function parseQuantity(text: string): number | null {
    const digits = text.trim()
    return /^\d{1,3}$/.test(digits) && isValidQuantity(Number(digits)) ? Number(digits) : null
}

/** KST wall clock from the server, shown as it is. No browser time zone is involved. */
export const lessonLabel = ({ date, startTime, endTime }: Appointment): string => `${dateLabel(date)} ${startTime}~${endTime}`

export const lessonCount = (value: number | null): string => (value === null ? "미등록" : `${value}회`)

/** Most urgent first. Text, not color, carries the meaning. */
export function sessionAlerts({ unprocessedCount, remaining, nextAppointment }: Summary): string[] {
    const alerts: string[] = []
    if (unprocessedCount > 0) alerts.push(`미처리 수업 ${unprocessedCount}건`)
    if (remaining === null) alerts.push("횟수 미등록")
    else if (remaining === 0) alerts.push("잔여 횟수 소진")
    else if (remaining <= 2) alerts.push(`잔여 ${remaining}회 남음`)
    if (nextAppointment === null) alerts.push("다음 예약 없음")
    return alerts
}

export const REVERSAL_REASONS: { value: ReversalReason; label: string }[] = [
    { value: "ENTRY_ERROR", label: "입력 실수" },
    { value: "WRONG_OUTCOME", label: "결과를 잘못 고름" },
    { value: "DUPLICATE", label: "중복 기록" },
]

/** Why an event cannot be reversed, or null when it can. */
export function reversalBlock(event: SessionEvent, events: readonly SessionEvent[], remaining: number | null): "final" | "used" | null {
    if (event.kind === "REVERSAL" || events.some((other) => other.reversesId === event.id)) return "final"
    return event.kind === "GRANT" && event.quantity > (remaining ?? 0) ? "used" : null
}

/** With seconds: an event carries no lesson date, so its own time is all that tells two similar records apart. */
const KST_DATE_TIME = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
})

const KIND_LABEL: Record<SessionEvent["kind"], string> = { GRANT: "횟수 등록", COMPLETED: "완료", NO_SHOW: "불참", REVERSAL: "정정" }

export function eventDetail(event: SessionEvent): { label: string; when: string; detail: string } {
    const deducted = Math.abs(event.deducted)
    const parts: Record<SessionEvent["kind"], string[]> = {
        GRANT: [`${event.quantity}회 추가`],
        COMPLETED: [`수업 ${event.quantity}회`, deducted > 0 ? `${deducted}회 차감` : "차감 없음"],
        NO_SHOW: [`수업 ${event.quantity}회`, deducted > 0 ? `${deducted}회 차감` : "차감 없음"],
        REVERSAL: [
            `기록 ${Math.abs(event.quantity)}회 취소`,
            ...(deducted > 0 ? [`차감 ${deducted}회 되돌림`] : []),
            // A code this build does not know could be free text, so it is not shown.
            REVERSAL_REASONS.find(({ value }) => value === event.reason)?.label ?? "사유 확인 불가",
        ],
    }
    return { label: KIND_LABEL[event.kind], when: KST_DATE_TIME.format(new Date(event.createdAt)), detail: parts[event.kind].join(" · ") }
}

export interface ConfirmCopy {
    title: string
    description: string
    confirmLabel: string
    danger: boolean
    notes: string[]
}

export function confirmCopy({ intent, remaining }: Confirmation): ConfirmCopy {
    if (intent.kind === "GRANT") {
        return {
            title: `${intent.quantity}회를 ${remaining === null ? "등록" : "연장"}할까요?`,
            description: `현재 잔여 ${lessonCount(remaining)}`,
            confirmLabel: `${intent.quantity}회 ${remaining === null ? "등록" : "연장"}하기`,
            danger: false,
            notes: ["이전 수업 기록은 그대로 남아요.", "이미 완료한 수업은 소급해서 차감하지 않아요."],
        }
    }
    if (intent.kind === "REVERSAL") {
        const { kind, quantity, deducted } = intent.event
        const { label, when, detail } = eventDetail(intent.event)
        const effect =
            kind === "GRANT" ? `등록한 ${quantity}회가 잔여에서 빠져요.` : deducted > 0 ? `차감한 ${deducted}회가 잔여로 돌아가요.` : "잔여 횟수는 그대로예요."
        return {
            title: "이 기록을 정정할까요?",
            description: `${label} · ${detail} · ${when} 기록`,
            confirmLabel: "기록 정정하기",
            danger: true,
            notes: [effect, "기존 기록을 지우지 않고, 반대로 상쇄하는 기록을 남겨요."],
        }
    }
    const completed = intent.outcome === "COMPLETED"
    const deduction =
        remaining === null
            ? "등록된 횟수가 없어 차감 없이 완료 기록만 남아요. 나중에 등록해도 소급 차감하지 않아요."
            : remaining === 0
              ? "잔여 횟수가 없어 처리되지 않을 수 있어요. 먼저 횟수를 연장해 주세요."
              : `잔여 ${remaining}회에서 1회 차감해요.`
    return {
        title: completed ? "수업을 완료로 기록할까요?" : "회원 불참으로 기록할까요?",
        description: lessonLabel(intent.appointment),
        confirmLabel: completed ? "완료로 기록하기" : "불참으로 기록하기",
        danger: !completed,
        notes: [completed ? deduction : "잔여 횟수는 차감하지 않아요.", "잘못 기록하면 수업 기록에서 정정할 수 있어요."],
    }
}

export function describeWrite(write: SessionWrite): string {
    if (write.kind === "GRANT") return `횟수 ${write.body.quantity}회 등록`
    if (write.kind === "REVERSAL") return "기록 정정"
    return write.body.outcome === "COMPLETED" ? "수업 완료 기록" : "회원 불참 기록"
}

export const doneMessage = (write: SessionWrite): string => `${describeWrite(write)}을 마쳤어요.`

export const CHANGED_WHILE_CONFIRMING = "확인하는 동안 내역이 바뀌어 보내지 않았어요. 최신 내용을 보고 다시 진행해 주세요."

/** The write may or may not have been applied. A 401 or 429 on the check is an answer, but not about the write. */
export function unsettledMessage(kind: MembershipErrorKind): string {
    if (kind === "rateLimited" || kind === "unauthorized") {
        return `${trainerErrorMessage("load", kind)} 앞서 보낸 요청의 결과는 아직 확인하지 못했어요.`
    }
    return "응답을 받지 못했어요. 이미 처리됐을 수 있으니 아래에서 결과를 먼저 확인해 주세요."
}

/** A refused replay does not prove that the first, unanswered attempt failed. */
export function refusedMessage(kind: MembershipErrorKind, replay: boolean): string {
    if (replay) return "같은 요청이 받아들여지지 않았어요. 이미 처리됐는지 최신 횟수와 수업 기록에서 먼저 확인해 주세요."
    if (kind === "conflict") return "그 사이 상태가 바뀌었거나 잔여 횟수가 부족해 처리하지 않았어요. 최신 횟수와 기록을 확인해 주세요."
    return trainerErrorMessage("load", kind)
}
