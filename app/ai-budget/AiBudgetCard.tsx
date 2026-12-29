"use client"

import Link from "next/link"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { formatKstDateTime } from "@/app/trainer/format"
import { cx, Notice, Section, Surface } from "@/components/ui"
import { AI_BUDGET_PATH, loadMemberBudget } from "./budgetApi"
import { BudgetClosed, BudgetRefresh } from "./BudgetClosed"
import { FEATURES, type BudgetFeature, type FeatureLimit, type MemberBudget } from "./contract"
import {
    dayLabel,
    FEATURE_LABEL,
    featureStatus,
    isSupported,
    lockCopy,
    MANUAL_GUIDE,
    memberLock,
    remainingLabel,
    STATUS_LABEL,
    type FeatureStatus,
    type MemberLock,
} from "./memberBudget"
import { useBudget, type BudgetView } from "./useBudget"

/** Where a member asks for a trainer connection, and sees the one there is. */
const CONNECTION_PATH = "/trainer/members"

/** What the signed-in account may use of AI today, whatever its role. Renders nothing while the feature flag is off. */
export function AiBudgetCard() {
    const { view, reload } = useBudget(loadMemberBudget)
    if (!isTrainerEnabled()) return null
    const counts = view.status === "ready" && view.budget.showsCounts
    const title = !counts ? "지금 쓸 수 있는 AI" : view.budget.unlimited ? "오늘 쓴 AI 횟수" : "오늘 남은 AI 횟수"
    return (
        <Section title={title} action={<BudgetRefresh view={view} onRefresh={reload} />}>
            <MemberBudgetView view={view} />
        </Section>
    )
}

export function MemberBudgetView({ view }: { view: BudgetView<MemberBudget> }) {
    return (
        <>
            {view.status !== "ready" ? (
                <BudgetClosed view={view} loginPath={AI_BUDGET_PATH} />
            ) : view.budget.showsCounts ? (
                <FeatureCounts budget={view.budget} checkedAt={view.checkedAt} />
            ) : (
                <FeatureStates budget={view.budget} checkedAt={view.checkedAt} />
            )}
            {(view.status === "ready" || view.status === "failed") && (
                <Surface tone="sunken" className="text-body-sm text-ink">
                    <ManualRecording features={["ROUTINE", "DIET", "WORKOUT"]} />
                </Surface>
            )}
        </>
    )
}

/** Why all of AI is locked. A member without a trainer connection is also shown where to get one. */
export function LockNotice({ budget, lock, features }: { budget: MemberBudget; lock: MemberLock; features?: readonly BudgetFeature[] }) {
    const { title, body } = lockCopy(budget, lock)
    return (
        <Notice title={title}>
            <p>{body}</p>
            {lock === "trainer" && !budget.showsCounts && (
                <Link href={CONNECTION_PATH} className="inline-flex min-h-11 items-center font-bold text-ink underline underline-offset-2">
                    트레이너 연결 보기
                </Link>
            )}
            {features && <ManualRecording features={features} />}
        </Notice>
    )
}

const STATUS_TONE: Partial<Record<FeatureStatus, string>> = { available: "text-line-pull", unsupported: "text-ink-2" }

/** For a member: a state per feature and not one number, whatever the server sent. */
function FeatureStates({ budget, checkedAt }: { budget: MemberBudget; checkedAt: number }) {
    const lock = memberLock(budget)
    const rows = FEATURES.filter((feature) => isSupported(feature) && (lock !== null || budget.availability[feature]))
    return (
        <>
            {lock && <LockNotice budget={budget} lock={lock} />}
            {rows.length > 0 && (
                <Surface padded={false}>
                    <ul className="divide-y divide-hairline">
                        {rows.map((feature) => {
                            const status = featureStatus(budget, feature)
                            return (
                                <li key={feature} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 sm:px-5">
                                    <span className="min-w-0 text-body font-bold text-ink">{FEATURE_LABEL[feature]}</span>
                                    <span className={cx("shrink-0 text-right text-body-sm font-bold", STATUS_TONE[status] ?? "text-ink")}>
                                        {STATUS_LABEL[status]}
                                    </span>
                                </li>
                            )
                        })}
                    </ul>
                </Surface>
            )}
            <p className="text-body-sm text-ink-2">
                ‘오늘 마감’은 한국 시간 자정이 지나면 풀려요. 요청할 때 서버가 한 번 더 확인하기 때문에 ‘사용 가능’이어도 거절될 수 있어요.
            </p>
            <p className="text-caption tabular-nums text-ink-2">{formatKstDateTime(new Date(checkedAt).toISOString())}에 서버에서 확인한 상태예요.</p>
        </>
    )
}

function FeatureCounts({ budget, checkedAt }: { budget: MemberBudget; checkedAt: number }) {
    const lock = memberLock(budget)
    const usage = ({ limit, used }: FeatureLimit) => (budget.unlimited ? `오늘 ${used}회 사용` : `하루 ${limit}회 중 ${used}회 사용`)
    return (
        <>
            {lock && <LockNotice budget={budget} lock={lock} />}
            {budget.sharedAvailableCredits !== undefined && budget.quotaScope === "ACCOUNT" && (
                <Surface tone="sunken">
                    <p className="text-body font-bold text-ink">공유 크레딧 잔액 {budget.sharedAvailableCredits.toLocaleString("ko-KR")}</p>
                    <p className="text-body-sm text-ink-2">활성 회원과 함께 쓰는 잔액이에요. 아래 횟수는 내 계정의 일일 한도예요.</p>
                </Surface>
            )}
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
