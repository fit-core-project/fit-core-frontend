/**
 * Days, times and permissions of the PT calendar. No React and no network. Dates and times stay Korean wall-clock
 * text ("YYYY-MM-DD", "HH:mm") and are only ever computed in UTC, so the browser's time zone has no effect.
 */
import { type Appointment, type AppointmentStatus, isTime, type PtRole, type Slot } from "./contract"

/** The most days one request may ask for, and exactly six weeks. */
export const WINDOW_DAYS = 42
export const WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"]

const DAY_MS = 86_400_000
/** Korea has no daylight saving time. */
const KST_OFFSET_MS = 9 * 3_600_000

export interface Clock {
    date: string
    time: string
}

export function kstClock(now: number = Date.now()): Clock {
    const iso = new Date(now + KST_OFFSET_MS).toISOString()
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) }
}

const dayNumber = (date: string): number => Date.parse(`${date}T00:00:00Z`) / DAY_MS
const weekdayOf = (date: string): number => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7

export const addDays = (date: string, days: number): string => new Date((dayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10)
export const mondayOf = (date: string): string => addDays(date, -weekdayOf(date))
export const lastDayOf = (windowStart: string): string => addDays(windowStart, WINDOW_DAYS - 1)
export const windowDates = (windowStart: string): string[] => Array.from({ length: WINDOW_DAYS }, (_, index) => addDays(windowStart, index))

/** The window a whole number of pages away from `windowStart` that contains `date`. */
export function windowContaining(windowStart: string, date: string): string {
    return addDays(windowStart, Math.floor((dayNumber(date) - dayNumber(windowStart)) / WINDOW_DAYS) * WINDOW_DAYS)
}

/** Keys of the ARIA date grid pattern. Null for a key the grid does not handle. */
export function moveByKey(date: string, key: string): string | null {
    switch (key) {
        case "ArrowLeft":
            return addDays(date, -1)
        case "ArrowRight":
            return addDays(date, 1)
        case "ArrowUp":
            return addDays(date, -7)
        case "ArrowDown":
            return addDays(date, 7)
        case "Home":
            return mondayOf(date)
        case "End":
            return addDays(mondayOf(date), 6)
        case "PageUp":
            return addDays(date, -WINDOW_DAYS)
        case "PageDown":
            return addDays(date, WINDOW_DAYS)
        default:
            return null
    }
}

export function dateLabel(date: string): string {
    const [year, month, day] = date.split("-").map(Number)
    return `${year}년 ${month}월 ${day}일 (${WEEKDAYS[weekdayOf(date)]})`
}

export const timeLabel = ({ startTime, endTime }: Pick<Slot, "startTime" | "endTime">): string => `${startTime}~${endTime}`
export const slotLabel = (slot: Slot): string => `${dateLabel(slot.date)} ${timeLabel(slot)}`

/** The suggested end of a session. Empty when it would pass midnight: a slot stays within one day. */
export function hourLater(time: string): string {
    const hour = Number(time.slice(0, 2)) + 1
    return isTime(time) && hour < 24 ? `${String(hour).padStart(2, "0")}${time.slice(2)}` : ""
}

const isPast = (date: string, time: string, clock: Clock): boolean => date < clock.date || (date === clock.date && time <= clock.time)

/** From its last minute on, an appointment can only get an outcome, and that happens in the PT session panel. */
export const isEnded = ({ date, endTime }: Slot, clock: Clock): boolean => isPast(date, endTime, clock)

export type SlotProblem = "incomplete" | "order" | "past" | "unchanged" | "ended"

/** Why a slot cannot be sent. `current` is the slot being moved: sending it again would only undo a confirmation. */
export function slotProblem(slot: Slot, clock: Clock, current?: Slot): SlotProblem | null {
    if (current && isEnded(current, clock)) return "ended"
    if (!isTime(slot.startTime) || !isTime(slot.endTime)) return "incomplete"
    if (slot.startTime >= slot.endTime) return "order"
    if (isPast(slot.date, slot.startTime, clock)) return "past"
    if (current && slot.date === current.date && slot.startTime === current.startTime && slot.endTime === current.endTime) return "unchanged"
    return null
}

export const isActive = ({ status }: Appointment): boolean => status === "PENDING" || status === "CONFIRMED"

export type AppointmentAction = "accept" | "decline" | "reschedule" | "cancel"

/**
 * What the screen offers. The server decides again on every request.
 * A member also may cancel a proposal, but declining is the same outcome, so only that button is shown.
 */
export function actionsFor(role: PtRole, appointment: Appointment, clock: Clock): AppointmentAction[] {
    if (!isActive(appointment) || isEnded(appointment, clock)) return []
    if (role === "TRAINER") return ["reschedule", "cancel"]
    if (appointment.status === "CONFIRMED") return ["cancel"]
    return isPast(appointment.date, appointment.startTime, clock) ? ["decline"] : ["accept", "decline"]
}

export const STATUS_LABEL: Record<AppointmentStatus, string> = {
    PENDING: "수락 대기",
    CONFIRMED: "확정",
    DECLINED: "거절됨",
    CANCELLED: "취소됨",
}

const bySlot = (a: Slot, b: Slot): number => (a.date + a.startTime).localeCompare(b.date + b.startTime)

export const appointmentsOn = (appointments: readonly Appointment[], date: string): Appointment[] =>
    appointments.filter((item) => item.date === date).sort(bySlot)

/** Active appointments that have not ended yet. */
export const upcoming = (appointments: readonly Appointment[], clock: Clock): Appointment[] =>
    appointments.filter((item) => isActive(item) && !isPast(item.date, item.endTime, clock)).sort(bySlot)

export const countOf = (appointments: readonly Appointment[], status: AppointmentStatus): number =>
    appointments.filter((item) => item.status === status).length
