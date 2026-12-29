import type { TrainerRole } from "@/app/trainer/contract"
import type { Availability, BudgetFeature, FeatureLimit, MemberBudget } from "./contract"

/** Rules and wording for what an account may still use of AI today. No React and no requests. */

/** Voice input (STT) is counted as WORKOUT by the contract, whichever screen it is used on. */
export const FEATURE_LABEL: Record<BudgetFeature, string> = {
    ROUTINE: "AI 루틴 만들기",
    DIET: "식단 분석",
    WORKOUT: "운동 추출·음성 입력",
    SUPPLEMENT: "영양제 상담",
    IMAGE: "사진 분석",
}

export const featureNames = (features: readonly BudgetFeature[]): string => features.map((feature) => FEATURE_LABEL[feature]).join(", ")

/** The contract keeps user images unsupported even though it defines a daily count for them. */
export const isSupported = (feature: BudgetFeature): boolean => feature !== "IMAGE"

export interface ManualGuide {
    text: string
    link?: { href: string; label: string }
}

/** What still works without AI. */
export const MANUAL_GUIDE: Record<BudgetFeature, ManualGuide> = {
    ROUTINE: {
        text: "운동 화면에서 ‘직접 만들기’를 고르면 AI 없이 루틴을 짜고 세트를 기록할 수 있어요.",
        link: { href: "/workout", label: "운동 직접 기록" },
    },
    DIET: {
        text: "식단 화면에서 ‘직접 기록’을 누르면 음식과 영양을 적을 수 있어요.",
        link: { href: "/nutrition", label: "식단 직접 기록" },
    },
    WORKOUT: { text: "음성 대신 글로 입력할 수 있어요." },
    SUPPLEMENT: { text: "이전 상담 내용은 계속 확인할 수 있어요." },
    IMAGE: { text: "사진 대신 음식 이름과 양을 직접 적어 주세요." },
}

/** "trainer": nobody would pay for this account. "credit": the balance of the trainer covers no call at all. */
export type MemberLock = "paused" | "limited" | "trainer" | "credit"

const LOCK_OF_REASON: Readonly<Record<string, MemberLock>> = {
    AI_RATE_LIMIT: "limited",
    AI_TRAINER_REQUIRED: "trainer",
    AI_CREDIT_EXHAUSTED: "credit",
}

/**
 * Why every AI feature is locked for this account, or null when each feature decides. `approved` is not read: a server that
 * needs a trainer connection says so in `blockReason`. Any reason the server gives still locks, whether it is known here or
 * not, and an unlimited account is no exception: for it AI_RATE_LIMIT is the limit of the whole service.
 */
export function memberLock({ enabled, blockReason }: MemberBudget): MemberLock | null {
    if (blockReason !== null) return LOCK_OF_REASON[blockReason] ?? "paused"
    return enabled ? null : "paused"
}

export const LOCK_COPY: Record<MemberLock, { title: string; body: string }> = {
    limited: { title: "오늘의 AI 한도에 도달했어요", body: "서비스 전체 이용 한도에 도달하면 개인별 횟수와 상관없이 요청할 수 없어요." },
    paused: { title: "지금은 AI를 쓸 수 없어요", body: "AI 사용이 잠시 멈춰 있어요. 개인별 횟수와 상관없이 지금은 보낼 수 없어요." },
    trainer: { title: "트레이너 연결이 필요해요", body: "AI 크레딧은 트레이너에게 있어서, 이 계정만으로는 AI를 쓸 수 없어요." },
    credit: { title: "AI 크레딧이 부족해요", body: "나와 연결된 회원이 함께 쓰는 크레딧이에요. 운영자가 채워 주면 바로 다시 쓸 수 있어요." },
}

/** The same locks for an account that must not see a count: nothing here speaks of one, or of a limit. */
export const MEMBER_LOCK_COPY: Record<MemberLock, { title: string; body: string }> = {
    limited: { title: "오늘은 AI 이용이 마감됐어요", body: "한국 시간 자정이 지난 뒤 다시 확인해 주세요." },
    paused: { title: "지금은 AI를 쓸 수 없어요", body: "AI 이용이 잠시 제한됐어요. 조금 뒤 다시 확인해 주세요." },
    trainer: { title: "트레이너와 연결하면 AI를 쓸 수 있어요", body: "담당 트레이너 한 명과 연결된 동안 쓸 수 있어요." },
    credit: { title: "지금은 AI를 쓸 수 없어요", body: "공동 AI 이용량이 부족해요. 트레이너에게 알려 주세요." },
}

export const lockCopy = (budget: MemberBudget, lock: MemberLock) => (budget.showsCounts ? LOCK_COPY : MEMBER_LOCK_COPY)[lock]

/**
 * Decides once, from the role the server gave, whether this account may see its own counts. A member never does, not even
 * as a test role: the counts are dropped here, so no screen can show them by mistake. The other roles are named one by
 * one, so a role added later starts without counts.
 */
export function forRole(budget: MemberBudget, role: TrainerRole): MemberBudget {
    if (role === "TRAINER" || role === "ADMIN") return { ...budget, showsCounts: true }
    return { ...budget, limits: [], unlimited: false, showsCounts: undefined }
}

/** "unknown": the server did not name the feature, which is no statement about today. */
export type FeatureStatus = Availability | "limited" | "disconnected" | "unsupported" | "unknown"

const STATUS_OF_LOCK: Record<MemberLock, FeatureStatus> = { limited: "closed", paused: "limited", credit: "limited", trainer: "disconnected" }

const ownStatus = (budget: MemberBudget, feature: BudgetFeature): FeatureStatus =>
    isSupported(feature) ? (budget.availability[feature] ?? "unknown") : "unsupported"

/** What one feature is for this account right now. A lock of all AI comes before what the feature itself says. */
export function featureStatus(budget: MemberBudget, feature: BudgetFeature): FeatureStatus {
    const lock = isSupported(feature) ? memberLock(budget) : null
    return lock ? STATUS_OF_LOCK[lock] : ownStatus(budget, feature)
}

/** The first three are what a member is told about AI. The others say that there is no such state yet. */
export const STATUS_LABEL: Record<FeatureStatus, string> = {
    available: "사용 가능",
    limited: "잠시 제한",
    closed: "오늘 마감",
    disconnected: "연결 필요",
    unsupported: "아직 쓸 수 없어요",
    unknown: "확인 필요",
}

/** A request that uses several features needs all of them. Naming no feature unlocks nothing. */
export function canUse(budget: MemberBudget, features: readonly BudgetFeature[]): boolean {
    return features.length > 0 && features.every((feature) => featureStatus(budget, feature) === "available")
}

/** What cannot be used on its own account, whatever locks AI as a whole. */
export const exhausted = (budget: MemberBudget, features: readonly BudgetFeature[]): BudgetFeature[] =>
    features.filter((feature) => ownStatus(budget, feature) !== "available")

/** Null without counts to show, which is always so for a member. */
export const countsOf = (budget: MemberBudget, feature: BudgetFeature): FeatureLimit | null =>
    (budget.showsCounts && budget.limits.find((item) => item.feature === feature)) || null

/** Infinity for an unlimited account. What is unsupported, or missing from the server's list, stays closed for it too. */
function remainingOf(budget: MemberBudget, feature: BudgetFeature): number {
    const row = isSupported(feature) ? budget.limits.find((item) => item.feature === feature) : undefined
    if (!row) return 0
    return budget.unlimited ? Infinity : row.remaining
}

/** With a count. Only for an account that may see its own, and for the owner's test screens. */
export function remainingLabel(budget: MemberBudget, feature: BudgetFeature): string {
    if (!isSupported(feature)) return "아직 쓸 수 없어요"
    if (memberLock(budget) !== null) return "잠김"
    const remaining = remainingOf(budget, feature)
    if (remaining === Infinity) return "무제한"
    return remaining > 0 ? `${remaining}회 남음` : "오늘은 다 썼어요"
}

/** "2026-12-28" → "12월 28일". The server's Korean day, not the device's. */
export function dayLabel(dayKst: string): string {
    const [, month, date] = dayKst.split("-").map(Number)
    return `${month}월 ${date}일`
}
