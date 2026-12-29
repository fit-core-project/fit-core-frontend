import AxiosController from "@/lib/axios/AxiosController"
import { parseMe, type TrainerRole } from "@/app/trainer/contract"
import { runForAccount } from "@/app/trainer/session"
import { parseAdminBudget, parseMemberBudget } from "./contract"
import { forRole } from "./memberBudget"

export const AI_BUDGET_PATH = "/ai-budget"
export const ADMIN_AI_BUDGET_PATH = "/admin/ai-budget"

/** Null means the server gave this account a role this budget is not for, so it was never requested. */
export type BudgetLoader<T> = (accountId: string, signal: AbortSignal) => Promise<T | null>

/**
 * Asks the server for the role first, on every load, and only then for the budget. Both requests are bound to the
 * account on screen: if another tab logs in as someone else in between, the answer is thrown away.
 */
function loaderFor<T>(roles: readonly TrainerRole[], url: string, parse: (data: unknown, role: TrainerRole) => T, ownerOnly = false): BudgetLoader<T> {
    return async (accountId, signal) => {
        const get = (path: string) => runForAccount(accountId, () => AxiosController.get<unknown>(path, { signal }))
        const answer = await get("/api/trainer/me")
        const me = parseMe(answer)
        if (!roles.includes(me.role)) return null
        // An admin the owner delegated has the same role, so the mark has to be there too.
        if (ownerOnly && (answer as { owner?: unknown }).owner !== true) return null
        return parse(await get(url), me.role)
    }
}

/** What the account may still use today. Every role has one, and a member's comes without any count. */
export const loadMemberBudget = loaderFor(["MEMBER", "TRAINER", "ADMIN"], "/api/trainer/ai-budget/me", (data, role) => {
    const budget = forRole(parseMemberBudget(data), role)
    if (role !== "TRAINER" || budget.quotaScope !== "ACCOUNT") return budget
    const amount = (data as { sharedAvailableCredits?: unknown }).sharedAvailableCredits
    return typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0 ? { ...budget, sharedAvailableCredits: amount } : budget
})
/** The whole AI budget in USD, for the owner only. A delegated admin does not see any amount. */
export const loadAdminBudget = loaderFor(["ADMIN"], "/api/admin/ai-budget", parseAdminBudget, true)
