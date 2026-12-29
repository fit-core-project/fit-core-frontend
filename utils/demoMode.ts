/**
 * The demo is gone: no seed, no local answers, no way to start one. What is left recognises a browser that
 * still holds a session from the old demo, so routes can refuse it and login/logout can wipe its data.
 */
export const DEMO_MODE_STORAGE_KEY = "fitcore_demo_mode"

/** True only for a session left over from the removed demo. Nothing in the app sets this flag any more. */
export function isDemoMode(): boolean {
    return typeof window !== "undefined" && localStorage.getItem(DEMO_MODE_STORAGE_KEY) === "true"
}

/** Keys only the old demo wrote. */
const DEMO_ONLY_KEYS = [
    DEMO_MODE_STORAGE_KEY,
    "fitcore_demo_data_version",
    "fitcore_demo_profile",
    "fitcore_demo_workouts",
    "fitcore_demo_diets",
    "fitcore_demo_nutrition_target",
    "fitcore_demo_routine_finals",
    "fitcore_demo_programs",
]

/** Workout keys the old demo shared with real accounts. Removed only while its flag is on: then they hold demo data. */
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

type DemoKeyStorage = Pick<Storage, "getItem" | "removeItem">

/**
 * Removes what the old demo left behind. Without its flag only the demo-only keys go, so a real account's
 * in-progress workout and failed-save backup survive logout and token expiry.
 */
export function clearDemoSession(storage?: DemoKeyStorage) {
    let target: DemoKeyStorage | undefined = storage
    if (!target) {
        if (typeof window === "undefined") return
        try {
            target = window.localStorage
        } catch {
            return
        }
    }
    let wasDemo = false
    try {
        wasDemo = target.getItem(DEMO_MODE_STORAGE_KEY) === "true"
    } catch {
        wasDemo = false
    }
    const keys = wasDemo ? [...DEMO_ONLY_KEYS, ...DEMO_SEEDED_WORKOUT_KEYS] : DEMO_ONLY_KEYS
    for (const key of keys) {
        try {
            target.removeItem(key)
        } catch {
            // ignore
        }
    }
}
