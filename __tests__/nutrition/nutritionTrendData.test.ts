import { describe, expect, it } from "vitest"
import type { DietDailyAggregationResponse } from "@/types/project"
import { buildChartData, kcalChartDomain, rowsInRange, summarizeNutritionTrend } from "@/app/my/stats/nutritionTrendData"

const day = (date: string, totalKcal: number, count = 1): DietDailyAggregationResponse =>
    ({ date, totalKcal, totalProteinG: 100, totalCarbsG: 200, totalFatG: 50, count }) as unknown as DietDailyAggregationResponse

describe("summarizeNutritionTrend (P2-9)", () => {
    // A 30-day response still in state while the 7-day view is shown.
    const rows = [day("2026-10-20", 4000), day("2026-11-01", 4000), day("2026-11-12", 2000), day("2026-11-17", 1000), day("2026-11-15", 0, 0)]

    it("keeps only rows inside from..to", () => {
        expect(rowsInRange(rows, "2026-11-11", "2026-11-17").map((r) => r.date)).toEqual(["2026-11-12", "2026-11-17", "2026-11-15"])
    })
    it("averages and achievement ignore out-of-range and empty days", () => {
        const s = summarizeNutritionTrend(rows, "2026-11-11", "2026-11-17", 2000)
        expect(s.recordedRows).toHaveLength(2)
        expect(s.avgKcal).toBe(1500)
        expect(s.avgProteinG).toBe(100)
        expect(s.achievementRate).toBe(50)
    })
    it("empty range", () => {
        const s = summarizeNutritionTrend(rows, "2026-12-01", "2026-12-07", 2000)
        expect(s.avgKcal).toBeNull()
        expect(s.achievementRate).toBeNull()
    })
})

describe("nutrition charts", () => {
    it("leaves gaps for unlogged dates but keeps a recorded zero, including across years", () => {
        const data = buildChartData([day("2026-12-31", 0, 0), day("2027-01-01", 0), day("2027-01-02", 1480)], "2026-12-30", "2027-01-02")
        expect(data.map((d) => d.kcal)).toEqual([null, null, 0, 1480])
        expect(data.map((d) => d.date)).toEqual(["12/30", "12/31", "1/1", "1/2"])
        expect(data[1].proteinG).toBeNull()
    })

    it("keeps high or low calorie goals inside the chart domain", () => {
        expect(kcalChartDomain([1400, 1500], 2300)[1]).toBeGreaterThan(2300)
        expect(kcalChartDomain([2400, 2600], 1650)[0]).toBeLessThan(1650)
        expect(kcalChartDomain([0], null)).toEqual([0,200])
    })
})
