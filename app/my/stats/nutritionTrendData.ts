import type { DietDailyAggregationResponse } from "@/types/project"
import { kcalAchievementRate } from "@/utils/nutritionGoal"

export interface NutritionTrendSummary {
    /** Days in range with at least one log. */
    recordedRows: DietDailyAggregationResponse[]
    avgKcal: number | null
    avgProteinG: number
    avgCarbsG: number
    avgFatG: number
    achievementRate: number | null
}

/** Rows whose date falls inside [from, to] (YYYY-MM-DD, inclusive). */
export function rowsInRange(rows: DietDailyAggregationResponse[], from: string, to: string): DietDailyAggregationResponse[] {
    return rows.filter((r) => r.date >= from && r.date <= to)
}

function avg(values: number[]): number | null {
    if (values.length === 0) return null
    return Math.round(values.reduce((a, b) => a + b, 0) / values.length)
}

function avgMacro(values: number[]): number {
    if (values.length === 0) return 0
    return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10
}

/** Averages and goal achievement for the selected period only, so a 30-day response never leaks into the 7-day view. */
export function summarizeNutritionTrend(
    rows: DietDailyAggregationResponse[],
    from: string,
    to: string,
    kcalGoal: number | null | undefined
): NutritionTrendSummary {
    const recordedRows = rowsInRange(rows, from, to).filter((r) => r.count > 0)
    return {
        recordedRows,
        avgKcal: avg(recordedRows.map((r) => r.totalKcal)),
        avgProteinG: avgMacro(recordedRows.map((r) => Number(r.totalProteinG))),
        avgCarbsG: avgMacro(recordedRows.map((r) => Number(r.totalCarbsG))),
        avgFatG: avgMacro(recordedRows.map((r) => Number(r.totalFatG))),
        achievementRate: kcalAchievementRate(recordedRows, kcalGoal),
    }
}

export function addDays(dateStr: string, days: number): string {
    const d = new Date(`${dateStr}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().slice(0, 10)
}

function formatMD(dateStr: string): string {
    const [, m, d] = dateStr.split("-")
    return `${parseInt(m)}/${parseInt(d)}`
}

interface DayPoint {
    date: string // "M/D" label
    rawDate: string // "YYYY-MM-DD"
    kcal: number | null
    proteinG: number | null
    carbsG: number | null
    fatG: number | null
}

export function buildChartData(rows: DietDailyAggregationResponse[], from: string, to: string): DayPoint[] {
    const map = new Map(rows.filter((row) => row.count > 0).map((r) => [r.date, r]))
    const points: DayPoint[] = []
    let cursor = from
    while (cursor <= to) {
        const row = map.get(cursor)
        points.push({
            date: formatMD(cursor),
            rawDate: cursor,
            kcal: row ? row.totalKcal : null,
            proteinG: row ? Number(row.totalProteinG) : null,
            carbsG: row ? Number(row.totalCarbsG) : null,
            fatG: row ? Number(row.totalFatG) : null,
        })
        cursor = addDays(cursor, 1)
    }
    return points
}

/** Leave breathing room around both the goal line and measured values. */
export function kcalChartDomain(values: number[], goal: number | null): [number, number] {
    const points = goal && goal > 0 ? [...values, goal] : values
    if (!points.length) return [0, 2000]
    const min = Math.min(...points)
    const max = Math.max(...points)
    const padding = Math.max(200, (max - min) * 0.25)
    return [Math.max(0, Math.floor(min - padding)), Math.ceil(max + padding)]
}
