import React from "react"
import { TrendingDown, TrendingUp } from "lucide-react"

interface StatCardProps {
    label: string
    value: string
    unit: string
    /** Kept for API compatibility; body metrics have no good/bad colour, so it is not applied. */
    color?: string
    icon: React.ReactNode
    diff: {
        text: string
        value?: string
        type: "up" | "down" | "none"
    }
}

/**
 * One latest-measurement figure. Up/down is shown with a neutral arrow: for weight or fat,
 * "up" is not automatically good or bad, so no green/red judgement.
 */
export default function StatCard({ label, value, unit, icon, diff }: StatCardProps) {
    return (
        <div className="flex min-w-0 flex-col gap-1 rounded-control bg-surface px-2 py-3 sm:gap-2 sm:p-5">
            <div className="flex items-center gap-1 text-ink-2">
                <span className="hidden size-4 shrink-0 min-[380px]:block [&_svg]:size-4" aria-hidden>
                    {icon}
                </span>
                <span className="truncate text-caption font-medium">{label}</span>
            </div>

            <p className="flex flex-wrap items-baseline">
                <span className="text-title-sm font-extrabold sm:text-headline tabular-nums text-ink">{value}</span>
                <span className="ml-0.5 text-caption font-medium text-ink-2">{unit}</span>
            </p>

            <p className="flex flex-wrap items-center gap-0.5 text-caption tabular-nums text-ink-2">
                {diff.type === "up" && <TrendingUp size={15} className="hidden min-[400px]:block" aria-hidden />}
                {diff.type === "down" && <TrendingDown size={15} className="hidden min-[400px]:block" aria-hidden />}
                <span>{diff.value ? `${diff.value} ${diff.text}` : diff.text}</span>
            </p>
        </div>
    )
}
