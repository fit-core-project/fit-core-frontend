import { describe, expect, it } from "vitest"
import type { RoutineBlock, SetPrescription } from "@/types/routine"
import { generateEditSummary } from "@/utils/routineDiff"

const set = (values: Partial<SetPrescription> = {}): SetPrescription => ({
    setIndex: 1,
    setType: "working",
    targetReps: 8,
    targetWeightKg: 70,
    targetRir: 2,
    targetRestSec: 90,
    ...values,
})
const block = (id: string, exerciseName: string, prescription = [set(), set({ setIndex: 2 })]): RoutineBlock => ({
    order: 1,
    clientBlockId: id,
    exerciseId: exerciseName,
    exerciseName,
    exerciseRationale: "",
    prescription,
})
const BENCH = block("a", "벤치프레스")
const ROW = block("b", "로우")
const SQUAT = block("c", "스쿼트")

describe("generateEditSummary", () => {
    it("says nothing about an untouched routine, also when only the order numbers differ", () => {
        expect(generateEditSummary([BENCH, ROW], [{ ...BENCH }, { ...ROW, order: 7 }])).toEqual([])
    })

    it("does not take the exercise after a removed one for a replacement", () => {
        expect(generateEditSummary([BENCH, ROW, SQUAT], [ROW, SQUAT])).toEqual(["벤치프레스 제거"])
        expect(generateEditSummary([BENCH, ROW], [ROW, block("d", "푸시업")])).toEqual(["벤치프레스 제거", "푸시업 추가"])
    })

    it("names a replacement and its set count, but not the values that came with the new exercise", () => {
        const pushUp = { ...block("a", "푸시업", [set({ targetWeightKg: null })]) }
        expect(generateEditSummary([BENCH], [pushUp])).toEqual(["벤치프레스 → 푸시업 교체", "푸시업: 2세트 → 1세트로 변경"])
    })

    it.each<[string, Partial<SetPrescription>, string]>([
        ["a changed weight", { targetWeightKg: 60 }, "벤치프레스 무게: 70/70kg → 60/70kg"],
        ["a cleared weight", { targetWeightKg: null }, "벤치프레스 무게: 70/70kg → 미지정/70kg"],
        ["changed reps", { targetReps: 10 }, "벤치프레스 횟수: 8/8회 → 10/8회"],
        ["a changed rest", { targetRestSec: 120 }, "벤치프레스 휴식: 90/90초 → 120/90초"],
    ])("reports %s", (_name, change, line) => {
        expect(generateEditSummary([BENCH], [block("a", "벤치프레스", [set(change), set({ setIndex: 2 })])])).toEqual([line])
    })

    it("reports a new order once, and not when an exercise was only added or removed", () => {
        expect(generateEditSummary([BENCH, ROW, SQUAT], [SQUAT, BENCH, ROW])).toEqual(["운동 순서 변경"])
        expect(generateEditSummary([BENCH, ROW, SQUAT], [BENCH, block("d", "딥스"), SQUAT])).toEqual(["로우 제거", "딥스 추가"])
    })
})
