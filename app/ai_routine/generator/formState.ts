import type { UserPreferences } from "@/services/mockDataFactory"
import { type RoutineFormState, WEIGHTED_EQUIPMENT } from "@/utils/requestAssembler"

export const PRESET_GROUPS = {
    PUSH: ["chest", "front-deltoids", "triceps"],
    PULL: ["upper-back", "trapezius", "biceps", "forearm", "back-deltoids"],
    LEGS: ["quadriceps", "hamstring", "gluteal", "calves", "adductor", "abductors"],
    CORE: ["abs", "lower-back", "obliques"],
}

export type PresetKey = keyof typeof PRESET_GROUPS

export const isPresetOn = (key: PresetKey, targets: readonly string[]) => PRESET_GROUPS[key].every((muscle) => targets.includes(muscle))

/** One tap on a split chip: fills the group up, or takes it out again when it is already complete. */
export function togglePreset(key: PresetKey, targets: readonly string[]): string[] {
    const group = PRESET_GROUPS[key]
    if (isPresetOn(key, targets)) return targets.filter((muscle) => !group.includes(muscle))
    return [...new Set([...targets, ...group])]
}

/**
 * The split sent for these muscles. A preset's name fits only while every muscle belongs to that preset; it survives
 * taking single muscles out, because "push without triceps" is still a push day. Anything else is the member's own mix.
 */
export function splitLabelFor(targets: readonly string[], previous: string | undefined): string | undefined {
    if (targets.length === 0) return undefined
    const key = (Object.keys(PRESET_GROUPS) as PresetKey[]).find((item) => targets.every((muscle) => PRESET_GROUPS[item].includes(muscle)))
    if (key && (isPresetOn(key, targets) || previous === key.toLowerCase())) return key.toLowerCase()
    return "custom"
}

const parse = (raw: string | null): unknown => {
    try {
        return JSON.parse(raw ?? "null")
    } catch {
        return null
    }
}

/**
 * What the condition check stored. Null when it was not done for this routine (a finished workout clears it) or cannot be
 * read: a missing list must not pass for "no pain".
 */
export function readConditionCheck(storage: Pick<Storage, "getItem">): Pick<RoutineFormState, "painAreas" | "domsData"> | null {
    const painAreas = parse(storage.getItem("fitcore_pain_areas"))
    if (!Array.isArray(painAreas)) return null
    const doms = parse(storage.getItem("fitcore_doms_data"))
    return {
        painAreas: painAreas.filter((area): area is string => typeof area === "string"),
        domsData: typeof doms === "object" && doms !== null && !Array.isArray(doms) ? (doms as Record<string, number>) : {},
    }
}

const GOALS: readonly string[] = ["strength", "hypertrophy", "fatLoss", "recomposition", "generalFitness"]

function normalizeTimeAvailable(value: unknown): number {
    const parsed = Number(value)
    if (!Number.isFinite(parsed) || parsed <= 0) return 60
    return Math.min(120, Math.max(30, Math.round(parsed / 15) * 15))
}

/**
 * Fills the form from the profile. Whatever the member already changed here wins over an answer that arrives later.
 * `touched` holds "timeAvailable", "goal" and every piece of equipment that was switched on this screen.
 */
export function mergePreferences(form: RoutineFormState, prefs: UserPreferences, touched: ReadonlySet<string>): RoutineFormState {
    const saved: readonly string[] = prefs.equipment?.length ? prefs.equipment : form.equipment
    const isOn = (item: string) => (touched.has(item) ? form.equipment : saved).includes(item)
    return {
        ...form,
        timeAvailable: touched.has("timeAvailable") ? form.timeAvailable : normalizeTimeAvailable(prefs.timeAvailable),
        goal: touched.has("goal") ? form.goal : GOALS.includes(prefs.goal) ? (prefs.goal as RoutineFormState["goal"]) : "hypertrophy",
        equipment: [...WEIGHTED_EQUIPMENT, "BODYWEIGHT"].filter(isOn),
    }
}
