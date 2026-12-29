"use client"

import { useCallback } from "react"
import ptSessionApi, { isPtSessionsAvailable } from "@/app/pt-sessions/ptSessionApi"
import { lessonCount } from "@/app/pt-sessions/ptSessionText"
import { useAccountResource } from "../useAccountResource"

/**
 * What is still open between the two before the link is paused, ended or changed. It informs and never blocks: a failed look
 * must not keep anybody in a connection.
 */
export function LeaveFacts({ accountId, linkId, viewer }: { accountId: string; linkId: string; viewer: "TRAINER" | "MEMBER" }) {
    if (!isPtSessionsAvailable()) return null
    return <Facts key={linkId} accountId={accountId} linkId={linkId} viewer={viewer} />
}

function Facts({ accountId, linkId, viewer }: { accountId: string; linkId: string; viewer: "TRAINER" | "MEMBER" }) {
    const load = useCallback((id: string) => ptSessionApi.summary(id, linkId, new AbortController().signal), [linkId])
    const { data, error } = useAccountResource(accountId, load)

    if (data === null) {
        return (
            <p role="status" className="mb-3 text-body-sm text-ink-2">
                {error ? "PT 잔여 횟수와 일정을 확인하지 못했어요. PT 캘린더에서 먼저 확인해 주세요." : "PT 잔여 횟수와 일정을 확인하고 있어요…"}
            </p>
        )
    }
    const { remaining, futureConfirmed, weekPending, unprocessedCount } = data
    if (!remaining && futureConfirmed === 0 && weekPending === 0 && unprocessedCount === 0) return null
    return (
        <div role="status" className="mb-3 rounded-control bg-surface px-4 py-3 text-body-sm text-ink">
            <p className="font-bold tabular-nums">
                {[`PT 잔여 ${lessonCount(remaining)}`, `앞으로 확정 ${futureConfirmed}건`, viewer === "TRAINER" && `결과 미입력 ${unprocessedCount}건`]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
            <p className="mt-1">
                {viewer === "TRAINER"
                    ? unprocessedCount > 0
                        ? "끝난 수업의 결과를 먼저 넣어 주세요. 남은 횟수와 앞으로의 수업은 회원과 미리 정리해 주세요."
                        : "남은 횟수와 앞으로의 수업은 회원과 미리 정리해 주세요."
                    : "남은 횟수는 다른 트레이너에게 넘어가지 않아요. 앞으로의 수업과 함께 트레이너와 먼저 정리해 주세요."}
            </p>
        </div>
    )
}
