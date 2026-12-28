import AxiosController from "@/lib/axios/AxiosController"
import { parseMe, type TrainerRole } from "@/app/trainer/contract"
import { runForAccount } from "@/app/trainer/session"
import { parseAdminBudget, parseMemberBudget } from "./contract"

export const AI_BUDGET_PATH = "/ai-budget"
export const ADMIN_AI_BUDGET_PATH = "/admin/ai-budget"

/** Null means the server gave this account another role, so its budget was never requested. */
export type BudgetLoader<T> = (accountId: string, signal: AbortSignal) => Promise<T | null>

/**
 * Asks the server for the role first, on every load, and only then for the budget. Both requests are bound to the
 * account on screen: if another tab logs in as someone else in between, the answer is thrown away.
 */
function loaderFor<T>(role: TrainerRole, url: string, parse: (data: unknown) => T): BudgetLoader<T> {
    return async (accountId, signal) => {
        const get = (path: string) => runForAccount(accountId, () => AxiosController.get<unknown>(path, { signal }))
        const me = parseMe(await get("/api/trainer/me"))
        return me.role === role ? parse(await get(url)) : null
    }
}

export const loadMemberBudget = loaderFor("MEMBER", "/api/trainer/ai-budget/me", parseMemberBudget)
export const loadAdminBudget = loaderFor("ADMIN", "/api/admin/ai-budget", parseAdminBudget)
