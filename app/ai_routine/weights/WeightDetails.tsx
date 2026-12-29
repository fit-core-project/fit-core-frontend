import Link from "next/link"
import type { WeightRecentSet, WeightRecommendation } from "@/types/routine"
import { formatWeight, type WeightUnit } from "@/utils/workoutSets"

export const EQUIPMENT_PATH = "/my/equipment"

export function EquipmentLink({ children = "내 장비와 중량 관리" }: { children?: string }) {
    return (
        <Link href={EQUIPMENT_PATH} className="inline-flex min-h-11 items-center self-start font-bold text-brand underline underline-offset-2">
            {children}
        </Link>
    )
}

const dayLabel = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`

const recentLabel = (set: WeightRecentSet, unit: WeightUnit) =>
    [`${set.weightKg === null ? "" : `${formatWeight(set.weightKg, unit)} × `}${set.reps}회`, set.rir !== null && `여유 ${set.rir}회`].filter(Boolean).join(" · ")

/** Everything the server gave as grounds, plus the way to the gear its loads are based on. */
export function WeightDetails({ recommendation, unit }: { recommendation: WeightRecommendation; unit: WeightUnit }) {
    const { reasons, recent } = recommendation
    return (
        <div className="flex flex-col gap-2 text-body-sm text-ink-2">
            {reasons.length > 0 ? (
                <ul className="flex list-disc flex-col gap-1 pl-4">
                    {reasons.map((reason, index) => (
                        <li key={index}>{reason}</li>
                    ))}
                </ul>
            ) : (
                <p>이번 추천에는 설명이 없어요.</p>
            )}
            {recent.length > 0 && (
                <div>
                    <p className="font-bold text-ink">참고한 최근 기록</p>
                    <ul className="tabular-nums">
                        {recent.map((set, index) => (
                            <li key={index} className="flex justify-between gap-3 py-0.5">
                                <span>{dayLabel(set.date)}</span>
                                <span className="text-right">{recentLabel(set, unit)}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            <EquipmentLink />
        </div>
    )
}
