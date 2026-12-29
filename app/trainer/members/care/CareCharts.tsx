"use client"

import { type ReactNode, useMemo } from "react"
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import type { CareBody } from "./careContract"
import { dayLabel, kcalText, proteinText, signed, type TrendDay } from "./careModel"

const HAIRLINE = "var(--color-hairline)"
const BRAND = "var(--color-brand)"
const TICK = { fontSize: 12, fill: "var(--color-ink-2)" }
const TOOLTIP = { borderRadius: "6px", border: `1px solid ${HAIRLINE}`, boxShadow: "none", fontSize: "12px", color: "var(--color-ink)" }

const shortDay = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8))}`
const instant = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`)
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/** One series, so its name is the heading above it. The same numbers are in a table for everyone. */
function Figure({ title, aside, label, children }: { title: string; aside?: ReactNode; label: string; children: ReactNode }) {
    return (
        <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <h3 className="text-body-sm font-bold text-ink">{title}</h3>
                {aside}
            </div>
            <div className="h-32 w-full" role="img" aria-label={`${label}. 같은 값이 날짜별 표에 있어요.`}>
                {children}
            </div>
        </div>
    )
}

export function DataTable({ caption, columns, rows }: { caption: string; columns: string[]; rows: { key: string; cells: string[] }[] }) {
    return (
        <details>
            <summary className="min-h-11 cursor-pointer py-2.5 text-body-sm font-medium text-ink">날짜별 표로 보기</summary>
            <div className="overflow-x-auto">
                <table className="w-full text-left text-body-sm tabular-nums">
                    <caption className="sr-only">{caption}</caption>
                    <thead className="text-ink-2">
                        <tr>
                            {columns.map((column, index) => (
                                <th key={column} scope="col" className={`py-1.5 pr-3 font-medium last:pr-0 ${index > 0 ? "text-right" : ""}`}>
                                    {column}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(({ key, cells }) => (
                            <tr key={key} className="border-t border-hairline">
                                {cells.map((cell, index) => (
                                    <td key={columns[index]} className={`py-2 pr-3 last:pr-0 ${index > 0 ? "text-right" : ""}`}>
                                        {cell}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </details>
    )
}

const TREND = {
    sets: { title: "날짜별 세트 수", text: (value: number) => `${value}세트` },
    kcal: { title: "날짜별 공유 열량", text: kcalText },
    proteinG: { title: "날짜별 공유 단백질", text: proteinText },
} as const

/** Bars on a full calendar: a day without a bar is a day without a shared record. */
export function TrendBars({ trend, metric, today }: { trend: TrendDay[]; metric: keyof typeof TREND; today: string }) {
    const { title, text } = TREND[metric]
    if (trend.filter((row) => row[metric] !== null).length < 2) return null
    return (
        <Figure title={title} label={title}>
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 280, height: 128 }}>
                <BarChart data={trend} margin={{ top: 6, right: 4, bottom: 0, left: 0 }} accessibilityLayer={false}>
                    <CartesianGrid vertical={false} stroke={HAIRLINE} />
                    <XAxis
                        dataKey="date"
                        tickFormatter={shortDay}
                        tick={TICK}
                        tickLine={false}
                        axisLine={{ stroke: HAIRLINE }}
                        interval="preserveStartEnd"
                        minTickGap={24}
                        dy={4}
                    />
                    <YAxis tick={TICK} tickLine={false} axisLine={false} width={44} tickCount={4} allowDecimals={false} />
                    <Tooltip
                        formatter={(value) => [text(Number(value)), "공유된 기록"]}
                        labelFormatter={(date) => dayLabel(String(date), today)}
                        cursor={{ fill: "var(--color-surface)" }}
                        contentStyle={TOOLTIP}
                    />
                    <Bar dataKey={metric} fill={BRAND} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
                </BarChart>
            </ResponsiveContainer>
        </Figure>
    )
}

const BODY = [
    { key: "weightKg", title: "체중", unit: "kg" },
    { key: "muscleKg", title: "골격근량", unit: "kg" },
    { key: "bodyFatPct", title: "체지방률", unit: "%" },
] as const

const bodyText = (value: number | null, unit: string) => (value === null ? "기록 없음" : `${Number(value.toFixed(1))}${unit}`)

/** Three measures on three charts. The distance between two points is the time between them. */
export function BodyTrend({ body, today }: { body: CareBody[]; today: string }) {
    const oldestFirst = useMemo(() => [...body].reverse(), [body])
    return (
        <div className="flex flex-col gap-5">
            {BODY.map(({ key, title, unit }) => {
                const points = oldestFirst.flatMap((row) => (row[key] === null ? [] : [{ at: instant(row.date), value: row[key] }]))
                const last = points.at(-1)
                if (!last) return null
                const figures = (
                    <p className="tabular-nums">
                        <span className="text-body font-bold text-ink">{bodyText(last.value, unit)}</span>
                        <span className="ml-2 text-caption text-ink-2">
                            {points.length === 1
                                ? dayLabel(dayOf(last.at), today)
                                : `${dayLabel(dayOf(points[0].at), today)}부터 ${signed(last.value - points[0].value, unit === "%" ? "%p" : unit)}`}
                        </span>
                    </p>
                )
                if (points.length === 1) {
                    return (
                        <div key={key} className="flex flex-wrap items-baseline justify-between gap-x-3">
                            <h3 className="text-body-sm font-bold text-ink">{title}</h3>
                            {figures}
                        </div>
                    )
                }
                return (
                    <Figure key={key} title={title} aside={figures} label={`${title} 추세`}>
                        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 280, height: 128 }}>
                            <LineChart data={points} margin={{ top: 8, right: 10, bottom: 0, left: 0 }} accessibilityLayer={false}>
                                <CartesianGrid vertical={false} stroke={HAIRLINE} />
                                <XAxis
                                    dataKey="at"
                                    type="number"
                                    scale="time"
                                    domain={["dataMin", "dataMax"]}
                                    tickFormatter={(ms) => shortDay(dayOf(Number(ms)))}
                                    tick={TICK}
                                    tickLine={false}
                                    axisLine={{ stroke: HAIRLINE }}
                                    interval="preserveStartEnd"
                                    minTickGap={24}
                                    dy={4}
                                />
                                <YAxis tick={TICK} domain={["auto", "auto"]} tickLine={false} axisLine={false} width={44} tickCount={4} />
                                <Tooltip
                                    formatter={(value) => [bodyText(Number(value), unit), title]}
                                    labelFormatter={(ms) => dayLabel(dayOf(Number(ms)), today)}
                                    cursor={{ stroke: HAIRLINE }}
                                    contentStyle={TOOLTIP}
                                />
                                <Line
                                    type="linear"
                                    dataKey="value"
                                    stroke={BRAND}
                                    strokeWidth={2}
                                    dot={{ r: 4, strokeWidth: 2, fill: "var(--color-ground)", stroke: BRAND }}
                                    activeDot={{ r: 5, fill: BRAND, stroke: "var(--color-ground)", strokeWidth: 2 }}
                                    isAnimationActive={false}
                                />
                            </LineChart>
                        </ResponsiveContainer>
                    </Figure>
                )
            })}
            <DataTable
                caption="신체 기록"
                columns={["날짜", ...BODY.map(({ title }) => title)]}
                rows={body.map((row, index) => ({
                    key: `${row.date}:${index}`,
                    cells: [dayLabel(row.date, today), ...BODY.map(({ key, unit }) => bodyText(row[key], unit))],
                }))}
            />
        </div>
    )
}
