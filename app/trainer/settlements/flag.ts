export const SETTLEMENTS_PATH = "/trainer/settlements"

/**
 * The server has these paths only while all three of its flags are on. Next.js inlines the literals, so they must stay
 * spelled out. Off unless every one is exactly "true"; the server stays the real gate.
 */
export function isSettlementsEnabled(): boolean {
    return (
        process.env.NEXT_PUBLIC_TRAINER_ENABLED === "true" &&
        process.env.NEXT_PUBLIC_TRAINER_PT_ENABLED === "true" &&
        process.env.NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED === "true"
    )
}
