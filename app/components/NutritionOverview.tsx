import type { DietSummaryResponse, NutritionTarget } from "@/types/project"

export default function NutritionOverview({ summary, target }: { summary: DietSummaryResponse; target: NutritionTarget | null }) {
    const total = summary.totalKcal ?? 0
    const goal = target?.kcalGoal ?? 0
    const progress = goal > 0 ? Math.min(100, Math.max(0, (total / goal) * 100)) : null
    const macros = [
        { name: "탄수화물", grams: summary.totalCarbsG ?? 0, min: target?.carbsGMin, max: target?.carbsGMax, color: "bg-brand" },
        { name: "단백질", grams: summary.totalProteinG ?? 0, min: target?.proteinGMin, max: target?.proteinGMax, color: "bg-[#049378]" },
        { name: "지방", grams: summary.totalFatG ?? 0, min: target?.fatGMin, max: target?.fatGMax, color: "bg-[#ef873d]" },
    ]
    return (
        <div className="flex flex-col gap-5 short:gap-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                {progress !== null && (
                    <div
                        role="meter"
                        aria-label="목표 대비 칼로리"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(progress)}
                        className="relative size-24 shrink-0 short:size-20 sm:size-28"
                    >
                        <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden>
                            <circle cx="50" cy="50" r="44" fill="none" strokeWidth="10" stroke="var(--color-surface)" />
                            <circle
                                cx="50"
                                cy="50"
                                r="44"
                                fill="none"
                                strokeWidth="10"
                                pathLength="100"
                                stroke={total > goal ? "var(--color-danger)" : "var(--color-brand)"}
                                strokeLinecap="round"
                                strokeDasharray={progress + " 100"}
                                opacity={progress > 0 ? 1 : 0}
                            />
                        </svg>
                        <span className="absolute inset-0 flex items-center justify-center text-title-sm font-extrabold tabular-nums">
                            {Math.round((total / goal) * 100)}%
                        </span>
                    </div>
                )}
                <div className="min-w-0 flex-1 tabular-nums">
                    <p className="text-body-sm font-medium text-ink-2">섭취 칼로리</p>
                    <p className="flex flex-wrap items-baseline gap-x-1.5">
                        <strong className="text-headline font-extrabold tracking-tight">{total.toLocaleString("ko-KR")}</strong>
                        <span className="text-sm text-ink-2">{goal > 0 && "/ " + goal.toLocaleString("ko-KR")} kcal</span>
                    </p>
                    {goal > 0 && (
                        <p className={`mt-1 text-body-sm font-semibold ${total > goal ? "text-danger" : "text-brand"}`}>
                            {Math.abs(Math.round(goal - total)).toLocaleString("ko-KR")} kcal {total > goal ? "넘었어요" : "남았어요"}
                        </p>
                    )}
                </div>
            </div>
            <dl className="flex flex-col gap-3 short:gap-2">
                {macros.map(({ name, grams, min, max, color }) => {
                    const limit = max || min
                    return (
                        <div key={name} className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5">
                            <dt className="text-body-sm font-semibold">{name}</dt>
                            <dd className="text-right text-body-sm tabular-nums">
                                <strong>{grams} g</strong>
                                {!!limit && (
                                    <span className="text-ink-2">
                                        {" "}
                                        / {min && max ? min + "–" + max : min ? min + " 이상" : max + " 이하"} g
                                    </span>
                                )}
                            </dd>
                            {!!limit && (
                                <dd aria-hidden className="col-span-full h-2 overflow-hidden rounded-full bg-surface">
                                    <div
                                        className={`h-full rounded-full ${color}`}
                                        style={{ width: Math.min((grams / limit) * 100, 100) + "%" }}
                                    />
                                </dd>
                            )}
                        </div>
                    )
                })}
            </dl>
        </div>
    )
}
