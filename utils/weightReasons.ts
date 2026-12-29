/**
 * The server explains a suggestion with codes. These are the sentences for them. Each one says what the server found and
 * nothing more: no numbers, and no advice on pain beyond what the code itself means. A code without a sentence is not
 * shown (NO_LOAD and LEAN_MASS_CONTEXT_ONLY on purpose: they explain nothing to the member).
 */
const REASON_TEXT = new Map(Object.entries({
    // Pain
    PAIN: "통증 기록이 있어 중량을 추천하지 않아요.",
    PAIN_TODAY: "통증 기록이 있어 중량을 추천하지 않아요.",
    PAIN_UNCHECKED: "통증 부위를 쓰는 운동인지 확인할 수 없어 추천하지 않아요.",
    RECENT_PAIN: "최근 이 운동이 쓰는 부위에 통증 기록이 있어요.",
    PAIN_BEFORE_TRAINER_LIMIT: "최근 통증 기록이 있어 트레이너가 정한 중량을 권하지 않아요. 트레이너와 확인하세요.",
    // Trainer
    TRAINER_BLOCKED: "트레이너가 이 운동을 막아 두었어요. 트레이너와 먼저 확인하세요.",
    TRAINER_FIXED: "트레이너가 정한 중량이에요.",
    TRAINER_LIMIT: "트레이너가 정한 중량 한도가 있어요.",
    TRAINER_NO_INCREASE: "트레이너가 증량을 막아 두었어요.",
    TRAINER_LIMIT_UNAVAILABLE: "트레이너가 정한 범위의 중량이 이 장비에 없어요. 트레이너와 확인하세요.",
    TRAINER_WEIGHT_UNAVAILABLE: "트레이너가 정한 중량을 이 장비로 맞출 수 없어요. 트레이너와 확인하세요.",
    TRAINER_CONFLICT: "트레이너가 정한 중량이 지금 기준보다 어려워요. 트레이너와 확인하세요.",
    OVER_LIMIT: "계산한 중량이 트레이너가 정한 한도를 넘어요.",
    DELOAD: "트레이너가 정한 회복 기간이에요.",
    // Today
    LOW_READINESS: "오늘 컨디션이 낮다고 답했어요.",
    FATIGUED: "피로, 수면, 근육통 답변을 고려했어요.",
    NOT_A_DAY_TO_INCREASE: "오늘 상태를 고려해 올리지 않아요.",
    TODAY_ON_TARGET: "방금 세트가 목표에 맞았어요.",
    TODAY_TOO_EASY: "방금 세트가 쉬웠어요.",
    TODAY_TOO_HARD: "방금 세트가 목표보다 힘들었어요.",
    TODAY_FAILURE: "오늘 실패한 세트가 있었어요.",
    TODAY_WEIGHT_UNKNOWN: "오늘 한 세트의 중량 기록이 없어 올리지 않아요.",
    FAILED_SET: "한 번도 들지 못한 세트가 있어 추천하지 않아요.",
    // History
    NO_HISTORY: "아직 이 운동의 기록이 없어요. 운동을 저장하면 다음부터 참고해요.",
    NO_USABLE_WEIGHT: "참고할 수 있는 중량 기록이 없어요.",
    OTHER_EQUIPMENT_ONLY: "다른 장비의 기록만 있어 그대로 옮겨 쓰지 않아요.",
    SIMILAR_EXERCISE_ONLY: "비슷한 운동의 기록만 있어 중량을 추정하지 않아요.",
    GAP_OVER_90_DAYS: "90일 넘게 쉬어 알맞은 중량을 다시 찾아야 해요.",
    GAP_REDUCTION: "이 운동을 일주일 넘게 쉬었어요.",
    TWO_SESSIONS_AT_CEILING: "두 번 연속 목표 횟수를 여유 있게 채웠어요.",
    CEILING_NOT_REACHED_TWICE: "모든 세트에서 목표 횟수를 두 번 연속 채우면 올려요.",
    EFFORT_UNKNOWN: "여유 횟수 기록이 부족해 올리지 않아요.",
    RECENT_FAILURE: "최근 실패한 세트가 있었어요.",
    POOR_FORM: "자세가 흐트러진 세트가 있었어요.",
    TOO_HEAVY_FOR_TARGET_REPS: "지난 중량으로는 목표 횟수를 채우기 어려워요.",
    TARGET_OUT_OF_RANGE: "목표 횟수에 맞는 중량을 계산할 수 없어요.",
    // Gear
    NO_EXTERNAL_LOAD: "맨몸이나 시간으로 하는 운동이라 중량을 정하지 않아요.",
    NO_EQUIPMENT_GRID: "장비의 중량 단위를 몰라 올릴 중량을 정하지 않아요.",
    NO_STEP_IN_RANGE: "이 장비에는 무리 없이 올릴 다음 중량이 없어요.",
    NO_EASIER_WEIGHT: "이 장비에는 더 쉬운 중량이 없어요.",
    NO_SUITABLE_WEIGHT: "이 장비의 가장 쉬운 중량도 지금까지 한 중량보다 어려워요.",
    ROUNDED_TO_EQUIPMENT: "장비에 있는 중량으로 맞췄어요.",
    OUT_OF_RANGE: "저장된 기록과 장비로는 중량을 계산하지 못했어요.",
    INVALID_INPUT: "저장된 기록과 장비로는 중량을 계산하지 못했어요.",
}))

/** Why the server gave no number. Next to one of these, a reason to raise or keep a load explains nothing. */
const REFUSALS = new Set(["PAIN", "PAIN_UNCHECKED", "NO_HISTORY", "FAILED_SET", "TARGET_OUT_OF_RANGE", "OVER_LIMIT", "OUT_OF_RANGE", "INVALID_INPUT"])

/**
 * Sentences for the member. Text that is already one is kept, an unknown code is not. A refusal stands alone, except when
 * the server advises against the exercise: that can have a second cause, like a trainer's weight the gear does not have.
 */
export function readReasons(value: unknown, { hasWeight, blocked }: { hasWeight: boolean; blocked: boolean }): string[] {
    const reasons = Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
    const refusals = hasWeight || blocked ? [] : reasons.filter((item) => REFUSALS.has(item))
    const sentences = (refusals.length > 0 ? refusals : reasons).flatMap((item) => REASON_TEXT.get(item) ?? (/[가-힣]/.test(item) ? item : []))
    return [...new Set(sentences)]
}
