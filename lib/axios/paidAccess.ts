import { parseMemberBudget, type BudgetFeature, type MemberBudget } from "@/app/ai-budget/contract"
import { canUse, memberLock, type MemberLock } from "@/app/ai-budget/memberBudget"
import { AI_NOT_READY_COPY, isNotReadyResponse } from "@/lib/axios/aiReadiness"
import { getKstToday } from "@/utils/date"

const features = {
    "/api/routines/generate": "ROUTINE",
    "/api/ai/generate-routine": "ROUTINE",
    "/api/ai/parse-diet": "DIET",
    "/api/ai/parse-log": "WORKOUT",
    "/api/ai/stt": "WORKOUT",
    "/api/ai/supplement-chat": "SUPPLEMENT",
} as const

/** Speech-to-text uses no paid model, so it has no readiness to ask for and an outage must not stop it. */
export function readinessFeature(path: string): BudgetFeature | undefined {
    return path === "/api/ai/stt" ? undefined : features[path as keyof typeof features]
}

/**
 * "approvalRequired" is never reported any more: AI does not depend on a trainer's approval. The name stays only while
 * utils/displayLabels.ts and the routine generator still list it.
 */
export type AiBlock = "approvalRequired" | "dailyLimit" | "paidUnavailable" | "trainerRequired" | "creditExhausted"
type ReportedBlock = Exclude<AiBlock, "approvalRequired">

export const blockCopy = {
    approvalRequired: "지금은 AI를 이용할 수 없어요.",
    // The global limits answer with the same code, so this must not say that the account used up its own counts.
    dailyLimit: "지금은 AI 이용 한도에 도달해 요청할 수 없어요.",
    paidUnavailable: "지금은 AI를 이용할 수 없어요.",
    trainerRequired: "담당 트레이너와 연결되어 있어야 AI를 쓸 수 있어요.",
    // Read by the trainer and by a member. The balance is the trainer's, and no number of it is ever named.
    creditExhausted: "공동 AI 이용량이 부족해 요청할 수 없어요.",
} satisfies Record<AiBlock, string>

const BLOCK_OF_LOCK: Record<MemberLock, ReportedBlock> = {
    limited: "dailyLimit",
    paused: "paidUnavailable",
    trainer: "trainerRequired",
    credit: "creditExhausted",
}

export class AiAccessError extends Error {
    constructor(readonly reason: ReportedBlock, readonly notReady = false) {
        super(notReady ? AI_NOT_READY_COPY : blockCopy[reason])
    }
}

/** The only two cases that may show AI_NOT_READY_COPY: the check said not ready, or the server said AI_NOT_READY. */
export function isAiNotReady(error: unknown): boolean {
    return error instanceof AiAccessError ? error.notReady : isNotReadyResponse(error)
}

export function aiBlock(error: unknown): ReportedBlock | undefined {
    if (error instanceof AiAccessError) return error.reason
    if (isNotReadyResponse(error)) return "paidUnavailable"
    const code = (error as { response?: { data?: { code?: unknown } } } | null)?.response?.data?.code
    switch (code) {
        case "AI_RATE_LIMIT": return "dailyLimit"
        case "AI_TRAINER_REQUIRED": return "trainerRequired"
        case "AI_CREDIT_EXHAUSTED": return "creditExhausted"
        // A server that still asks for approval has refused the request all the same.
        case "AI_APPROVAL_REQUIRED":
        case "AI_PAID_UNAVAILABLE": return "paidUnavailable"
    }
}

/**
 * Only a fresh positive answer allows a payload to leave the browser. The server still enforces and reserves. The sandbox
 * passes its own `parse`, which accepts nothing but the counts of a persona.
 */
export function requireAllowance(path: string, data: unknown, parse: (data: unknown) => MemberBudget = parseMemberBudget) {
    let budget: MemberBudget
    try {
        budget = parse(data)
    } catch {
        throw new AiAccessError("paidUnavailable")
    }
    const feature: BudgetFeature | undefined = features[path as keyof typeof features]
    if (!feature || budget.dayKst !== getKstToday()) throw new AiAccessError("paidUnavailable")
    const lock = memberLock(budget)
    if (lock) throw new AiAccessError(BLOCK_OF_LOCK[lock])
    if (budget.availability[feature] === "closed") throw new AiAccessError("dailyLimit")
    if (!canUse(budget, [feature])) throw new AiAccessError("paidUnavailable")
}
