import type { BudgetFeature, MemberBudget } from "./contract"

/** Rules and wording for the member's daily counts. No React and no requests. */

/** Voice input (STT) is counted as WORKOUT by the contract, whichever screen it is used on. */
export const FEATURE_LABEL: Record<BudgetFeature, string> = {
    ROUTINE: "AI 루틴 만들기",
    DIET: "식단 분석",
    WORKOUT: "운동 추출·음성 입력",
    SUPPLEMENT: "영양제 상담",
    IMAGE: "사진 분석",
}

export const featureNames = (features: readonly BudgetFeature[]): string => features.map((feature) => FEATURE_LABEL[feature]).join(", ")

/** Demo mode answers these from built-in examples. Routine generation and voice input would still call the server. */
export const answeredInDemo = (feature: BudgetFeature): boolean => feature === "DIET" || feature === "SUPPLEMENT"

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

export type MemberLock = "unapproved" | "paused" | "limited"

/** Why every AI feature is locked for this member, or null when the daily counts decide. */
export function memberLock(budget: MemberBudget): MemberLock | null {
    if (!budget.approved) return "unapproved"
    if (budget.blockReason === "AI_RATE_LIMIT") return "limited"
    return budget.enabled && budget.blockReason === null ? null : "paused"
}

export const LOCK_COPY: Record<MemberLock, { title: string; body: string }> = {
    unapproved: { title: "승인을 받으면 AI를 쓸 수 있어요", body: "트레이너가 회원 신청을 승인할 때까지 AI 기능은 잠겨 있어요." },
    limited: { title: "오늘의 AI 한도에 도달했어요", body: "개인별 횟수가 남아도 전체 이용 한도에 도달하면 요청할 수 없어요." },
    paused: { title: "지금은 AI를 쓸 수 없어요", body: "AI 사용이 잠시 멈춰 있어요. 남은 횟수가 있어도 지금은 보낼 수 없어요." },
}

const remainingOf = (budget: MemberBudget, feature: BudgetFeature): number =>
    isSupported(feature) ? (budget.limits.find((item) => item.feature === feature)?.remaining ?? 0) : 0

/** A request that uses several features needs all of them. Naming no feature unlocks nothing. */
export function canUse(budget: MemberBudget, features: readonly BudgetFeature[]): boolean {
    return features.length > 0 && memberLock(budget) === null && features.every((feature) => remainingOf(budget, feature) > 0)
}

export const exhausted = (budget: MemberBudget, features: readonly BudgetFeature[]): BudgetFeature[] =>
    features.filter((feature) => remainingOf(budget, feature) === 0)

export function remainingLabel(budget: MemberBudget, feature: BudgetFeature): string {
    if (!isSupported(feature)) return "아직 쓸 수 없어요"
    if (memberLock(budget) !== null) return "잠김"
    const remaining = remainingOf(budget, feature)
    return remaining > 0 ? `${remaining}회 남음` : "오늘은 다 썼어요"
}

/** "2026-12-28" → "12월 28일". The server's Korean day, not the device's. */
export function dayLabel(dayKst: string): string {
    const [, month, date] = dayKst.split("-").map(Number)
    return `${month}월 ${date}일`
}
