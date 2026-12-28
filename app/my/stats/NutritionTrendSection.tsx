"use client"

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import dietApiClient from "@/lib/api/diet/dietApiClient"
import nutritionTargetApiClient from "@/lib/api/nutrition/nutritionTargetApiClient"
import type { DietDailyAggregationResponse, NutritionTarget } from "@/types/project"
import { getKstToday } from "@/utils/date"
import { Button, Notice, Section, Skeleton, Surface, ToggleChip } from "@/components/ui"
import { addDays, buildChartData, kcalChartDomain, summarizeNutritionTrend } from "./nutritionTrendData"

type Period = 7 | 30

// CSS variables keep the SVG and the summary in sync.
const INK = "var(--color-ink)"
const INK_2 = "var(--color-ink-2)"
const FAT_COLOR = "var(--color-line-legs)"
const HAIRLINE = "var(--color-hairline)"
const CARBS_COLOR = "var(--color-brand)"
const DANGER = "var(--color-danger)"

const TICK = { fontSize: 12, fill: INK_2 }

const CHART_STYLE = {
    borderRadius: "6px",
    border: `1px solid ${HAIRLINE}`,
    boxShadow: "none",
    fontSize: "12px",
    color: INK,
    padding: "6px 10px",
}

// Dash patterns differentiate series without relying on colour.
const MACRO_SERIES = [
    { key: "carbsG", label: "탄수화물", color: CARBS_COLOR, dash: undefined },
    { key: "proteinG", label: "단백질", color: "var(--color-line-pull)", dash: "6 3" },
    { key: "fatG", label: "지방", color: FAT_COLOR, dash: "2 3" },
] as const

function LegendSwatch({ color, dash }: { color: string; dash?: string }) {
    return (
        <svg width="20" height="8" aria-hidden className="shrink-0">
            <line x1="0" y1="4" x2="20" y2="4" stroke={color} strokeWidth="2" strokeDasharray={dash} />
        </svg>
    )
}

export default function NutritionTrendSection() {
    const [period, setPeriod] = useState<Period>(7)
    const [rows, setRows] = useState<DietDailyAggregationResponse[]>([])
    const [target, setTarget] = useState<NutritionTarget | null>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(false)
    // Only the latest request may update state; a slow 30-day response must not overwrite the 7-day view.
    const requestIdRef = useRef(0)

    const { from, to } = useMemo(() => {
        const today = getKstToday()
        return { from: addDays(today, -(period - 1)), to: today }
    }, [period])

    const fetchData = useCallback(() => {
        const requestId = ++requestIdRef.current
        const isCurrent = () => requestIdRef.current === requestId
        startTransition(() => {
            setLoading(true)
            setError(false)
        })
        dietApiClient
            .getDailySummary(from, to)
            .then((data) => {
                if (isCurrent()) startTransition(() => setRows(data ?? []))
            })
            .catch(() => {
                if (!isCurrent()) return
                startTransition(() => {
                    setRows([])
                    setError(true)
                })
            })
            .finally(() => {
                if (isCurrent()) startTransition(() => setLoading(false))
            })
    }, [from, to])

    useEffect(() => {
        fetchData()
    }, [fetchData])

    // Unmount: invalidate any in-flight request.
    useEffect(
        () => () => {
            requestIdRef.current += 1
        },
        []
    )

    useEffect(() => {
        nutritionTargetApiClient
            .getTarget()
            .then((t) => startTransition(() => setTarget(t)))
            .catch(() => {})
    }, [])

    const chartData = useMemo(() => buildChartData(rows, from, to), [rows, from, to])

    const kcalGoal = target?.kcalGoal ?? null

    // Filtered to from..to; a day counts toward achievement only when intake is within 90%~110% of the kcal goal.
    const {
        recordedRows,
        avgKcal,
        avgProteinG: avgProtein,
        avgCarbsG: avgCarbs,
        avgFatG: avgFat,
        achievementRate,
    } = useMemo(() => summarizeNutritionTrend(rows, from, to, kcalGoal), [rows, from, to, kcalGoal])

    const kcalValues = recordedRows.map((r) => r.totalKcal)
    const kcalDomain = kcalChartDomain(kcalValues, kcalGoal)

    const stats = [
        { label: "칼로리", value: avgKcal?.toLocaleString(), unit: "kcal" },
        { label: "탄수화물", value: avgCarbs, unit: "g" },
        { label: "단백질", value: avgProtein, unit: "g" },
        { label: "지방", value: avgFat, unit: "g" },
    ]

    return (
        <Section
            id="nutrition-trend"
            title="식단 추세"
            action={
                <div className="flex gap-1.5" role="group" aria-label="기간">
                    {([7, 30] as Period[]).map((p) => (
                        <ToggleChip key={p} pressed={period === p} onClick={() => setPeriod(p)}>
                            {p}일
                        </ToggleChip>
                    ))}
                </div>
            }
        >
            {error ? (
                <Notice tone="danger" title="식단 추세를 불러오지 못했어요">
                    <span className="flex flex-col gap-2">
                        <span>연결을 확인하고 다시 불러와 주세요.</span>
                        <Button variant="secondary" onClick={fetchData} className="self-start">
                            다시 불러오기
                        </Button>
                    </span>
                </Notice>
            ) : (
                <>
                    <Surface className="flex flex-col gap-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <p className="text-body-sm font-medium text-ink">
                                {period}일 평균
                                {recordedRows.length > 0 && (
                                    <span className="ml-1 font-normal text-ink-2">({recordedRows.length}일 기준)</span>
                                )}
                            </p>
                            {achievementRate !== null && (
                                <p className="text-body-sm text-ink-2">
                                    목표 달성률 <span className="font-bold tabular-nums text-ink">{achievementRate}%</span>
                                </p>
                            )}
                        </div>

                        {achievementRate !== null && (
                            <p className="-mt-1 text-caption text-ink-2">목표 달성률은 목표 칼로리의 90~110%를 먹은 날의 비율이에요.</p>
                        )}
                        {loading ? (
                            <Skeleton className="h-12 w-full" />
                        ) : recordedRows.length === 0 ? (
                            <p className="py-2 text-center text-body-sm text-ink-2">
                                이 기간에 식단 기록이 없어요. 식단을 기록하면 평균이 보여요.
                            </p>
                        ) : (
                            <dl className="grid grid-cols-2 gap-y-4 rounded-control bg-surface py-4 sm:grid-cols-4">
                                {stats.map((stat) => (
                                    <div key={stat.label} className="flex flex-col items-center gap-0.5 px-1">
                                        <dt className="text-caption text-ink-2">{stat.label}</dt>
                                        <dd className="text-body font-bold tabular-nums text-ink">
                                            {stat.value}
                                            <span className="ml-0.5 text-caption font-normal text-ink-2">{stat.unit}</span>
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        )}
                    </Surface>

                    {(loading || recordedRows.length > 0) && (
                        <>
                            <Surface className="flex flex-col gap-2">
                                <p className="text-body-sm font-medium text-ink">
                                    칼로리
                                    {kcalGoal && (
                                        <span className="ml-3 inline-flex items-center gap-1.5 font-normal text-ink-2">
                                            <LegendSwatch color={DANGER} dash="5 3" />
                                            목표 {kcalGoal.toLocaleString()} kcal
                                        </span>
                                    )}
                                </p>
                                {loading ? (
                                    <Skeleton className="h-52 w-full sm:h-64" />
                                ) : (
                                    <div className="h-52 w-full sm:h-64">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <LineChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                                                <CartesianGrid vertical={false} stroke={HAIRLINE} />
                                                <XAxis
                                                    dataKey="date"
                                                    tick={TICK}
                                                    tickLine={false}
                                                    axisLine={{ stroke: HAIRLINE }}
                                                    interval="preserveStartEnd"
                                                    minTickGap={8}
                                                    dy={4}
                                                />
                                                <YAxis
                                                    tick={TICK}
                                                    domain={kcalDomain}
                                                    tickLine={false}
                                                    axisLine={false}
                                                    width={44}
                                                    tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v))}
                                                />
                                                {kcalGoal && (
                                                    <ReferenceLine y={kcalGoal} stroke={DANGER} strokeDasharray="5 3" strokeWidth={1.5} />
                                                )}
                                                <Tooltip
                                                    formatter={(value) => [`${Number(value).toLocaleString()} kcal`, "칼로리"]}
                                                    labelFormatter={(_, payload) => payload?.[0]?.payload?.rawDate ?? ""}
                                                    contentStyle={CHART_STYLE}
                                                    itemStyle={{ color: INK }}
                                                    cursor={{ stroke: HAIRLINE }}
                                                />
                                                <Line
                                                    type="monotone"
                                                    dataKey="kcal"
                                                    stroke="var(--color-brand)"
                                                    strokeWidth={2}
                                                    dot={{ r: 3, strokeWidth: 2, fill: "#fff", stroke: "var(--color-brand)" }}
                                                    activeDot={{ r: 5, fill: "var(--color-brand)", stroke: "#fff", strokeWidth: 2 }}
                                                    connectNulls={false}
                                                    isAnimationActive={false}
                                                />
                                            </LineChart>
                                        </ResponsiveContainer>
                                    </div>
                                )}
                            </Surface>

                            <Surface className="flex flex-col gap-2">
                                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                    <p className="text-body-sm font-medium text-ink">탄수화물·단백질·지방</p>
                                    <ul className="flex flex-wrap gap-3 text-caption text-ink-2" aria-label="범례">
                                        {MACRO_SERIES.map((series) => (
                                            <li key={series.key} className="flex items-center gap-1.5">
                                                <LegendSwatch color={series.color} dash={series.dash} />
                                                {series.label}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                                {loading ? (
                                    <Skeleton className="h-52 w-full sm:h-64" />
                                ) : (
                                    <div className="h-52 w-full sm:h-64">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <LineChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                                                <CartesianGrid vertical={false} stroke={HAIRLINE} />
                                                <XAxis
                                                    dataKey="date"
                                                    tick={TICK}
                                                    tickLine={false}
                                                    axisLine={{ stroke: HAIRLINE }}
                                                    interval="preserveStartEnd"
                                                    minTickGap={8}
                                                    dy={4}
                                                />
                                                <YAxis
                                                    tick={TICK}
                                                    tickLine={false}
                                                    axisLine={false}
                                                    width={44}
                                                    tickFormatter={(v) => `${v}g`}
                                                />
                                                <Tooltip
                                                    formatter={(value, name) => {
                                                        const label =
                                                            name === "carbsG" ? "탄수화물" : name === "proteinG" ? "단백질" : "지방"
                                                        return [`${Number(value).toFixed(1)}g`, label]
                                                    }}
                                                    labelFormatter={(_, payload) => payload?.[0]?.payload?.rawDate ?? ""}
                                                    contentStyle={CHART_STYLE}
                                                    itemStyle={{ color: INK }}
                                                    cursor={{ stroke: HAIRLINE }}
                                                />
                                                {MACRO_SERIES.map((series) => (
                                                    <Line
                                                        key={series.key}
                                                        type="monotone"
                                                        dataKey={series.key}
                                                        stroke={series.color}
                                                        strokeWidth={2}
                                                        strokeDasharray={series.dash}
                                                        dot={{ r: 2.5, fill: "#fff", stroke: series.color, strokeWidth: 1.5 }}
                                                        connectNulls={false}
                                                        isAnimationActive={false}
                                                    />
                                                ))}
                                            </LineChart>
                                        </ResponsiveContainer>
                                    </div>
                                )}
                            </Surface>
                            {!loading && (
                                <details className="rounded-control border border-hairline px-4">
                                    <summary className="cursor-pointer py-3 text-body-sm font-bold">날짜별 섭취량 표로 보기</summary>
                                    <div className="overflow-x-auto pb-3">
                                        <table className="w-full text-right text-caption tabular-nums">
                                            <caption className="sr-only">식단을 기록한 날의 칼로리와 영양소</caption>
                                            <thead>
                                                <tr>
                                                    {["날짜", "kcal", "탄수화물(g)", "단백질(g)", "지방(g)"].map((label) => (
                                                        <th key={label} scope="col" className="px-1 py-2 first:text-left">
                                                            {label}
                                                        </th>
                                                    ))}
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {chartData
                                                    .filter((d) => d.kcal !== null)
                                                    .reverse()
                                                    .map((day) => (
                                                        <tr key={day.rawDate} className="border-t border-hairline">
                                                            <th scope="row" className="py-2 text-left">
                                                                <time dateTime={day.rawDate}>{day.date}</time>
                                                            </th>
                                                            {[day.kcal, day.carbsG, day.proteinG, day.fatG].map((value, i) => (
                                                                <td key={i} className="px-1">
                                                                    {value}
                                                                </td>
                                                            ))}
                                                        </tr>
                                                    ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </details>
                            )}
                        </>
                    )}
                </>
            )}
        </Section>
    )
}
