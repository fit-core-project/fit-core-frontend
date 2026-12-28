export const TRAINER_PATH = "/trainer"

export function isAccountManagement(path: string) {
    return isTrainerEnabled() && (path === "/admin/accounts" || path.startsWith("/admin/accounts/") ||
        path === "/admin/ai-budget" || path === "/admin/ai-budget/")
}

export function isTrainerArea(path: string) {
    return isTrainerEnabled() && [TRAINER_PATH, "/challenge", "/coaching", "/privacy/trainer", "/admin/accounts", "/ai-budget", "/admin/ai-budget"]
        .some((prefix) => path === prefix || path.startsWith(prefix + "/"))
}

/** NEXT_PUBLIC_TRAINER_ENABLED: the trainer screen exists only when this is exactly "true". Off by default. */
export function isTrainerEnabled(flag: string | undefined = process.env.NEXT_PUBLIC_TRAINER_ENABLED): boolean {
    return flag === "true"
}
