/**
 * What the member typed, and the request the app already sends for it. Fields stay text until they are saved, start
 * empty except for the day, and are checked against the limits of the server.
 */
import type { WorkoutSaveRequest } from "@/lib/api/workout/workoutApiClient"
import type { DietLogRequest } from "@/types/project"
import { resolveDietKcal } from "@/utils/dietKcal"
import { DIET_LIMITS, type MealType } from "@/utils/quicklogDraft"
import { MAX_DURATION_MIN, MAX_REPS, MAX_WEIGHT_KG, MIN_REPS } from "@/utils/workoutSets"
import type { CatalogExercise } from "./parse"

const MAX_SETS = 20
const MAX_REST_SEC = 600

export interface WorkoutDraft {
    date: string
    exercise: CatalogExercise | null
    sets: string
    reps: string
    weightKg: string
    restSec: string
    minutes: string
}

export interface MealDraft {
    date: string
    foodName: string
    mealType: MealType | null
    amountG: string
    kcal: string
    carbsG: string
    proteinG: string
    fatG: string
}

export const newWorkout = (date: string): WorkoutDraft => ({
    date,
    exercise: null,
    sets: "",
    reps: "",
    weightKg: "",
    restSec: "",
    minutes: "",
})

export const newMeal = (date: string): MealDraft => ({
    date,
    foodName: "",
    mealType: null,
    amountG: "",
    kcal: "",
    carbsG: "",
    proteinG: "",
    fatG: "",
})

export type Problems<T> = Partial<Record<keyof T, string>>

/** `body` is null as long as there is a problem, so nothing unchecked can be sent. */
export interface Checked<T, B> {
    problems: Problems<T>
    body: B | null
}

/** As many decimals as the server keeps. More would be rounded, and the preview would not show what was typed. */
const pattern = (decimals: number) => (decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(?:\\.\\d{1,${decimals}})?$`))

/** Blank is null. Anything but a plain number within the limits is undefined. */
function read(typed: string, min: number, max: number, decimals = 0): number | null | undefined {
    const text = typed.trim()
    if (text === "") return null
    if (!pattern(decimals).test(text)) return undefined
    const value = Number(text)
    return value >= min && value <= max ? value : undefined
}

/** The picker of the browser limits the day, but a typed one gets past it, and the server does not check it. */
function dayProblem(date: string, today: string): string | undefined {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "날짜를 골라 주세요."
    return date > today ? "오늘 이후 날짜는 저장할 수 없어요." : undefined
}

const between = (min: number, max: number) => `${min}부터 ${max.toLocaleString()}까지 숫자로 입력해 주세요.`
const upTo = (max: number, decimals: number) =>
    `${max.toLocaleString()}까지, 소수점 아래 ${decimals}자리까지 입력할 수 있어요.`

/** Drops the fields without a problem, so an empty object means that there is none. */
function only<T>(found: Problems<T>): Problems<T> {
    return Object.fromEntries(Object.entries(found).filter(([, text]) => text !== undefined)) as Problems<T>
}

/** The weight screen checks what was typed the same way. */
export { between, only, read, upTo }

export function checkWorkout(draft: WorkoutDraft, today: string): Checked<WorkoutDraft, WorkoutSaveRequest> {
    const { date, exercise } = draft
    const sets = read(draft.sets, 1, MAX_SETS)
    const reps = read(draft.reps, MIN_REPS, MAX_REPS)
    const minutes = read(draft.minutes, 1, MAX_DURATION_MIN)
    const weightKg = read(draft.weightKg, 0.01, MAX_WEIGHT_KG, 2)
    const restSec = read(draft.restSec, 0, MAX_REST_SEC)
    const problems = only<WorkoutDraft>({
        date: dayProblem(date, today),
        exercise: exercise ? undefined : "운동을 검색해서 골라 주세요.",
        sets: sets ? undefined : between(1, MAX_SETS),
        reps: reps ? undefined : between(MIN_REPS, MAX_REPS),
        minutes: minutes ? undefined : between(1, MAX_DURATION_MIN),
        weightKg: weightKg === undefined ? `0보다 크고 ${upTo(MAX_WEIGHT_KG, 2)} 맨몸이면 비워 두세요.` : undefined,
        restSec: restSec === undefined ? between(0, MAX_REST_SEC) : undefined,
    })
    if (Object.keys(problems).length > 0 || !exercise || !sets || !reps || !minutes) return { problems, body: null }
    return {
        problems,
        body: {
            workoutDate: date,
            splitLabel: exercise.name.slice(0, 64),
            sourceRoutineFinalId: null,
            // There was no plan to compare with, so the time spent is also the time there was.
            timeAvailableMin: minutes,
            durationMin: minutes,
            readinessLevel: "normal",
            currentPainAreas: [],
            currentDoms: [],
            unavailableEquipment: [],
            sets: Array.from({ length: sets }, (_, index) => ({
                exerciseOrder: 1,
                // The catalog number. The trainer sees the name behind it, and only a generic one without it.
                exerciseId: exercise.id,
                exerciseNameSnapshot: exercise.name.slice(0, 128),
                setIndex: index + 1,
                setType: "working",
                trackingMode: "weightReps",
                weightKg: weightKg ?? null,
                reps,
                rir: null,
                rpe: null,
                isFailure: false,
                // Like the workout player: 0 when no rest was given.
                restSec: restSec ?? 0,
            })),
        },
    }
}

export function checkMeal(draft: MealDraft, today: string): Checked<MealDraft, DietLogRequest> {
    const foodName = draft.foodName.trim()
    const kcal = read(draft.kcal, 0, DIET_LIMITS.kcal)
    const amountG = read(draft.amountG, 0, DIET_LIMITS.amountG, 1)
    const macro = (typed: string) => read(typed, 0, DIET_LIMITS.macroG, 1)
    const [carbsG, proteinG, fatG] = [macro(draft.carbsG), macro(draft.proteinG), macro(draft.fatG)]
    const macroProblem = (value: number | null | undefined) =>
        value === undefined ? upTo(DIET_LIMITS.macroG, 1) : undefined
    const nothing = resolveDietKcal({ source: "manual", kcal, carbsG, proteinG, fatG }) === null

    const problems = only<MealDraft>({
        date: dayProblem(draft.date, today),
        foodName: foodName === "" ? "음식 이름을 입력해 주세요." : foodName.length > 255 ? "255자까지 입력할 수 있어요." : undefined,
        amountG: amountG === undefined ? upTo(DIET_LIMITS.amountG, 1) : undefined,
        kcal:
            kcal === undefined
                ? between(0, DIET_LIMITS.kcal)
                : nothing
                  ? "칼로리나 탄수화물·단백질·지방 중 하나는 입력해 주세요."
                  : undefined,
        carbsG: macroProblem(carbsG),
        proteinG: macroProblem(proteinG),
        fatG: macroProblem(fatG),
    })
    if (Object.keys(problems).length > 0) return { problems, body: null }
    return {
        problems,
        body: {
            logDate: draft.date,
            mealType: draft.mealType,
            loggedAt: null,
            foodName,
            amountG,
            amountRaw: null,
            kcal,
            proteinG,
            carbsG,
            fatG,
            source: "manual",
        },
    }
}
