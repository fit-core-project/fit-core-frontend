import { describe, expect, it } from "vitest"
import { demoRoutineFinals } from "../fixtures/demoRoutine"
import { finalRoutineToDraft } from "@/utils/routinePlay"
import { buildSetsPayload, formatWeight, isBodyweightSet, targetActual } from "@/utils/workoutSets"

describe("copied routine without weight history", () => {
    it.each([
        ["BARBELL", undefined, "중량 미지정"],
        ["BARBELL", null, "중량 미지정"],
        ["CABLE", NaN, "중량 미지정"],
        ["MACHINE", Infinity, "중량 미지정"],
        ["DUMBBELL", -1, "중량 미지정"],
        ["BARBELL", 67.5, "67.5kg"],
        ["BODYWEIGHT", null, "맨몸"],
        ["BODYWEIGHT", 5, "5kg"],
        ["BODYWEIGHT", 0, "맨몸"],
    ] as const)("restores %s %s as %s without changing the source", (equipmentType, kg, label) => {
        const source = structuredClone(demoRoutineFinals[0])
        const block = source.finalRoutinePayload.routineBlocks[0]
        block.equipmentType = equipmentType
        const original = block.prescription[0]
        if (kg === undefined) Reflect.deleteProperty(original, "targetWeightKg")
        else original.targetWeightKg = kg
        const copy = finalRoutineToDraft(source).routineBlocks[0]
        const actual = targetActual(copy, 0)
        const bw = isBodyweightSet(copy, 0)
        expect(formatWeight(actual.weightKg, "kg", bw)).toBe(label)
        expect(formatWeight(copy.prescription[0].targetWeightKg, "kg", bw)).toBe(label)
        expect(original.targetWeightKg).toBe(kg)
        const saved = buildSetsPayload([copy], new Set(["0-0"]), {}, 8)[0]
        expect(saved.weightKg).toBe(kg && Number.isFinite(kg) && kg > 0 ? kg : null)
        expect(saved.setIndex).toBe(1)
    })
})
