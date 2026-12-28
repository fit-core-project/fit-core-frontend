"use client"

import { useEffect, useRef, useState } from "react"
import { Notice } from "@/components/ui"
import { type MembershipAction, settle } from "./membersModel"

export interface Outcome {
    tone: "info" | "danger"
    text: string
}

/**
 * One request at a time, with an optional confirmation target. Every outcome closes the confirmation and
 * reloads the lists, so a retry always starts from what the server says now and not from a stale row.
 */
export function useMembershipAction<T>(refresh: () => void, onForbidden: () => void) {
    const [target, setTarget] = useState<T | null>(null)
    const [busy, setBusy] = useState(false)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const running = useRef(false)

    /** `onGone` is for state the reload does not cover, such as a code on screen that no longer works. */
    const run = async <R,>(
        action: MembershipAction,
        request: () => Promise<R>,
        onDone: (value: R) => string | null,
        onGone?: () => void,
    ): Promise<void> => {
        if (running.current) return
        running.current = true
        setBusy(true)
        setOutcome(null)
        const result = await settle(action, request)
        running.current = false
        setBusy(false)
        setTarget(null)
        if (result.type === "forbidden") {
            onForbidden()
            return
        }
        if (result.type === "done") {
            const text = onDone(result.value)
            setOutcome(text === null ? null : { tone: "info", text })
        } else {
            if (result.type === "gone") onGone?.()
            setOutcome({ tone: result.type === "gone" ? "info" : "danger", text: result.message })
        }
        if (result.type !== "failed" || result.refresh) refresh()
    }

    return {
        target,
        busy,
        outcome,
        run,
        ask: (next: T) => {
            setOutcome(null)
            setTarget(next)
        },
        close: () => {
            if (!busy) setTarget(null)
        },
    }
}

/**
 * Takes focus, because the button that led here is often gone (an approved row leaves the pending list).
 * Render it after the ConfirmSheet: effects run in tree order, and focus cannot leave an open dialog.
 */
export function OutcomeNotice({ outcome }: { outcome: Outcome | null }) {
    const ref = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (outcome) ref.current?.focus()
    }, [outcome])

    if (!outcome) return null
    return (
        <div ref={ref} tabIndex={-1} className="outline-none">
            <Notice tone={outcome.tone}>{outcome.text}</Notice>
        </div>
    )
}
