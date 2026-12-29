/**
 * The demo (테스트 모드) login no longer exists, but browsers may still hold its session. This removes it.
 * Self-contained on purpose: it must keep working after the demo code itself is deleted.
 */
const DEMO_MODE_KEY = "fitcore_demo_mode"

const DEMO_ONLY_KEYS = [
    DEMO_MODE_KEY,
    "fitcore_demo_data_version",
    "fitcore_demo_profile",
    "fitcore_demo_workouts",
    "fitcore_demo_diets",
    "fitcore_demo_nutrition_target",
    "fitcore_demo_routine_finals",
    "fitcore_demo_programs",
]

/** Shared with real accounts. They hold demo data only while the demo flag is on. */
const DEMO_SEEDED_WORKOUT_KEYS = [
    "fitcore_doms_data",
    "fitcore_pain_areas",
    "fitcore_active_routine",
    "fitcore_split_label",
    "fitcore_unavailable_equipment",
    "fitcore_routine_final_id",
    "fitcore_player_progress",
    "fitcore_program_context",
    "fitcore_failed_workout_save",
]

/**
 * Removes the demo flag and its data. A real account's workout is kept: without the flag only demo keys go, and
 * what a demo login had set aside (fitcore_demo_set_aside) stays for claimAccountData to return to its owner.
 * True when demo mode was on.
 */
export function purgeObsoleteDemoData(): boolean {
    if (typeof window === "undefined") return false
    try {
        const storage = window.localStorage
        const wasDemo = storage.getItem(DEMO_MODE_KEY) === "true"
        // The flag goes last, so an interrupted purge is finished on the next load.
        const keys = wasDemo ? [...DEMO_SEEDED_WORKOUT_KEYS, ...DEMO_ONLY_KEYS.slice(1), DEMO_MODE_KEY] : DEMO_ONLY_KEYS
        for (const key of keys) storage.removeItem(key)
        return wasDemo
    } catch {
        return false
    }
}
