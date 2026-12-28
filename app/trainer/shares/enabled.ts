/** Off unless the build sets exactly "true". Next.js inlines the literal, so it must stay spelled out. */
export function trainerSharesEnabled(): boolean {
    return process.env.NEXT_PUBLIC_TRAINER_ENABLED === "true"
}
