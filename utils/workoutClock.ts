import type { LastSet } from "@/utils/activeWorkout"
import { getKstToday, kstDayOf } from "@/utils/date"
import { computeDurationMin } from "@/utils/workoutSets"

/** Longer than any rest between two sets: the member stopped and came back later. */
export const LONG_BREAK_MS = 60 * 60 * 1000

/** When a workout began, how long the member was away in the middle, and its latest set. Survives a reload. */
export interface WorkoutClock {
    startedAt: number
    /** Breaks over LONG_BREAK_MS, which are not training time. */
    awayMs: number
    last: LastSet | null
}

/** The clock once a set is done. A player that was only left open before the first set has not started the workout yet. */
export function clockAfterSet(clock: WorkoutClock, key: string, doneSets: number, now: number = Date.now()): WorkoutClock {
    const last = { key, at: now }
    const gap = now - (clock.last?.at ?? clock.startedAt)
    if (gap <= LONG_BREAK_MS) return { ...clock, last }
    return doneSets === 0 ? { startedAt: now, awayMs: 0, last } : { ...clock, awayMs: clock.awayMs + gap, last }
}

/** Minutes to record. A workout that is saved hours after its last set ends with that set. */
export function workoutDurationMin(clock: WorkoutClock, now: number = Date.now()): number {
    const end = clock.last && now - clock.last.at > LONG_BREAK_MS ? clock.last.at : now
    return computeDurationMin(clock.startedAt + clock.awayMs, end)
}

/** The two days a workout past midnight can belong to, or null when it began today. */
export function workoutDayChoice(startedAt: number, now: number = Date.now()): { startDay: string; today: string } | null {
    const startDay = kstDayOf(startedAt)
    const today = getKstToday(now)
    return startDay < today ? { startDay, today } : null
}

/** The day to save. The day it began, unless the member chose today. Read when saving, not when the screen was opened. */
export function workoutDateFor(startedAt: number, saveAsToday: boolean, now: number = Date.now()): string {
    const choice = workoutDayChoice(startedAt, now)
    return choice && !saveAsToday ? choice.startDay : getKstToday(now)
}
