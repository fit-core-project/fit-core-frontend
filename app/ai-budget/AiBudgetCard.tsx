"use client"

import Link from "next/link"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { formatKstDateTime } from "@/app/trainer/format"
import { Notice, Section, Surface } from "@/components/ui"
import { AI_BUDGET_PATH, loadMemberBudget } from "./budgetApi"
import { BudgetClosed, BudgetRefresh } from "./BudgetClosed"
import type { BudgetFeature, FeatureLimit, MemberBudget } from "./contract"
import { dayLabel, FEATURE_LABEL, isSupported, LOCK_COPY, MANUAL_GUIDE, memberLock, remainingLabel } from "./memberBudget"
import { useBudget, type BudgetView } from "./useBudget"

/** The signed-in account's AI requests for today, whatever its role. Renders nothing while the feature flag is off. */
export function AiBudgetCard() {
    const { view, reload } = useBudget(loadMemberBudget)
    if (!isTrainerEnabled()) return null
    const unlimited = view.status === "ready" && view.budget.unlimited
    return (
        <Section title={unlimited ? "오늘 쓴 AI 횟수" : "오늘 남은 AI 횟수"} action={<BudgetRefresh view={view} onRefresh={reload} />}>
            <MemberBudgetView view={view} />
        </Section>
    )
}

export function MemberBudgetView({ view }: { view: BudgetView<MemberBudget> }) {
    return (
        <>
            {view.status === "ready" ? (
                <FeatureCounts budget={view.budget} checkedAt={view.checkedAt} />
            ) : (
                <BudgetClosed view={view} loginPath={AI_BUDGET_PATH} />
            )}
            {(view.status === "ready" || view.status === "failed") && (
                <Surface tone="sunken" className="text-body-sm text-ink">
                    <ManualRecording features={["ROUTINE", "DIET", "WORKOUT"]} />
                </Surface>
            )}
        </>
    )
}

function FeatureCounts({ budget, checkedAt }: { budget: MemberBudget; checkedAt: number }) {
    const lock = memberLock(budget)
    const usage = ({ limit, used }: FeatureLimit) => (budget.unlimited ? `오늘 ${used}회 사용` : `하루 ${limit}회 중 ${used}회 사용`)
    return (
        <>
            {lock && <Notice title={LOCK_COPY[lock].title}>{LOCK_COPY[lock].body}</Notice>}
            {budget.limits.length > 0 && (
                <Surface padded={false}>
                    <ul className="divide-y divide-hairline">
                        {budget.limits.map((item) => (
                            <li key={item.feature} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                                <div className="min-w-0">
                                    <p className="text-body font-bold text-ink">{FEATURE_LABEL[item.feature]}</p>
                                    <p className="text-body-sm tabular-nums text-ink-2">
                                        {isSupported(item.feature) ? usage(item) : MANUAL_GUIDE[item.feature].text}
                                    </p>
                                </div>
                                <p className="shrink-0 text-right text-body-sm font-bold tabular-nums text-ink">
                                    {remainingLabel(budget, item.feature)}
                                </p>
                            </li>
                        ))}
                    </ul>
                </Surface>
            )}
            <p className="text-body-sm text-ink-2">
                {dayLabel(budget.dayKst)} 기준이고, 한국 시간 자정에 새로 시작해요. 횟수는 AI에 보낸 요청 수예요.{" "}
                {budget.unlimited
                    ? "이 계정에는 하루 횟수 제한이 없지만, 서비스 전체 이용 한도에 도달하거나 선불 공용 예산이 다 되면 AI가 멈출 수 있어요."
                    : "횟수가 남아 있어도 전체 AI 예산이 다 되면 AI가 멈출 수 있어요."}{" "}
                남은 예산이 얼마인지는 이 화면에서 알 수 없어요.
            </p>
            <p className="text-caption tabular-nums text-ink-2">{formatKstDateTime(new Date(checkedAt).toISOString())}에 서버에서 확인한 횟수예요.</p>
        </>
    )
}

/** Recording by hand never depends on the AI budget. */
export function ManualRecording({ features }: { features: readonly BudgetFeature[] }) {
    const recording = features.filter((feature) => MANUAL_GUIDE[feature].link)
    if (!recording.length) return features.length === 1 ? <p className="mt-2">{MANUAL_GUIDE[features[0]].text}</p> : null
    return (
        <div className="mt-3">
            <p className="font-bold">직접 기록은 계속 쓸 수 있어요</p>
            <ul className="mt-1 flex flex-col gap-1">
                {recording.map((feature) => {
                    const { text, link } = MANUAL_GUIDE[feature]
                    return (
                        <li key={feature}>
                            {text}
                            {link && (
                                <Link
                                    href={link.href}
                                    className="ml-1 inline-flex min-h-11 items-center font-bold text-ink underline underline-offset-2"
                                >
                                    {link.label}
                                </Link>
                            )}
                        </li>
                    )
                })}
            </ul>
        </div>
    )
}
