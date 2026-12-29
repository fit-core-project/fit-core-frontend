"use client"

import { Button, Notice } from "@/components/ui"
import { LockNotice, ManualRecording } from "./AiBudgetCard"
import { closedCopy } from "./BudgetClosed"
import { loadMemberBudget } from "./budgetApi"
import { FEATURES, type BudgetFeature, type MemberBudget } from "./contract"
import { canUse, countsOf, exhausted, FEATURE_LABEL, featureNames, memberLock, STATUS_LABEL } from "./memberBudget"
import { useBudget, type BudgetView } from "./useBudget"

export interface AiBudget {
    view: BudgetView<MemberBudget>
    /** True only after the server confirmed every named feature. Always false for a demo session and with the flag off. */
    canUse: (...features: BudgetFeature[]) => boolean
    /** Call after each AI request, successful or not. AI stays locked until the new counts arrive. */
    reload: () => void
}

/**
 * For screens that call AI. Check `canUse` wherever a request can start (button, Enter key, retry, example chips) and
 * show <AiBudgetStatus> next to it. This only guides the user: the server has to refuse the request on its own.
 */
export function useAiBudget(): AiBudget {
    const { view, reload } = useBudget(loadMemberBudget)
    return { view, reload, canUse: (...features) => view.status === "ready" && canUse(view.budget, features) }
}

/**
 * One line on what can be used, or why AI is locked and how to record by hand. A member reads a state; an account that may
 * see its own counts reads them here too.
 */
export function AiBudgetStatus({ budget, features }: { budget: Pick<AiBudget, "view" | "reload">; features: readonly BudgetFeature[] }) {
    const { view, reload } = budget

    if (view.status === "loading") {
        return (
            <p role="status" className="text-caption text-ink-2">
                {closedCopy(view).title}
            </p>
        )
    }
    if (view.status !== "ready") {
        const { title, body } = closedCopy(view)
        return (
            <Notice tone={view.status === "failed" ? "danger" : "info"} title={title}>
                <p>{body}</p>
                {view.status === "failed" && (
                    <Button className="my-2" onClick={reload}>
                        다시 확인
                    </Button>
                )}
                {view.status !== "session" && <ManualRecording features={features} />}
            </Notice>
        )
    }

    const lock = memberLock(view.budget)
    if (lock) return <LockNotice budget={view.budget} lock={lock} features={features} />

    const { unlimited, showsCounts } = view.budget
    const used = exhausted(view.budget, features)
    // A feature the server did not name is closed as well, but not for today only.
    const today = !unlimited && used.every((feature) => view.budget.availability[feature] === "closed")
    // Voice needs both the primary feature and the speech allowance.
    const left = used.includes(features[0]) ? [] : FEATURES.filter((feature) => features.includes(feature) && !used.includes(feature))
    return (
        <>
            {used.length > 0 && (
                <Notice title={`${today ? "오늘은 더" : "지금은"} 쓸 수 없어요: ${featureNames(used)}`}>
                    {today && <p>한국 시간 자정이 지나면 {showsCounts ? "횟수가 새로 시작돼요" : "다시 쓸 수 있어요"}.</p>}
                    <ManualRecording features={used.includes(features[0]) ? [features[0]] : used} />
                </Notice>
            )}
            {left.length > 0 && (
                <p role="status" className="text-caption tabular-nums text-ink-2">
                    {!showsCounts
                        ? `${STATUS_LABEL.available}: ${featureNames(left)}`
                        : unlimited
                          ? `하루 횟수 무제한: ${featureNames(left)}. 서비스 전체 한도와 예산은 적용돼요.`
                          : `오늘 남은 횟수: ${left.map((feature) => `${FEATURE_LABEL[feature]} ${countsOf(view.budget, feature)?.remaining ?? 0}회`).join(" · ")}`}
                </p>
            )}
        </>
    )
}
