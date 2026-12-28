import { parseMemberBudget, type BudgetFeature, type MemberBudget } from "@/app/ai-budget/contract"
import { canUse, memberLock } from "@/app/ai-budget/memberBudget"
import { getKstToday } from "@/utils/date"

const features = {
    "/api/routines/generate": "ROUTINE",
    "/api/ai/generate-routine": "ROUTINE",
    "/api/ai/parse-diet": "DIET",
    "/api/ai/parse-log": "WORKOUT",
    "/api/ai/stt": "WORKOUT",
    "/api/ai/supplement-chat": "SUPPLEMENT",
} as const

export type AiBlock = "approvalRequired" | "dailyLimit" | "paidUnavailable"

export const blockCopy = {
    approvalRequired: "트레이너가 회원 신청을 승인한 뒤 AI를 쓸 수 있어요.",
    dailyLimit: "오늘 이용할 수 있는 AI 횟수를 모두 썼어요.",
    paidUnavailable: "지금은 AI를 이용할 수 없어요.",
} satisfies Record<AiBlock, string>

export class AiAccessError extends Error {
    constructor(readonly reason: AiBlock) {
        super(blockCopy[reason])
    }
}

export function aiBlock(error: unknown): AiBlock | undefined {
    if (error instanceof AiAccessError) return error.reason
    const code = (error as { response?: { data?: { code?: unknown } } } | null)?.response?.data?.code
    switch (code) {
        case "AI_APPROVAL_REQUIRED": return "approvalRequired"
        case "AI_RATE_LIMIT": return "dailyLimit"
        case "AI_PAID_UNAVAILABLE": return "paidUnavailable"
    }
}

/** Only a fresh positive answer allows a payload to leave the browser. The server still enforces and reserves. */
export function requireAllowance(path: string, data: unknown) {
    let budget: MemberBudget
    try {
        budget = parseMemberBudget(data)
    } catch {
        throw new AiAccessError("paidUnavailable")
    }
    const feature: BudgetFeature | undefined = features[path as keyof typeof features]
    if (!feature || budget.dayKst !== getKstToday()) throw new AiAccessError("paidUnavailable")
    if (memberLock(budget) === "unapproved") throw new AiAccessError("approvalRequired")
    if (budget.blockReason === "AI_RATE_LIMIT") throw new AiAccessError("dailyLimit")
    if (memberLock(budget) || !budget.limits.some((row) => row.feature === feature)) throw new AiAccessError("paidUnavailable")
    if (!canUse(budget, [feature])) throw new AiAccessError("dailyLimit")
}
