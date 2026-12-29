/** Rules and Korean copy of one member's records. No React and no network. Nothing here is estimated. */
import { coachingThreadHref, dateLabel, parseThreadHash } from "@/app/coaching/coachingLogic"
import { addDays } from "@/app/pt-calendar/calendar"
import { mealLabel } from "@/utils/displayLabels"
import { isLoadUnit, withLoadUnit } from "@/utils/loadUnit"
import { formatKg } from "../../weight/weightModel"
import {
    type Attention,
    type Care,
    CARE_DAYS,
    type CareDays,
    type CareDietDay,
    type CareExercise,
    type CareFood,
    type CareMember,
    type CareSet,
    type CareSlot,
    type CareWorkout,
    isDay,
} from "./careContract"

/* The address: whom, how long, what and which day. Never a name or a record. */

export const CARE_PATH = "/trainer/members/care"
const DEFAULT_DAYS: CareDays = 28

export const SHOWS = ["all", "workout", "diet"] as const
export type Show = (typeof SHOWS)[number]
export const SHOW_LABEL: Record<Show, string> = { all: "전체", workout: "운동", diet: "식단" }

export interface CareView {
    linkId: string | null
    days: CareDays
    show: Show
    date: string | null
}

export function readView(params: Pick<URLSearchParams, "get">): CareView {
    const linkId = params.get("linkId")?.trim() ?? ""
    const date = params.get("date")
    return {
        // Dots alone would climb out of the request path.
        linkId: linkId === "" || /^\.+$/.test(linkId) ? null : linkId,
        days: CARE_DAYS.find((days) => String(days) === params.get("days")) ?? DEFAULT_DAYS,
        show: SHOWS.find((show) => show === params.get("show")) ?? "all",
        date: isDay(date) ? date : null,
    }
}

/** Every other trainer screen takes the member the same way. */
export const withLink = (path: string, linkId: string): string => `${path}?linkId=${encodeURIComponent(linkId)}`

export function careHref({ linkId, days = DEFAULT_DAYS, show = "all", date = null }: Partial<CareView>): string {
    if (!linkId) return CARE_PATH
    return [
        withLink(CARE_PATH, linkId),
        days === DEFAULT_DAYS ? "" : `&days=${days}`,
        show === "all" ? "" : `&show=${show}`,
        date === null ? "" : `&date=${date}`,
    ].join("")
}

/** Null when the coaching screen would not recognise the ids. */
export function commentHref(linkId: string, shareId: string): string | null {
    const href = coachingThreadHref(linkId, shareId)
    return parseThreadHash(href.slice(href.indexOf("#"))) ? href : null
}

/* Days */

/** "12월 29일 (화)", with the year as soon as it is not this one. */
export const dayLabel = (date: string, today: string): string =>
    `${date.slice(0, 4) === today.slice(0, 4) ? "" : `${Number(date.slice(0, 4))}년 `}${dateLabel(date)}`

export const slotLabel = (slot: CareSlot, today: string): string => `${dayLabel(slot.date, today)} ${slot.startTime}~${slot.endTime}`

export interface CareDay {
    date: string
    workouts: CareWorkout[]
    diet: CareDietDay | null
}

/** One entry per day with something shared, newest first. */
export function daysOf({ workouts, dietDays }: Pick<Care, "workouts" | "dietDays">, show: Show): CareDay[] {
    const days = new Map<string, CareDay>()
    const at = (date: string): CareDay => {
        const found = days.get(date) ?? { date, workouts: [], diet: null }
        days.set(date, found)
        return found
    }
    if (show !== "diet") for (const workout of workouts) at(workout.date).workouts.push(workout)
    if (show !== "workout") for (const diet of dietDays) at(diet.date).diet = diet
    return [...days.values()].sort((a, b) => b.date.localeCompare(a.date))
}

/**
 * Why the day in the address is not the one on screen. A day before the period may still be shared, so it must not read
 * like a share that ended.
 */
export function missedDayText({ date, show }: CareView, { today, days }: Pick<Care, "today" | "days">): string | null {
    if (date === null) return null
    const label = dayLabel(date, today)
    if (date < addDays(today, 1 - days)) return `${label}은 최근 ${days}일보다 전이라 가장 최근 날을 보여요.`
    return `${label}에는 지금 볼 수 있는 ${show === "all" ? "기록" : SHOW_LABEL[show]}이 없어 가장 최근 날을 보여요.`
}

export const dayParts = ({ workouts, diet }: CareDay): string[] =>
    [workouts.length > 0 ? `운동 ${workouts.length}건` : null, diet ? `식단 ${diet.items.length}건` : null].filter((part): part is string => part !== null)

/* Numbers */

const rounded = (value: number, digits = 1): number => Number(value.toFixed(digits))
export const kcalText = (kcal: number | null): string => (kcal === null ? "열량 미기록" : `${Math.round(kcal).toLocaleString("ko-KR")}kcal`)
export const proteinText = (grams: number | null): string => (grams === null ? "단백질 미기록" : `단백질 ${rounded(grams)}g`)

export function minutesText(minutes: number): string {
    const whole = Math.round(minutes)
    const hours = Math.floor(whole / 60)
    return [hours > 0 ? `${hours}시간` : null, whole % 60 > 0 || hours === 0 ? `${whole % 60}분` : null].filter(Boolean).join(" ")
}

export const signed = (value: number, unit: string, digits = 1): string => {
    const difference = rounded(value, digits)
    return difference === 0 ? "변화 없음" : `${difference > 0 ? "+" : "-"}${Math.abs(difference)}${unit}`
}

/* Workouts */

/** Not the shared set labels: those call every set they do not know an ordinary one. */
const KIND_LABEL: Record<string, string> = {
    working: "본세트",
    warmup: "워밍업",
    drop: "드롭세트",
    failure: "실패 지점",
    assisted: "보조 세트",
    forced: "강제 반복",
    timed: "시간",
    distance: "거리",
    interval: "인터벌",
}

const kindOf = ({ kind }: CareSet): string | null => kind?.toLowerCase().replace(/[^a-z]/g, "") ?? null

export function kindLabel(set: CareSet): string {
    const kind = kindOf(set)
    return kind === null ? "종류 미기록" : (KIND_LABEL[kind] ?? "기타 세트")
}

export const setText = ({ kg, reps }: CareSet): string =>
    `${kg === null ? "무게 미기록" : formatKg(kg)} × ${reps === null ? "횟수 미기록" : `${reps}회`}`

/** Null for a plain load, which needs no word. */
export function unitLabel(unit: string | null): string | null {
    if (unit === null || unit.toUpperCase() === "KG") return null
    return isLoadUnit(unit) ? withLoadUnit("", unit).trim() : "단위 확인 필요"
}

const isWarmup = (set: CareSet): boolean => kindOf(set) === "warmup"
const isWorking = (set: CareSet): boolean => kindOf(set) === "working"

/** Sets of unknown kind count, so they are not lost; sets marked as a warm-up do not. */
export const setCount = ({ exercises }: CareWorkout): number =>
    exercises.reduce((sum, { sets }) => sum + sets.filter((set) => !isWarmup(set)).length, 0)

type WeighedSet = CareSet & { kg: number }

/** The hardest ordinary set: the most weight, or the least help from an assisted machine. Then the most repetitions. */
export function topSet(sets: readonly CareSet[], unit: string | null): WeighedSet | null {
    const harder = unit === "ASSIST_KG" ? -1 : 1
    return sets
        .filter((set): set is WeighedSet => isWorking(set) && set.kg !== null)
        .reduce<WeighedSet | null>((best, set) => {
            if (best === null) return set
            const ahead = (set.kg - best.kg) * harder || (set.reps ?? 0) - (best.reps ?? 0)
            return ahead > 0 ? set : best
        }, null)
}

export interface Comparison {
    top: string | null
    /** What changed since the last time. Null unless the server says both count the same thing. */
    change: string | null
    /** Why there is no difference although an earlier record is shown. */
    held: string | null
}

export function compare({ sets, previousSets, unit, comparable }: CareExercise): Comparison {
    const top = topSet(sets, unit)
    const label = unit === "ASSIST_KG" ? "보조가 가장 적은 본세트" : "가장 무거운 본세트"
    const line = { top: top && `${label} ${setText(top)}`, change: null, held: null }
    if (previousSets.length === 0) return line
    if (!comparable) return { ...line, held: "같은 조건인지 확인되지 않아 차이는 계산하지 않았어요." }
    const before = topSet(previousSets, unit)
    if (!top || !before) return { ...line, held: "비교할 본세트 무게가 없어 차이는 계산하지 않았어요." }
    const weight = top.kg - before.kg
    const reps = top.reps === null || before.reps === null ? null : top.reps - before.reps
    const load = unit === "ASSIST_KG" ? "보조 중량" : "무게"
    const parts = [weight === 0 ? `${load} 같음` : `${load} ${signed(weight, "kg", 2)}`, reps === null ? null : reps === 0 ? "횟수 같음" : `횟수 ${signed(reps, "회")}`]
    return { ...line, change: parts.filter(Boolean).join(" · ") }
}

/* Meals */

const MEAL_ORDER = ["아침", "점심", "저녁", "간식"]
export const mealName = ({ meal }: CareFood): string => (meal === null ? "끼니 미기록" : mealLabel(meal))

export function byMeal(items: readonly CareFood[]): CareFood[] {
    const place = (food: CareFood) => (MEAL_ORDER.indexOf(mealName(food)) + MEAL_ORDER.length + 1) % (MEAL_ORDER.length + 1)
    return [...items].sort((a, b) => place(a) - place(b))
}

/* The period */

const average = (values: (number | null)[]): number | null => {
    const known = values.filter((value): value is number => value !== null)
    return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0) / known.length
}

export interface Totals {
    workoutDays: number
    sets: number
    minutes: number | null
    /** Workouts whose time is unknown and so is not in `minutes`. */
    untimed: number
    dietDays: number
    kcal: number | null
    proteinG: number | null
}

/** Averages run over the shared days that have the number. A day without one is not a zero. */
export function totalsOf({ workouts, dietDays }: Pick<Care, "workouts" | "dietDays">): Totals {
    const timed = workouts.map(({ durationMinutes }) => durationMinutes).filter((value): value is number => value !== null)
    return {
        workoutDays: new Set(workouts.map(({ date }) => date)).size,
        sets: workouts.reduce((sum, workout) => sum + setCount(workout), 0),
        minutes: timed.length === 0 ? null : timed.reduce((sum, value) => sum + value, 0),
        untimed: workouts.length - timed.length,
        dietDays: dietDays.length,
        kcal: average(dietDays.map(({ kcal }) => kcal)),
        proteinG: average(dietDays.map(({ proteinG }) => proteinG)),
    }
}

export interface TrendDay {
    date: string
    /** Null where nothing was shared, so the chart leaves a gap. */
    sets: number | null
    kcal: number | null
    proteinG: number | null
}

/** Every calendar day of the period, oldest first. */
export function trendOf({ today, days, workouts, dietDays }: Pick<Care, "today" | "days" | "workouts" | "dietDays">): TrendDay[] {
    const sets = new Map<string, number>()
    for (const workout of workouts) sets.set(workout.date, (sets.get(workout.date) ?? 0) + setCount(workout))
    const diets = new Map(dietDays.map((diet) => [diet.date, diet]))
    return Array.from({ length: days }, (_, index) => {
        const date = addDays(today, index - days + 1)
        const diet = diets.get(date)
        return { date, sets: sets.get(date) ?? null, kcal: diet?.kcal ?? null, proteinG: diet?.proteinG ?? null }
    })
}

/* What needs a look */

const ATTENTION_TEXT: Record<Exclude<Attention, "PENDING_PT">, (member: CareMember) => string> = {
    LOW_PT: ({ pt }) => (pt.remaining === null ? "PT 잔여 횟수 확인 필요" : pt.remaining === 0 ? "PT 잔여 횟수 소진" : `PT 잔여 ${pt.remaining}회`),
    NO_SHARED_WORKOUT_7D: () => "최근 7일 공유된 운동 없음",
}

/** Waiting lessons are left to the PT panel, which stands right below and also says when they are. */
export const attentionTexts = (member: CareMember, withPt: boolean): string[] =>
    member.attention.flatMap((code) => (code === "PENDING_PT" || (code === "LOW_PT" && !withPt) ? [] : [ATTENTION_TEXT[code](member)]))

/** The last shared week. When it was empty, the day of the last shared record says how long ago that is. */
export function recentParts({ workouts7d, dietDays7d, lastWorkoutDate, lastDietDate }: CareMember, today: string): string[] {
    const part = (name: string, count: number | null, unit: string, last: string | null) =>
        count === null ? null : count === 0 && last !== null ? `${name} 없음, 마지막 ${dayLabel(last, today)}` : `${name} ${count}${unit}`
    return [part("운동", workouts7d, "회", lastWorkoutDate), part("식단", dietDays7d, "일", lastDietDate)].filter((text): text is string => text !== null)
}
