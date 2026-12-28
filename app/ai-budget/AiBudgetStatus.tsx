"use client"

import { Button, ButtonLink, Notice } from "@/components/ui"
import { ManualRecording } from "./AiBudgetCard"
import { closedCopy } from "./BudgetClosed"
import { loadMemberBudget } from "./budgetApi"
import type { BudgetFeature, MemberBudget } from "./contract"
import { answeredInDemo, canUse, exhausted, FEATURE_LABEL, featureNames, LOCK_COPY, memberLock } from "./memberBudget"
import { useBudget, type BudgetView } from "./useBudget"

export interface AiBudget {
    view: BudgetView<MemberBudget>
    /** True only after the server confirmed every named feature. Always false in demo mode and with the flag off. */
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

/** One line of remaining counts, or why AI is locked and how to record by hand. */
export function AiBudgetStatus({ budget, features }: { budget: Pick<AiBudget, "view" | "reload">; features: readonly BudgetFeature[] }) {
    const { view, reload } = budget

    if (view.status === "loading") {
        return (
            <p role="status" className="text-caption text-ink-2">
                {closedCopy(view).title}
            </p>
        )
    }
    if (view.status === "session" && view.gate === "demo") {
        const locked = features.filter((feature) => !answeredInDemo(feature))
        return locked.length === 0 ? null : (
            <Notice title={`테스트 모드에서는 쓸 수 없어요: ${featureNames(locked)}`}>
                <ManualRecording features={locked} />
            </Notice>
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
    if (lock) {
        return (
            <Notice title={LOCK_COPY[lock].title}>
                <p>{LOCK_COPY[lock].body}</p>
                {lock === "unapproved" && <ButtonLink className="mt-2" href="/trainer/members">회원 신청과 상태 보기</ButtonLink>}
                <ManualRecording features={features} />
            </Notice>
        )
    }

    const used = exhausted(view.budget, features)
    // Voice needs both the primary feature and the speech allowance.
    const left = used.includes(features[0]) ? [] : view.budget.limits.filter((item) => features.includes(item.feature) && !used.includes(item.feature))
    return (
        <>
            {used.length > 0 && (
                <Notice title={`오늘은 더 쓸 수 없어요: ${featureNames(used)}`}>
                    <p>한국 시간 자정이 지나면 횟수가 새로 시작돼요.</p>
                    <ManualRecording features={used.includes(features[0]) ? [features[0]] : used} />
                </Notice>
            )}
            {left.length > 0 && (
                <p role="status" className="text-caption tabular-nums text-ink-2">
                    오늘 남은 횟수: {left.map((item) => `${FEATURE_LABEL[item.feature]} ${item.remaining}회`).join(" · ")}
                </p>
            )}
        </>
    )
}
