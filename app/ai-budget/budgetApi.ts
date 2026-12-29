import AxiosController from "@/lib/axios/AxiosController"
import { parseMe, type TrainerRole } from "@/app/trainer/contract"
import { runForAccount } from "@/app/trainer/session"
import { parseAdminBudget, parseMemberBudget } from "./contract"

export const AI_BUDGET_PATH = "/ai-budget"
export const ADMIN_AI_BUDGET_PATH = "/admin/ai-budget"

/** Null means the server gave this account a role this budget is not for, so it was never requested. */
export type BudgetLoader<T> = (accountId: string, signal: AbortSignal) => Promise<T | null>

/**
 * Asks the server for the role first, on every load, and only then for the budget. Both requests are bound to the
 * account on screen: if another tab logs in as someone else in between, the answer is thrown away.
 */
function loaderFor<T>(roles: readonly TrainerRole[], url: string, parse: (data: unknown) => T): BudgetLoader<T> {
    return async (accountId, signal) => {
        const get = (path: string) => runForAccount(accountId, () => AxiosController.get<unknown>(path, { signal }))
        const me = parseMe(await get("/api/trainer/me"))
        return roles.includes(me.role) ? parse(await get(url)) : null
    }
}

/** The account's own daily allowance. Every role has one. */
export const loadMemberBudget = loaderFor(["MEMBER", "TRAINER", "ADMIN"], "/api/trainer/ai-budget/me", parseMemberBudget)
/** The whole AI budget in USD, for the owner only. */
export const loadAdminBudget = loaderFor(["ADMIN"], "/api/admin/ai-budget", parseAdminBudget)
