import workoutApiClient, { type WorkoutSaveRequest } from "@/lib/api/workout/workoutApiClient"
import type { WorkoutSessionResponse } from "@/types/project"

const PAGE_SIZE = 50
const MAX_PAGES = 20

const dayOf = (value: string | Date): string => String(value).slice(0, 10)
const slot = (set: { exerciseOrder: number; setIndex: number }): string => `${set.exerciseOrder}/${set.setIndex}`
const isSameWeight = (a: number | null, b: number | null): boolean => Math.abs((a ?? 0) - (b ?? 0)) < 0.01

/** Same day, routine, length and every set. Anything less could throw away a workout that was never saved. */
export function isSameWorkout(payload: WorkoutSaveRequest, session: WorkoutSessionResponse): boolean {
    if (dayOf(session.workoutDate) !== payload.workoutDate || session.durationMin !== payload.durationMin) return false
    if (session.sourceRoutineFinalId && payload.sourceRoutineFinalId && session.sourceRoutineFinalId !== payload.sourceRoutineFinalId) return false
    if (!Array.isArray(session.sets) || session.sets.length !== payload.sets.length) return false
    const saved = new Map(session.sets.map((set) => [slot(set), set]))
    return payload.sets.every((set) => {
        const other = saved.get(slot(set))
        return other !== undefined && other.exerciseId === set.exerciseId && other.reps === set.reps && isSameWeight(other.weightKg, set.weightKg)
    })
}

/**
 * Whether the server already has this workout. POST /api/workouts has no idempotency key, and the backup on the device
 * is written before the request, so it does not tell whether an earlier attempt arrived. Ask before every resend.
 * Throws when the records cannot be read: then nobody knows, and nothing may be sent.
 */
export async function isWorkoutSaved(payload: WorkoutSaveRequest): Promise<boolean> {
    for (let page = 0; page < MAX_PAGES; page++) {
        const found = await workoutApiClient.getRecent(page, PAGE_SIZE)
        if (!Array.isArray(found?.content)) throw new Error("[Runtime Guard] recent workouts answer has no content")
        if (found.content.some((session) => isSameWorkout(payload, session))) return true
        // Newest first: a page of only older days ends the search.
        if (found.last || found.content.every((session) => dayOf(session.workoutDate) < payload.workoutDate)) return false
    }
    throw new Error("Too many recent workouts to check")
}
