import type { ReactNode } from "react"
import { Button, Notice, Skeleton, Surface } from "@/components/ui"
import type { InviteKind } from "@/lib/invite/inviteCode"
import type { InviteProblem } from "@/lib/invite/invitationApi"
import { expiryText, inviteProblemText, inviteText } from "./inviteCopy"
import type { PreviewState } from "./useInvitePreview"

/** Failures after which signing up can still work: the server checks the invitation again then. */
const MAY_GO_ON = ["signIn", "forbidden"]
export const mayGoOn = (state: PreviewState): boolean =>
    state.status === "ready" || state.status === "none" || (state.status === "failed" && MAY_GO_ON.includes(state.problem.kind))

export const kindOf = (state: PreviewState, isDelegation: boolean): InviteKind | null =>
    isDelegation ? "DELEGATION" : state.status === "ready" ? state.preview.kind : null

export function InviteProblemNotice({ problem, children }: { problem: InviteProblem; children?: ReactNode }) {
    const { title, body } = inviteProblemText(problem)
    return (
        <Notice tone="danger" title={title}>
            <p>{body}</p>
            {children && <div className="mt-2">{children}</div>}
        </Notice>
    )
}

/** Who invited, to what, and until when. */
export function InviteCard({ kind, inviterName, expiresAt }: { kind: InviteKind | null; inviterName: string; expiresAt: string | null }) {
    const { title, body } = inviteText(kind, inviterName)
    const expiry = expiryText(expiresAt)
    return (
        <Surface tone="sunken">
            <h2 className="text-title-sm font-bold text-balance text-ink">{title}</h2>
            <p className="mt-1 text-body-sm text-ink-2">{body}</p>
            {expiry && <p className="mt-2 text-caption text-ink-2">{expiry}</p>}
        </Surface>
    )
}

/** The invitation while it is checked, once it is known, or why it cannot be used. */
export function InvitePreviewCard({ state, isDelegation, onRetry }: { state: PreviewState; isDelegation: boolean; onRetry: () => void }) {
    if (state.status === "loading") {
        return (
            <div role="status">
                <span className="sr-only">초대를 확인하고 있어요</span>
                <Skeleton className="h-28 w-full rounded-panel" />
            </div>
        )
    }
    if (state.status === "failed" && !mayGoOn(state)) {
        return (
            <InviteProblemNotice problem={state.problem}>
                {state.problem.kind !== "invalid" && <Button onClick={onRetry}>다시 확인</Button>}
            </InviteProblemNotice>
        )
    }
    const preview = state.status === "ready" ? state.preview : null
    return <InviteCard kind={kindOf(state, isDelegation)} inviterName={preview?.inviterName ?? ""} expiresAt={preview?.expiresAt ?? null} />
}
