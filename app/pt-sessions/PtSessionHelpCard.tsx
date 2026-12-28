"use client"

import { Section } from "@/components/ui"
import { RefreshButton } from "@/app/trainer/shared"
import { isPtSessionsAvailable } from "./ptSessionApi"
import type { PtSessionState } from "./ptSessionStore"
import { resetKey, SessionAlerts, SummaryFigures, SummaryGate, usePtSession, type PtSessionProps } from "./PtSummary"

/** Read-only answer card for the trainer helper: the same API figures, no writes and no history. */
export function PtSessionHelpCard(props: PtSessionProps) {
    if (!isPtSessionsAvailable() || !props.linkId || !props.actorKey) return null
    return <ConnectedCard key={resetKey(props)} {...props} />
}

function ConnectedCard({ linkId, onAccessLost, revision }: PtSessionProps) {
    // Always the reader's store, whatever the role: it refuses every write.
    const { store, state } = usePtSession(linkId, "MEMBER", onAccessLost, revision)
    return <PtSessionHelpCardView state={state} reload={store.reload} />
}

export function PtSessionHelpCardView({ state, reload }: { state: PtSessionState; reload: () => void }) {
    return (
        <Section title="PT 수업 요약" action={state.summary && <RefreshButton resource={{ loading: state.refreshing, reload }} label="PT 수업 요약" />}>
            <SummaryGate state={state} reload={reload}>
                {(summary) => (
                    <div className="flex min-w-0 flex-col gap-3">
                        <SessionAlerts summary={summary} />
                        <SummaryFigures summary={summary} />
                        <p className="text-caption text-ink-2">출처: PT 수업 관리의 현재 집계. 여기서는 볼 수만 있어요.</p>
                    </div>
                )}
            </SummaryGate>
        </Section>
    )
}
