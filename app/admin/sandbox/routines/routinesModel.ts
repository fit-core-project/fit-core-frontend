/** Settings and wording of the routines screen. No React and no requests. */
import { LOCK_COPY } from "@/app/ai-budget/memberBudget"
import { ContractError } from "@/app/trainer/contract"
import type { RoutineBlock } from "@/types/routine"
import { httpStatusOf } from "@/utils/activeWorkout"
import { classifyGenerateError, generateErrorCopy, setTypeLabel } from "@/utils/displayLabels"
import { assembleRoutineRequest, WEIGHTED_EQUIPMENT, type RoutineFormState, type RoutineGenerateRequest } from "@/utils/requestAssembler"
import type { RouteLine } from "@/utils/routeLine"
import { formatWeight, isBodyweightSet } from "@/utils/workoutSets"

/* The same choices and defaults as app/ai_routine/generator/page.tsx, which does not export them. */

export const GOALS: readonly RoutineFormState["goal"][] = ["hypertrophy", "strength", "fatLoss", "recomposition", "generalFitness"]
export const READINESS = ["low", "normal", "high"] as const
export const TIME = { min: 30, max: 120, step: 15 } as const

export const PRESETS: readonly { split: string; label: string; line: RouteLine; muscles: readonly string[] }[] = [
    { split: "push", label: "밀기", line: "push", muscles: ["chest", "front-deltoids", "triceps"] },
    { split: "pull", label: "당기기", line: "pull", muscles: ["upper-back", "trapezius", "biceps", "forearm", "back-deltoids"] },
    { split: "legs", label: "하체", line: "legs", muscles: ["quadriceps", "hamstring", "gluteal", "calves", "adductor", "abductors"] },
    { split: "core", label: "코어", line: "core", muscles: ["abs", "lower-back", "obliques"] },
]

/** Never read from the profile or from storage: in this browser that is the owner's own condition. */
export const DEFAULT_SETTINGS: RoutineFormState = {
    targetMuscles: [],
    equipment: [...WEIGHTED_EQUIPMENT],
    timeAvailable: 60,
    painAreas: [],
    domsData: {},
    goal: "hypertrophy",
    userNote: "",
    readinessLevel: "normal",
}

export const toggle = (items: readonly string[], item: string): string[] =>
    items.includes(item) ? items.filter((other) => other !== item) : [...items, item]

export const hasAll = (items: readonly string[], wanted: readonly string[]): boolean => wanted.every((item) => items.includes(item))

export const togglePreset = (muscles: readonly string[], preset: readonly string[]): string[] =>
    hasAll(muscles, preset) ? muscles.filter((muscle) => !preset.includes(muscle)) : [...new Set([...muscles, ...preset])]

/** 정상 → 뻐근함 → 근육통 → 정상, as in the condition check. */
export function nextSoreness(soreness: Record<string, number>, muscle: string): Record<string, number> {
    const { [muscle]: level = 0, ...rest } = soreness
    return level >= 2 ? rest : { ...rest, [muscle]: level + 1 }
}

/** The body diagram takes levels instead of a list. */
export const asLevels = (items: readonly string[]): Record<string, number> => Object.fromEntries(items.map((item) => [item, 1]))

/** A preset names the split only while it is exactly what is chosen. */
export function toRequest(settings: RoutineFormState): RoutineGenerateRequest {
    const { targetMuscles } = settings
    const preset = PRESETS.find(({ muscles }) => muscles.length === targetMuscles.length && hasAll(targetMuscles, muscles))
    return assembleRoutineRequest({ ...settings, targetSplitLabel: preset?.split ?? "custom" })
}

/** One line when every set is the same, otherwise one line per set so no difference is hidden. */
export function describeBlock(block: RoutineBlock): string[] {
    const lines = block.prescription.map((set, index) => {
        const type = setTypeLabel(set.setType)
        const weight = formatWeight(set.targetWeightKg, "kg", isBodyweightSet(block, index))
        const rest = set.targetRestSec > 0 ? `휴식 ${set.targetRestSec}초` : "휴식 없음"
        return `${type === "본세트" ? "" : `${type} `}${weight} · ${set.targetReps}회 · ${rest}`
    })
    if (lines.length === 0) return ["세트 없음"]
    return new Set(lines).size === 1 ? [`${lines.length}세트 · ${lines[0]}`] : lines.map((line, index) => `${index + 1}세트 · ${line}`)
}

export interface Message {
    tone: "info" | "danger"
    title: string
    body: string
}

const MAYBE_COUNTED = "요청이 서버에 닿았다면 횟수와 비용이 들었을 수 있어요."
const NOT_SENT = "AI 요청은 보내지 않았어요."
const RETRY_BY_HAND = "자동으로 다시 보내지 않아요."

const errorCode = (cause: unknown): unknown => (cause as { response?: { data?: { code?: unknown } } } | null)?.response?.data?.code

export function cancelledMessage(sent: boolean): Message {
    return { tone: "info", title: "더 기다리지 않기로 했어요", body: sent ? MAYBE_COUNTED : NOT_SENT }
}

/** `sent` is false while only the allowance was asked for. Every message leaves the next attempt to the owner. */
export function generateFailure(cause: unknown, sent: boolean): Message {
    const danger = (title: string, ...body: string[]): Message => ({ tone: "danger", title, body: body.join(" ") })
    if (errorCode(cause) === "AI_NOT_READY") {
        return danger("AI가 아직 준비되지 않았어요", RETRY_BY_HAND, "준비가 끝난 뒤 직접 다시 눌러 주세요.")
    }
    // The server refuses the persona before it reaches the AI, whichever of the two requests it was.
    if (errorCode(cause) === "SANDBOX_NOT_READY") {
        return danger("테스트 계정이 준비되지 않았어요", "AI에는 요청이 가지 않았어요.", "테스트 계정을 준비한 뒤 직접 다시 눌러 주세요.")
    }
    const kind = cause instanceof ContractError ? "invalidResponse" : classifyGenerateError(cause)
    if (kind === "dailyLimit") return danger(LOCK_COPY.limited.title, "한국 시간 자정이 지나면 횟수가 새로 시작돼요.")
    if (kind === "paidUnavailable" || kind === "approvalRequired") {
        return danger(LOCK_COPY.paused.title, "AI 사용이 멈춰 있거나 남은 횟수를 확인하지 못했어요.", sent ? RETRY_BY_HAND : NOT_SENT)
    }
    if (!sent) return danger("AI 이용 상태를 확인하지 못했어요", NOT_SENT, "잠시 뒤 직접 다시 눌러 주세요.")
    const { title } = generateErrorCopy(kind)
    if (kind === "badRequest") return danger(title, "고른 조건을 바꾼 뒤 다시 만들어 보세요.")
    if (kind === "rateLimited") return danger(title, RETRY_BY_HAND, "잠시 뒤 직접 다시 눌러 주세요.")
    return danger(title, MAYBE_COUNTED, RETRY_BY_HAND, "남은 횟수를 확인한 뒤 직접 다시 눌러 주세요.")
}

/**
 * What a failed save means. Null: the answer was lost, so the routine may be saved and only the list can tell. Any other
 * answer is a refusal, and nothing was saved.
 */
export function saveRefusal(cause: unknown): string | null {
    const status = httpStatusOf(cause)
    if (status === null || status < 400 || status >= 500 || status === 408 || status === 409) return null
    if (status === 404) return "서버에서 이 루틴의 초안을 찾지 못했어요. 새로 만든 뒤 저장해 주세요."
    if (status === 429) return "요청이 너무 많아요. 잠시 뒤 다시 저장해 주세요."
    return "서버가 이 루틴을 받지 않았어요. 조건을 바꿔 새로 만들어 주세요."
}
