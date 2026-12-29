"use client"

import { useCallback, useEffect, useState } from "react"
import { invitationApi, inviteProblem, type InvitePreview, type InviteProblem } from "@/lib/invite/invitationApi"
import { isDelegationToken, type HeldInvite } from "@/lib/invite/inviteCode"

export type PreviewState =
    | { status: "loading" }
    | { status: "ready"; preview: InvitePreview }
    | { status: "failed"; problem: InviteProblem }
    /** No code, or a token the invitation server does not know. */
    | { status: "none" }

/** Asks what the code is good for, without using it up, each time it comes in. `accountId`: who is signed in, or null. */
export function useInvitePreview(invite: HeldInvite | null, accountId: string | null): { state: PreviewState; retry: () => void } {
    const [attempt, setAttempt] = useState(0)
    const [settled, setSettled] = useState<{ key: string; state: PreviewState } | null>(null)
    const asked = invite !== null && !isDelegationToken(invite.code) ? invite.code : null
    const key = JSON.stringify([invite?.turn, accountId, attempt])

    useEffect(() => {
        if (asked === null) return
        let current = true
        const settle = (state: PreviewState) => {
            if (current) setSettled({ key, state })
        }
        invitationApi.preview(asked, accountId).then(
            (preview) => settle({ status: "ready", preview }),
            (error: unknown) => settle({ status: "failed", problem: inviteProblem(error) }),
        )
        return () => {
            current = false
        }
    }, [asked, accountId, key])

    const retry = useCallback(() => setAttempt((n) => n + 1), [])
    if (asked === null) return { state: { status: "none" }, retry }
    return { state: settled?.key === key ? settled.state : { status: "loading" }, retry }
}
