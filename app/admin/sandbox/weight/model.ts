/** Checks and wording of the weight screen. No React and no requests. */
import { dayText, shareErrorCode, shareErrorStatus } from "@/app/trainer/shares/shareText"
import { MAX_REPS, MAX_WEIGHT_KG, MIN_REPS } from "@/utils/workoutSets"
import { between, type Checked, only, read, upTo } from "../pt/recordDraft"
import { isUnanswered } from "../pt/resource"
import type { Advice, Confidence, Constraint, Decision, Feedback, Readiness, SharedFeedback } from "./api"

const MAX_RIR = 10

export const CONFIDENCE_LABEL: Record<Confidence, string> = { HIGH: "신뢰도 높음", MEDIUM: "신뢰도 보통", LOW: "신뢰도 낮음" }
export const READINESS_LABEL: Record<Readiness, string> = { LOW: "낮음", NORMAL: "보통", HIGH: "좋음" }
export const DECISION_LABEL: Record<Decision, string> = { ACCEPTED: "추천대로", MODIFIED: "중량 바꾸기", REJECTED: "쓰지 않기" }
const DECIDED_LABEL: Record<Decision, string> = { ACCEPTED: "추천대로 함", MODIFIED: "중량을 바꿈", REJECTED: "쓰지 않음" }

/** Without a recommended weight there is nothing to accept, and a blocked one is not an invitation to pick another. */
export const choices = ({ blocked, weightKg }: Advice): Decision[] =>
    blocked ? ["REJECTED"] : weightKg === null ? ["MODIFIED", "REJECTED"] : ["ACCEPTED", "MODIFIED", "REJECTED"]

/* What was typed stays text until it is sent. */

export const readReps = (typed: string) => read(typed, MIN_REPS, MAX_REPS)
const readWeight = (typed: string) => read(typed, 0.01, MAX_WEIGHT_KG, 2)
const readRir = (typed: string) => read(typed, 0, MAX_RIR)

export const REPS_PROBLEM = between(MIN_REPS, MAX_REPS)
const RIR_PROBLEM = between(0, MAX_RIR)
const WEIGHT_PROBLEM = `0보다 크고 ${upTo(MAX_WEIGHT_KG, 2)}`

export interface FeedbackDraft {
    decision: Decision
    weightKg: string
    reps: string
    rir: string
    failed: boolean
    formIssue: boolean
    pain: boolean
    reason: string
}

export const newFeedback = (decision: Decision): FeedbackDraft => ({
    decision,
    weightKg: "",
    reps: "",
    rir: "",
    failed: false,
    formIssue: false,
    pain: false,
    reason: "",
})

export function checkFeedback({ recommendationId, weightKg: advised }: Advice, draft: FeedbackDraft): Checked<FeedbackDraft, Feedback> {
    const { decision, failed, formIssue, pain } = draft
    const reason = draft.reason.trim() || null
    if (decision === "REJECTED") return { problems: {}, body: { recommendationId, decision, reason } }

    const changed = readWeight(draft.weightKg)
    const actualReps = readReps(draft.reps)
    const actualRir = readRir(draft.rir)
    const problems = only<FeedbackDraft>({
        weightKg:
            decision !== "MODIFIED"
                ? undefined
                : !changed
                  ? WEIGHT_PROBLEM
                  : changed === advised
                    ? "추천과 같은 중량이에요. ‘추천대로’를 골라 주세요."
                    : undefined,
        reps: actualReps === undefined ? REPS_PROBLEM : undefined,
        rir: actualRir === undefined ? RIR_PROBLEM : undefined,
    })
    if (Object.keys(problems).length > 0 || actualReps === undefined || actualRir === undefined) return { problems, body: null }
    // "As recommended" says which weight it was, but only a set that was done has an actual one.
    const actualWeightKg = decision === "MODIFIED" ? changed : actualReps === null ? null : advised
    return { problems, body: { recommendationId, decision, actualWeightKg, actualReps, actualRir, failed, formIssue, pain, reason } }
}

export interface ConstraintDraft {
    weightKg: string
    fixed: boolean
    maxWeightKg: string
    minReps: string
    maxReps: string
    targetRir: string
}

const typed = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(value))

export const draftOf = (existing: Constraint | null): ConstraintDraft => ({
    weightKg: typed(existing?.weightKg),
    fixed: existing?.fixed ?? false,
    maxWeightKg: typed(existing?.maxWeightKg),
    minReps: typed(existing?.minReps),
    maxReps: typed(existing?.maxReps),
    targetRir: typed(existing?.targetRir),
})

/** What the trainer set elsewhere and this form has no input for. */
const otherLimits = (existing: Constraint | null) => ({
    unitKg: existing?.unitKg ?? null,
    deloadUntil: existing?.deloadUntil ?? null,
    deloadPercent: existing?.deloadPercent ?? null,
    note: existing?.note ?? null,
})

export function checkConstraint(exerciseId: string, existing: Constraint | null, draft: ConstraintDraft): Checked<ConstraintDraft, Constraint> {
    const { fixed } = draft
    const weightKg = readWeight(draft.weightKg)
    const maxWeightKg = readWeight(draft.maxWeightKg)
    const minReps = readReps(draft.minReps)
    const maxReps = readReps(draft.maxReps)
    const targetRir = readRir(draft.targetRir)
    const others = otherLimits(existing)
    const empty = [weightKg, maxWeightKg, minReps, maxReps, targetRir, ...Object.values(others)].every((value) => value === null)
    const problems = only<ConstraintDraft>({
        weightKg:
            weightKg === undefined
                ? WEIGHT_PROBLEM
                : fixed && weightKg === null
                  ? "고정하려면 지정 중량을 입력해 주세요."
                  : empty
                    ? "제한을 하나 이상 입력해 주세요."
                    : undefined,
        maxWeightKg:
            maxWeightKg === undefined
                ? WEIGHT_PROBLEM
                : maxWeightKg !== null && weightKg && weightKg > maxWeightKg
                  ? "지정 중량보다 작을 수 없어요."
                  : undefined,
        minReps: minReps === undefined ? REPS_PROBLEM : undefined,
        maxReps:
            maxReps === undefined ? REPS_PROBLEM : maxReps !== null && minReps && minReps > maxReps ? "최소 횟수보다 작을 수 없어요." : undefined,
        targetRir: targetRir === undefined ? RIR_PROBLEM : undefined,
    })
    if (
        Object.keys(problems).length > 0 ||
        weightKg === undefined ||
        maxWeightKg === undefined ||
        minReps === undefined ||
        maxReps === undefined ||
        targetRir === undefined
    ) {
        return { problems, body: null }
    }
    return { problems, body: { exerciseId, weightKg, fixed, maxWeightKg, minReps, maxReps, targetRir, ...others } }
}

/* Lines */

const joined = (parts: (string | null | false)[]) => parts.filter(Boolean).join(" · ")
const kg = (value: number | null) => (value === null ? null : `${value}kg`)

export function setLine(set: { weightKg: number | null; reps: number | null; rir: number | null }): string {
    return joined([kg(set.weightKg), set.reps !== null && `${set.reps}회`, set.rir !== null && `RIR ${set.rir}`])
}

/** Shared answers have the number of an exercise and not its name. */
export const exerciseLabel = (exerciseId: string) => `운동 번호 ${exerciseId}`

function repsRange(min: number | null, max: number | null): string | null {
    if (min === null && max === null) return null
    if (min === max) return `${min}회`
    return max === null ? `${min}회 이상` : min === null ? `${max}회 이하` : `${min}~${max}회`
}

const otherLines = (limits: ReturnType<typeof otherLimits>) => [
    limits.unitKg !== null && `${limits.unitKg}kg 단위`,
    limits.deloadPercent !== null && `디로드 ${limits.deloadPercent}%`,
    limits.deloadUntil !== null && `디로드 ${dayText(limits.deloadUntil)}까지`,
    limits.note !== null && `메모 ${limits.note}`,
]

export const constraintLine = (limits: Constraint): string =>
    joined([
        limits.weightKg !== null && `지정 ${limits.weightKg}kg${limits.fixed ? " 고정" : ""}`,
        limits.maxWeightKg !== null && `최대 ${limits.maxWeightKg}kg`,
        repsRange(limits.minReps, limits.maxReps),
        limits.targetRir !== null && `RIR ${limits.targetRir}`,
        ...otherLines(limits),
    ])

export const keptLine = (existing: Constraint | null): string => joined(otherLines(otherLimits(existing)))

export function feedbackLines(item: SharedFeedback): string[] {
    const { recommendedWeightKg, actualWeightKg: weightKg, actualReps: reps, actualRir: rir } = item
    const actual = setLine({ weightKg, reps, rir })
    return [
        joined([recommendedWeightKg === null ? "추천 중량 없음" : `추천 ${recommendedWeightKg}kg`, DECIDED_LABEL[item.decision]]),
        actual && `실제 ${actual}`,
        joined([item.failed && "실패", item.formIssue && "자세 무너짐", item.pain && "통증"]),
        item.reason && `이유: ${item.reason}`,
    ].filter((line): line is string => Boolean(line))
}

/* Failures. A 401 or 403 closes the whole persona, so there is no wording for them here. */

export function adviceFailure(cause: unknown): string {
    if (isUnanswered(cause)) return "추천을 받지 못했어요. 잠시 뒤 다시 눌러 주세요."
    if (shareErrorStatus(cause) === 429) return "요청이 너무 많아요. 잠시 뒤 다시 눌러 주세요."
    return "이 조건으로는 추천을 받을 수 없어요. 운동이나 목표 횟수를 바꿔 주세요."
}

export function feedbackFailure(cause: unknown): string {
    if (isUnanswered(cause)) return "저장됐는지 확인하지 못했어요. 다시 저장해도 이 추천에는 한 번만 남아요."
    if (shareErrorStatus(cause) === 404) return "서버에서 이 추천을 찾지 못했어요. 추천을 다시 받아 주세요."
    return "저장되지 않았어요. 입력한 값을 확인한 뒤 다시 저장해 주세요."
}

export function sharingFailure(enabled: boolean, cause: unknown): string {
    if (!enabled) return "공유를 껐는지 확인하지 못했어요. 트레이너에게 아직 보일 수 있으니 다시 꺼 주세요."
    if (isUnanswered(cause)) return "공유가 켜졌는지 확인하지 못했어요. 이미 켜졌을 수 있으니 아래 상태를 확인해 주세요."
    if (shareErrorCode(cause) === "WEIGHT_WORKOUT_SHARE_REQUIRED") {
        return "아직 켤 수 없어요. PT 탭에서 이 트레이너에게 운동 기록을 먼저 공유해 주세요."
    }
    return "공유를 켜지 못했어요. 연결 탭에서 트레이너와 연결돼 있는지 확인해 주세요."
}

export function constraintFailure(cause: unknown): string {
    if (isUnanswered(cause)) return "처리됐는지 확인하지 못했어요. 아래 목록에서 지금 제한을 확인해 주세요."
    if (shareErrorStatus(cause) === 400) return "저장되지 않았어요. 입력한 값을 확인해 주세요."
    return "처리하지 못했어요. 회원이 공유를 껐거나 연결이 끝났을 수 있어요."
}
