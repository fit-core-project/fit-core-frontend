"use client"

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { formatKg, type ProgressPoint } from "./weightModel"

const INK = "var(--color-ink)"
const HAIRLINE = "var(--color-hairline)"
const BRAND = "var(--color-brand)"
const TICK = { fontSize: 12, fill: "var(--color-ink-2)" }

const shortDay = (ymd: string) => ymd.slice(5).replace("-", "/")

/** One series, so its name is the title above it. The same numbers are in the table below for everyone. */
export function ProgressChart({ points, label }: { points: ProgressPoint[]; label: string }) {
    return (
        <div>
            <div className="h-40 w-full" role="img" aria-label={`${label}. 같은 값이 아래 표에 있어요.`}>
                <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={points} margin={{ top: 8, right: 10, bottom: 0, left: 0 }} accessibilityLayer={false}>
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
                        <YAxis tick={TICK} domain={["auto", "auto"]} tickLine={false} axisLine={false} width={44} />
                        <Tooltip
                            formatter={(value) => [formatKg(Number(value)), "실제 무게"]}
                            cursor={{ stroke: HAIRLINE }}
                            contentStyle={{ borderRadius: "6px", border: `1px solid ${HAIRLINE}`, boxShadow: "none", fontSize: "12px", color: INK }}
                        />
                        <Line
                            type="linear"
                            dataKey="weightKg"
                            stroke={BRAND}
                            strokeWidth={2}
                            dot={{ r: 4, strokeWidth: 2, fill: "var(--color-ground)", stroke: BRAND }}
                            activeDot={{ r: 5, fill: BRAND, stroke: "var(--color-ground)", strokeWidth: 2 }}
                            isAnimationActive={false}
                        />
                    </LineChart>
                </ResponsiveContainer>
            </div>
            <details>
                <summary className="min-h-11 cursor-pointer py-2.5 text-body-sm font-medium text-ink">날짜별 표로 보기</summary>
                <table className="w-full text-left text-body-sm tabular-nums">
                    <caption className="sr-only">{label}</caption>
                    <thead className="text-ink-2">
                        <tr>
                            <th scope="col" className="py-1.5 font-medium">
                                날짜
                            </th>
                            <th scope="col" className="py-1.5 text-right font-medium">
                                무게
                            </th>
                            <th scope="col" className="py-1.5 text-right font-medium">
                                횟수
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {[...points].reverse().map(({ date, weightKg, reps }) => (
                            <tr key={date} className="border-t border-hairline">
                                <td className="py-2">{date.replaceAll("-", ". ")}</td>
                                <td className="py-2 text-right font-bold">{formatKg(weightKg)}</td>
                                <td className="py-2 text-right">{reps === null ? "기록 없음" : `${reps}회`}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </details>
        </div>
    )
}
