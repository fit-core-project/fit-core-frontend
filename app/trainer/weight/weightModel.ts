/** Rules and Korean copy of the weight screens. No React and no network. Nothing here suggests a weight. */
import { pressedHash } from "@/lib/careNavigation"
import { MAX_REPS, MAX_WEIGHT_KG, MIN_REPS } from "@/utils/workoutSets"
import { httpStatusOf } from "@/utils/activeWorkout"
import { classifyTrainerError, type TrainerErrorKind, trainerErrorMessage } from "../errors"
import type { Decision, Feedback, FeedbackSetType, Prescription, PrescriptionBody } from "./weightApi"

export const WEIGHT_PATH = "/trainer/weight"
/** The gym equipment screen. It belongs to another part of the app. */
export const EQUIPMENT_PATH = "/my/equipment"

/** The link id goes after "#", which browsers do not send, so it never reaches the web server log. */
export const memberWeightHref = (linkId: string): string => `${WEIGHT_PATH}#member=${encodeURIComponent(linkId)}`

export function linkIdOfHash(hash: string): string | null {
    const match = /^#member=([^&]+)$/.exec(pressedHash(hash))
    if (!match) return null
    try {
        return decodeURIComponent(match[1])
    } catch {
        return null
    }
}

/* Errors */

/** The shared classifier has no 409 and would report it as a connection failure. */
export type WeightErrorKind = TrainerErrorKind | "conflict"

export const classifyWeightError = (error: unknown): WeightErrorKind =>
    httpStatusOf(error) === 409 ? "conflict" : classifyTrainerError(error)

/** 403 is the normal answer for a member who has not turned sharing on, so it says nothing about the trainer's role. */
export const isDenied = (kind: WeightErrorKind | null): boolean => kind === "forbidden" || kind === "notFound"

/** Whether the server may have done what was asked although no usable answer came back. */
export const isUnanswered = (kind: WeightErrorKind): boolean => kind === "unavailable" || kind === "malformed"

export const weightErrorText = (kind: WeightErrorKind): string =>
    kind === "conflict" ? "그사이 상태가 바뀌었어요. 최신 내용을 확인한 뒤 다시 해 주세요." : trainerErrorMessage("load", kind)

export function writeErrorText(kind: WeightErrorKind, action: "save" | "delete"): string {
    const done = action === "save" ? "저장" : "삭제"
    if (isUnanswered(kind)) return `${done}됐는지 확인하지 못했어요. 이미 반영됐을 수 있으니 지금 상태를 보고 필요하면 다시 ${done}해 주세요.`
    if (isDenied(kind)) return `${done}하지 못했어요. 회원이 공유를 껐거나 연결이 끝났을 수 있어요.`
    if (kind === "badRequest") return `${done}하지 못했어요. 입력한 값을 확인해 주세요.`
    return weightErrorText(kind)
}

/** Why sharing did not start. An unanswered request is not one of these: it may have started. */
export function startErrorText(kind: WeightErrorKind): string {
    switch (kind) {
        case "conflict":
            return "이 트레이너에게 운동 기록을 먼저 공유해야 켤 수 있어요. 운동을 하나 이상 공유한 뒤 다시 켜 주세요."
        case "notFound":
        case "forbidden":
        case "badRequest":
            return "공유를 켜지 못했어요. 트레이너와의 연결이 바뀌었을 수 있어요. 누구에게 공유할지 다시 확인해 주세요."
        default:
            return weightErrorText(kind)
    }
}

/* Numbers and names */

export const formatKg = (kg: number): string => `${Number(kg.toFixed(2))}kg`

const signed = (kg: number): string => (kg === 0 ? "차이 없음" : `${kg > 0 ? "+" : "-"}${formatKg(Math.abs(kg))}`)

function dayLabel(ymd: string, today: string): string {
    const [year, month, date] = ymd.split("-").map(Number)
    return `${ymd.slice(0, 4) === today.slice(0, 4) ? "" : `${year}년 `}${month}월 ${date}일`
}

/** The Korean calendar day of an instant. */
export const kstDay = (iso: string): string => new Date(Date.parse(iso) + 9 * 3_600_000).toISOString().slice(0, 10)

export const kstDayLabel = (iso: string, today: string): string => dayLabel(kstDay(iso), today)

/** A name for every id. Ids are not for people, so what the catalog does not know is only numbered. */
export function namesOf(ids: readonly (string | null)[], catalog: ReadonlyMap<string, string>, what: "운동" | "장비"): Map<string | null, string> {
    const names = new Map<string | null, string>()
    const unknown = [...new Set(ids)].filter((id) => id === null || !catalog.has(id))
    for (const id of ids) names.set(id, (id !== null && catalog.get(id)) || `이름을 확인하지 못한 ${what}${unknown.length > 1 ? ` ${unknown.indexOf(id) + 1}` : ""}`)
    return names
}

export const exerciseNames = (ids: readonly (string | null)[], catalog: ReadonlyMap<string, string>) => namesOf(ids, catalog, "운동")

/* Prescriptions */

/** `deloadPercent` is what is taken off: 10 is 10% lighter (WEIGHT-orchestration.md). The server works out the weight. */
export const DELOAD_PERCENT = {
    label: "디로드로 줄일 비율",
    summary: (percent: number) => `${percent}% 줄이기`,
} as const

export interface PrescriptionView {
    /** The one line that matters most in the gym. */
    main: string
    details: string[]
    deload: { text: string; active: boolean } | null
    note: string | null
}

export function repsText(min: number | null, max: number | null): string | null {
    if (min !== null && max !== null) return min === max ? `${min}회` : `${min}~${max}회`
    if (min !== null) return `${min}회 이상`
    return max === null ? null : `${max}회 이하`
}

export function describePrescription(item: PrescriptionBody, today: string): PrescriptionView {
    const cap = item.maxWeightKg === null ? null : `최대 ${formatKg(item.maxWeightKg)}`
    const main = item.weightKg === null ? (cap ?? "무게는 정하지 않음") : `${formatKg(item.weightKg)} ${item.fixed ? "고정" : "목표"}`
    const active = item.deloadUntil === null || item.deloadUntil >= today
    const percent = item.deloadPercent === null ? null : DELOAD_PERCENT.summary(item.deloadPercent)
    // Without an end date the server keeps reducing until the trainer takes it away. This form always asks for one.
    const period =
        item.deloadUntil === null ? percent && "끝나는 날 없음" : active ? `${dayLabel(item.deloadUntil, today)}까지` : `${dayLabel(item.deloadUntil, today)}에 끝남`
    const deload = [period, percent].filter(Boolean)
    return {
        main,
        details: [
            item.weightKg === null ? null : cap,
            repsText(item.minReps, item.maxReps),
            item.targetRir === null ? null : `RIR ${item.targetRir}`,
            item.unitKg === null ? null : `${formatKg(item.unitKg)} 단위`,
        ].filter((line): line is string => line !== null),
        deload: deload.length === 0 ? null : { text: `디로드 ${deload.join(" · ")}`, active },
        note: item.note,
    }
}

const BODY_KEYS = [
    "weightKg",
    "fixed",
    "maxWeightKg",
    "unitKg",
    "minReps",
    "maxReps",
    "targetRir",
    "deloadUntil",
    "deloadPercent",
    "note",
] as const satisfies readonly (keyof PrescriptionBody)[]

export const samePrescription = (a: PrescriptionBody | null, b: PrescriptionBody | null): boolean =>
    a === b || (a !== null && b !== null && BODY_KEYS.every((key) => a[key] === b[key]))

/** What is typed. Every field starts empty unless the trainer set it before: the form never proposes a number. */
export type FormValues = Record<Exclude<keyof PrescriptionBody, "fixed">, string> & { fixed: boolean }
export type FormErrors = Partial<Record<keyof FormValues | "form", string>>

export const NOTE_MAX = 500
const MAX_RIR = 10

export function toForm(item: PrescriptionBody | null): FormValues {
    const shown = (value: number | string | null | undefined) => (value === null || value === undefined ? "" : String(value))
    return {
        weightKg: shown(item?.weightKg),
        fixed: item?.fixed ?? false,
        maxWeightKg: shown(item?.maxWeightKg),
        unitKg: shown(item?.unitKg),
        minReps: shown(item?.minReps),
        maxReps: shown(item?.maxReps),
        targetRir: shown(item?.targetRir),
        deloadUntil: shown(item?.deloadUntil),
        deloadPercent: shown(item?.deloadPercent),
        note: shown(item?.note),
    }
}

/**
 * The whole body to send, or what is wrong. `base` is what the server has now: an end date that already passed may stay
 * as it is, but cannot be set.
 */
export function checkForm(
    values: FormValues,
    base: PrescriptionBody | null,
    today: string,
): { body: PrescriptionBody; errors: null } | { body: null; errors: FormErrors } {
    const errors: FormErrors = {}
    const number = (key: Exclude<keyof FormValues, "fixed">, { min, max, decimals, text }: { min: number; max: number; decimals: boolean; text: string }) => {
        const typed = values[key].trim()
        if (typed === "") return null
        const value = Number(typed)
        const valid = (decimals ? /^\d+(\.\d{1,2})?$/ : /^\d+$/).test(typed) && value >= min && value <= max
        if (!valid) errors[key] = text
        return valid ? value : null
    }
    const weight = { min: 0.01, max: MAX_WEIGHT_KG, decimals: true, text: `0보다 크고 ${MAX_WEIGHT_KG} 이하인 숫자를 넣어 주세요. 소수는 둘째 자리까지예요.` }
    const reps = { min: MIN_REPS, max: MAX_REPS, decimals: false, text: `${MIN_REPS}~${MAX_REPS} 사이의 정수를 넣어 주세요.` }

    const body: PrescriptionBody = {
        weightKg: number("weightKg", weight),
        fixed: values.fixed,
        maxWeightKg: number("maxWeightKg", weight),
        unitKg: number("unitKg", weight),
        minReps: number("minReps", reps),
        maxReps: number("maxReps", reps),
        targetRir: number("targetRir", { min: 0, max: MAX_RIR, decimals: true, text: `0~${MAX_RIR} 사이의 숫자를 넣어 주세요.` }),
        deloadUntil: values.deloadUntil.trim() || null,
        deloadPercent: number("deloadPercent", { min: 1, max: 99, decimals: true, text: "1~99 사이의 숫자를 넣어 주세요." }),
        note: values.note.trim() || null,
    }

    if (body.fixed && body.weightKg === null) errors.weightKg ??= "고정하려면 무게를 넣어 주세요."
    if (body.weightKg !== null && body.maxWeightKg !== null && body.weightKg > body.maxWeightKg) errors.maxWeightKg ??= "상한은 무게보다 작을 수 없어요."
    if (body.minReps !== null && body.maxReps !== null && body.minReps > body.maxReps) errors.maxReps ??= "최소 횟수보다 작을 수 없어요."
    if (body.deloadUntil !== null) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(body.deloadUntil)) errors.deloadUntil = "날짜를 확인해 주세요."
        else if (body.deloadUntil < today && body.deloadUntil !== base?.deloadUntil) errors.deloadUntil = "오늘이나 그 뒤의 날짜를 골라 주세요."
        else if (values.deloadPercent.trim() === "") errors.deloadPercent = "비율도 함께 넣어 주세요."
    } else if (values.deloadPercent.trim() !== "") {
        errors.deloadUntil = "언제까지인지 함께 골라 주세요."
    }
    if (body.note !== null && body.note.length > NOTE_MAX) errors.note = `${NOTE_MAX}자까지 적을 수 있어요.`

    if (Object.keys(errors).length > 0) return { body: null, errors }
    if (BODY_KEYS.every((key) => body[key] === null || body[key] === false)) return { body: null, errors: { form: "한 가지는 정해야 저장할 수 있어요." } }
    return { body, errors: null }
}

export const upsertPrescription = (rows: readonly Prescription[], next: Prescription): Prescription[] =>
    rows.some((row) => row.exerciseId === next.exerciseId) ? rows.map((row) => (row.exerciseId === next.exerciseId ? next : row)) : [...rows, next]

/* Results the member recorded */

export const DECISION_LABEL: Record<Decision, string> = { ACCEPTED: "추천대로", MODIFIED: "바꿔서", REJECTED: "쓰지 않음" }

/** Not the shared set labels: those call every set they do not know an ordinary one. */
export const SET_LABEL: Record<FeedbackSetType, string> = {
    WORKING: "본세트",
    WARMUP: "워밍업",
    DROP: "드롭세트",
    ASSISTED: "보조 세트",
    FORCED: "강제 반복",
}

/** Free text goes through. A machine code is not for people. */
const readable = (text: string | null): string | null => (text !== null && !/^[A-Z0-9]+(_[A-Z0-9]+)*$/.test(text) ? text : null)

export interface FeedbackView {
    /** "추천 60kg → 실제 62.5kg" */
    weights: string
    difference: string | null
    details: string[]
    flags: string[]
    notes: string[]
}

/** The recommendation came from the app. A comparison with it says nothing about following the trainer. */
export function describeFeedback(row: Feedback): FeedbackView {
    const { recommendedWeightKg: recommended, actualWeightKg: actual } = row
    const reason = readable(row.reason)
    const stopped = readable(row.stopReason)
    return {
        weights: `추천 ${recommended === null ? "없음" : formatKg(recommended)} → 실제 ${actual === null ? "기록 없음" : formatKg(actual)}`,
        difference: recommended === null || actual === null ? null : signed(actual - recommended),
        details: [
            row.setType === null ? null : SET_LABEL[row.setType],
            row.actualReps === null ? null : `${row.actualReps}회`,
            row.actualRir === null ? null : `RIR ${row.actualRir}`,
            row.restSeconds === null ? null : `휴식 ${row.restSeconds}초`,
        ].filter((line): line is string => line !== null),
        flags: [row.failed ? "실패" : null, row.formIssue ? "자세 무너짐" : null, row.pain ? "통증 있었음" : null].filter(
            (line): line is string => line !== null,
        ),
        notes: [reason && `이유: ${reason}`, stopped && `멈춘 이유: ${stopped}`].filter((line): line is string => Boolean(line)),
    }
}

/** Newest first. A row without a time goes last, in the order the server gave. */
export const newestFirst = (rows: readonly Feedback[]): Feedback[] =>
    [...rows].sort((a, b) => (b.recordedAt ?? "").localeCompare(a.recordedAt ?? ""))

export interface ProgressPoint {
    date: string
    weightKg: number
    reps: number | null
}

export interface Progress {
    total: number
    decisions: Record<Decision, number>
    failed: number
    formIssue: number
    pain: number
    /** The heaviest ordinary set of each day, oldest first. */
    points: ProgressPoint[]
    /** Sets that are not ordinary ones and so are not in `points`. */
    leftOut: number
}

/** Counts and sorts what the member recorded. No estimate, no score and nothing filled in. */
export function progressOf(rows: readonly Feedback[]): Progress {
    const best = new Map<string, ProgressPoint>()
    const count = (keep: (row: Feedback) => boolean) => rows.filter(keep).length
    const ordinary = (row: Feedback) => row.setType === null || row.setType === "WORKING"
    for (const row of rows) {
        if (!ordinary(row) || row.actualWeightKg === null || row.actualWeightKg === 0 || row.recordedAt === null) continue
        const date = kstDay(row.recordedAt)
        const known = best.get(date)
        const heavier = !known || row.actualWeightKg > known.weightKg || (row.actualWeightKg === known.weightKg && (row.actualReps ?? 0) > (known.reps ?? 0))
        if (heavier) best.set(date, { date, weightKg: row.actualWeightKg, reps: row.actualReps })
    }
    return {
        total: rows.length,
        decisions: {
            ACCEPTED: count((row) => row.decision === "ACCEPTED"),
            MODIFIED: count((row) => row.decision === "MODIFIED"),
            REJECTED: count((row) => row.decision === "REJECTED"),
        },
        failed: count((row) => row.failed),
        formIssue: count((row) => row.formIssue),
        pain: count((row) => row.pain),
        points: [...best.values()].sort((a, b) => a.date.localeCompare(b.date)),
        leftOut: count((row) => !ordinary(row)),
    }
}

export const FEEDBACK_LIMIT = 100

export function progressChange(points: readonly ProgressPoint[]): string | null {
    if (points.length < 2) return null
    return signed(points[points.length - 1].weightKg - points[0].weightKg)
}
