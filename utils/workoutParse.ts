/** Answer of POST /api/ai/parse-log (snake_case, AI contract). Only read here: nothing of it is saved. */

export interface ParsedWorkout {
    name: string
    /** Null: the member did not write it. */
    sets: number | null
    weightKg: number | null
    reps: number | null
}

export interface ParsedWorkoutLog {
    workouts: ParsedWorkout[]
    /** The sentence named food as well. It is analysed on the food screen, not here. */
    hasDiet: boolean
    /** The AI did not answer and the server used its substitute. Shown, never hidden. */
    fallback: boolean
}

/** Names the field, never the value. */
function unreadable(field: string): never {
    throw new Error(`[Runtime Guard] parse-log answer: ${field}`)
}

function record(value: unknown, field: string): Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : unreadable(field)
}

/** The bounds are the server's own (nlp_engine.py): counts above 0, a load from 0 to below 10000. */
function number(value: unknown, field: string, isValid: (value: number) => boolean): number | null {
    if (value === null || value === undefined) return null
    return typeof value === "number" && Number.isFinite(value) && isValid(value) ? value : unreadable(field)
}

const isCount = (value: number) => Number.isInteger(value) && value > 0
const isLoad = (value: number) => value >= 0 && value < 10_000

/**
 * One broken record makes the whole answer unreadable: leaving it out would look like a complete result.
 *
 * `overall_summary` is not passed on. The server words it as "기록했습니다" or "기록을 저장했어요", and nothing was saved.
 */
export function parseWorkoutLog(data: unknown): ParsedWorkoutLog {
    const answer = record(data, "body")
    if (!Array.isArray(answer.workout_logs)) unreadable("workout_logs")
    return {
        workouts: (answer.workout_logs as unknown[]).map((value) => {
            const item = record(value, "workout_logs[]")
            const name = typeof item.exercise_name === "string" ? item.exercise_name.trim() : ""
            return {
                name: name || unreadable("exercise_name"),
                sets: number(item.sets, "sets", isCount),
                weightKg: number(item.weight_kg, "weight_kg", isLoad),
                reps: number(item.reps, "reps", isCount),
            }
        }),
        hasDiet: Array.isArray(answer.diet_logs) && answer.diet_logs.length > 0,
        fallback: answer.status === "fallback",
    }
}
