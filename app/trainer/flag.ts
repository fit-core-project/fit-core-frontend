export const TRAINER_PATH = "/trainer"

/** The owner's isolated role test. It has its own banner, layout and HTTP path. */
export const SANDBOX_PATH = "/admin/sandbox"

export const isSandboxPath = (path: string) => path === SANDBOX_PATH || path.startsWith(`${SANDBOX_PATH}/`)

export function isAccountManagement(path: string) {
    return isTrainerEnabled() && (path === "/admin/accounts" || path.startsWith("/admin/accounts/") ||
        path === "/admin/ai-budget" || path === "/admin/ai-budget/" || isSandboxPath(path))
}

export function isTrainerArea(path: string) {
    const areas = [TRAINER_PATH, "/challenge", "/coaching", "/privacy/trainer", "/admin/accounts", "/ai-budget", "/admin/ai-budget", SANDBOX_PATH]
    // Same condition as isPtCalendarEnabled, which imports this file. While PT is off the route stays a plain 404:
    // a login redirect would tell a visitor that it exists.
    if (process.env.NEXT_PUBLIC_TRAINER_PT_ENABLED === "true") areas.push("/pt-calendar")
    return isTrainerEnabled() && areas.some((prefix) => path === prefix || path.startsWith(prefix + "/"))
}

/** NEXT_PUBLIC_TRAINER_ENABLED: the trainer screen exists only when this is exactly "true". Off by default. */
export function isTrainerEnabled(flag: string | undefined = process.env.NEXT_PUBLIC_TRAINER_ENABLED): boolean {
    return flag === "true"
}
