import { describe, expect, it } from "vitest"
import { isPresetOn, mergePreferences, PRESET_GROUPS, readConditionCheck, splitLabelFor, togglePreset } from "@/app/ai_routine/generator/formState"
import type { UserPreferences } from "@/services/mockDataFactory"
import type { RoutineFormState } from "@/utils/requestAssembler"

const { PUSH, PULL, LEGS } = PRESET_GROUPS

describe("split chips", () => {
    it("fills a group up and takes it out again, without touching other muscles", () => {
        expect(togglePreset("PUSH", ["abs", "chest"])).toEqual(["abs", ...PUSH])
        expect(togglePreset("PUSH", ["abs", ...PUSH])).toEqual(["abs"])
        expect([isPresetOn("PUSH", PUSH), isPresetOn("PUSH", ["chest"])]).toEqual([true, false])
    })

    it.each<[string, string[], string | undefined, string | undefined]>([
        ["nothing chosen", [], "push", undefined],
        ["a complete group", PUSH, undefined, "push"],
        ["a group without one muscle", ["chest", "triceps"], "push", "push"],
        ["single muscles that never were a group", ["chest"], undefined, "custom"],
        ["two groups", [...PUSH, ...PULL], "push", "custom"],
        ["muscles of another group than before", ["quadriceps"], "push", "custom"],
        ["the group left after the other was switched off", LEGS, "custom", "legs"],
    ])("names the split for %s", (_name, targets, previous, label) => {
        expect(splitLabelFor(targets, previous)).toBe(label)
    })
})

describe("readConditionCheck", () => {
    const read = (painAreas: string | null, doms: string | null = null) =>
        readConditionCheck({ getItem: (key) => (key === "fitcore_pain_areas" ? painAreas : key === "fitcore_doms_data" ? doms : null) })

    it("never takes a missing or broken list for 'no pain'", () => {
        for (const raw of [null, "", "{", "null", "{}", '"chest"']) expect(read(raw)).toBeNull()
        expect(read("[]")).toEqual({ painAreas: [], domsData: {} })
    })

    it("reads both parts, and only what has the right shape", () => {
        expect(read('["chest",1]', '{"abs":2}')).toEqual({ painAreas: ["chest"], domsData: { abs: 2 } })
        for (const doms of ["[]", "{", "null"]) expect(read("[]", doms)).toEqual({ painAreas: [], domsData: {} })
    })
})

describe("mergePreferences", () => {
    const form: RoutineFormState = {
        targetMuscles: ["chest"],
        equipment: ["BARBELL", "DUMBBELL", "MACHINE", "CABLE", "BODYWEIGHT"],
        timeAvailable: 60,
        painAreas: ["abs"],
        domsData: {},
        goal: "hypertrophy",
        userNote: "메모",
        targetSplitLabel: "custom",
        readinessLevel: "normal",
    }
    const prefs = (values: object) => ({ timeAvailable: 45, goal: "strength", equipment: ["DUMBBELL"], ...values }) as unknown as UserPreferences

    it("takes the saved settings and leaves the rest of the form alone", () => {
        expect(mergePreferences(form, prefs({}), new Set())).toEqual({ ...form, timeAvailable: 45, goal: "strength", equipment: ["DUMBBELL"] })
    })

    it("keeps everything the member changed, piece by piece", () => {
        const changed = { ...form, timeAvailable: 90, goal: "fatLoss" as const, equipment: ["BARBELL", "MACHINE", "CABLE", "BODYWEIGHT"] }
        expect(mergePreferences(changed, prefs({ equipment: ["DUMBBELL", "CABLE"] }), new Set(["timeAvailable", "goal", "DUMBBELL", "BARBELL"]))).toEqual({
            ...changed,
            equipment: ["BARBELL", "CABLE"],
        })
    })

    it("falls back when a saved value is missing or unusable", () => {
        const merged = (values: object) => mergePreferences(form, prefs(values), new Set())
        expect(merged({ equipment: [] }).equipment).toEqual(form.equipment)
        expect(merged({ goal: "somethingElse" }).goal).toBe("hypertrophy")
        for (const [saved, shown] of [[10, 30], [500, 120], [50, 45], [null, 60], ["x", 60]]) expect(merged({ timeAvailable: saved }).timeAvailable).toBe(shown)
    })
})
