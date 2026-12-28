import { describe, expect, it } from "vitest"
import { latestScore, duplicateMeasurement } from "@/app/my/body-composition/bodyCompositionList"
import { validateBodyComposition } from "@/app/my/body-composition/bodyCompositionValidation"
import { withTodayWeight } from "@/app/onboarding/bodyStatus"

const entry = { measuredAt: "2026-04-29", source: "인바디", inBodyScore: 84 }
const earlier = { ...entry, measuredAt: "2026-04-01", inBodyScore: 82 }

describe("인바디 결과지 점수", () => {
    it.each([1, 100, 105, 200])("accepts %d as the only measurement", (inBodyScore) => {
        expect(validateBodyComposition({ ...entry, inBodyScore }, "kg", entry.measuredAt)).toEqual({})
    })
    it.each([0, -1, 3.5, 201, Infinity])("rejects %d", (inBodyScore) => {
        expect(validateBodyComposition({ ...entry, inBodyScore }, "kg", entry.measuredAt).inBodyScore).toBeTruthy()
    })
    it("rejects a rolled-over calendar date", () => {
        expect(validateBodyComposition({ ...entry, measuredAt: "2026-02-30" }, "kg", entry.measuredAt).measuredAt).toBeTruthy()
    })
    it("does not infer a missing score and keeps the existing score on an onboarding update", () => {
        expect(latestScore([{ measuredAt: entry.measuredAt, bodyWeightKg: 80 }], entry.measuredAt)).toBeNull()
        expect(withTodayWeight([entry], 80, entry.measuredAt)[0]).toMatchObject(entry)
    })
    it("compares only actual scores on the same source exactly four weeks apart", () => {
        expect(latestScore([earlier, entry], entry.measuredAt)).toMatchObject({ score: 84, delta: 2 })
        for (const record of [
            { ...earlier, source: "다른 기기" }, { ...earlier, measuredAt: "2026-04-02" }, entry,
            { ...earlier, inBodyScore: undefined }, { ...earlier, inBodyScore: 0 },
        ]) expect(latestScore([entry, record], entry.measuredAt)?.delta).toBeUndefined()
        expect(latestScore([entry, earlier], earlier.measuredAt)?.score).toBe(82)
    })
    it("allows editing this record and keeps older same-day records without scores", () => {
        const noScore = { measuredAt: entry.measuredAt, bodyWeightKg: 70 }
        expect(duplicateMeasurement([entry, noScore], { ...entry, inBodyScore: 82 })).toBeTruthy()
        expect(duplicateMeasurement([entry, noScore], { ...entry, inBodyScore: 82 }, 0)).toBeUndefined()
        expect(duplicateMeasurement([noScore], entry)).toBeUndefined()
        expect(duplicateMeasurement([noScore], noScore)).toBeTruthy()
    })
})
