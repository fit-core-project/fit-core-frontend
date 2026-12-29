"use client"

import { useAiStatus, type AiStatus } from "@/components/AiStatusIndicator"
import { Notice } from "@/components/ui"
import { ManualRecording } from "./AiBudgetCard"
import type { AiBudget } from "./AiBudgetStatus"
import type { BudgetFeature } from "./contract"
import { memberLock } from "./memberBudget"

/** The health check reports a lost connection as "down" too, so the wording does not claim to know which one it is. */
const COPY: Partial<Record<AiStatus, { title: string; body: string }>> = {
    down: {
        title: "AI 서버가 응답하지 않아요",
        body: "지금 보내면 실패하거나 AI 없이 만든 기본 결과가 올 수 있어요. 그래도 횟수에 포함될 수 있어요.",
    },
    limited: {
        title: "AI가 일부만 동작하고 있어요",
        body: "지금 보내면 AI 없이 만든 기본 결과가 올 수 있어요. 그래도 횟수에 포함될 수 있어요.",
    },
}

/**
 * For the AI screens, where the header with its status dot is hidden. It only informs: the server has fallbacks and the
 * health check can be wrong, so sending stays possible. Hidden while the budget already explains why AI is closed.
 */
export function AiOutageNotice({ view, features }: { view: AiBudget["view"]; features: readonly BudgetFeature[] }) {
    // Kept while the counts reload, so the notice does not blink after every request.
    const open = view.status === "loading" || (view.status === "ready" && memberLock(view.budget) === null)
    return open ? <LiveOutage features={features} /> : null
}

function LiveOutage({ features }: { features: readonly BudgetFeature[] }) {
    return <OutageView status={useAiStatus()} features={features} />
}

export function OutageView({ status, features }: { status: AiStatus; features: readonly BudgetFeature[] }) {
    const copy = COPY[status]
    if (!copy) return null
    return (
        <Notice title={copy.title}>
            <p>{copy.body} 상태는 자동으로 다시 확인해요.</p>
            <ManualRecording features={features} />
        </Notice>
    )
}
