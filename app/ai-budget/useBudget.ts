"use client"

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { classifyTrainerError, type TrainerErrorKind } from "@/app/trainer/errors"
import { isTrainerEnabled } from "@/app/trainer/flag"
import {
    decodeSession,
    readRequestAccountId,
    resolveGate,
    subscribeAccount,
    type TrainerGate,
    type TrainerSession,
} from "@/app/trainer/session"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import type { BudgetLoader } from "./budgetApi"

/** Every state in which AI stays locked. */
export type ClosedView =
    | { status: "off" }
    | { status: "loading" }
    | { status: "session"; gate: Exclude<TrainerGate, "ready" | "loading"> }
    | { status: "wrongRole" }
    | { status: "failed"; error: TrainerErrorKind }

export type BudgetView<T> = ClosedView | { status: "ready"; budget: T; checkedAt: number }

export type Outcome<T> = { error: TrainerErrorKind } | { error: null; budget: T | null; checkedAt: number }

export const REFRESH_MS = 5 * 60 * 1000

/**
 * Loads now, whenever the tab becomes visible again, and every few minutes while it is visible. That covers the
 * Korean midnight reset, a cycle that expires and a withdrawn approval on a page left open. A newer load cancels
 * the older one, and a failed refresh is reported like any other failure, so old numbers never outlive it.
 */
export function watchBudget<T>(load: (signal: AbortSignal) => Promise<T | null>, onSettled: (outcome: Outcome<T>) => void): () => void {
    let current: AbortController | null = null
    const run = () => {
        current?.abort()
        const controller = new AbortController()
        current = controller
        load(controller.signal).then(
            (budget) => {
                if (!controller.signal.aborted) onSettled({ error: null, budget, checkedAt: Date.now() })
            },
            (cause: unknown) => {
                if (!controller.signal.aborted) onSettled({ error: classifyTrainerError(cause) })
            },
        )
    }
    const refresh = () => {
        if (document.visibilityState === "visible") run()
    }
    // One tick later, so StrictMode's mount-unmount-mount sends one request.
    const first = setTimeout(run, 0)
    const timer = setInterval(refresh, REFRESH_MS)
    document.addEventListener("visibilitychange", refresh)
    return () => {
        clearTimeout(first)
        clearInterval(timer)
        document.removeEventListener("visibilitychange", refresh)
        current?.abort()
    }
}

export function resolveView<T>(enabled: boolean, gate: TrainerGate, outcome: Outcome<T> | null): BudgetView<T> {
    // Demo first: it has its own message (or none, where answers are built in), whatever the flag says.
    if (gate === "demo") return { status: "session", gate }
    if (!enabled) return { status: "off" }
    if (gate === "loading") return { status: "loading" }
    if (gate !== "ready") return { status: "session", gate }
    if (!outcome) return { status: "loading" }
    if (outcome.error !== null) return { status: "failed", error: outcome.error }
    if (outcome.budget === null) return { status: "wrongRole" }
    return { status: "ready", budget: outcome.budget, checkedAt: outcome.checkedAt }
}

/**
 * One budget for the signed-in account, in component state only: nothing is written to storage or a shared cache.
 * `load` must be a module-level constant. An answer counts only for the login and reload it was requested for, so a
 * new token, another account or `reload()` locks the screen until the server has answered again.
 */
export function useBudget<T>(load: BudgetLoader<T>): { view: BudgetView<T>; reload: () => void } {
    const enabled = isTrainerEnabled()
    const token = useAuthStore((state) => state.token)
    const isLoading = useAuthStore((state) => state.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const [attempt, setAttempt] = useState(0)
    const [settled, setSettled] = useState<{ session: TrainerSession; attempt: number; outcome: Outcome<T> } | null>(null)

    const gate = resolveGate({ isLoading, session, demoMode, requestAccountId })
    const active = enabled && gate === "ready" ? session : null

    useEffect(() => {
        if (!active) return
        return watchBudget<T>(
            (signal) => load(active.accountId, signal),
            (outcome) => setSettled({ session: active, attempt, outcome }),
        )
    }, [active, attempt, load])

    const reload = useCallback(() => setAttempt((n) => n + 1), [])
    const isCurrent = settled !== null && settled.session === active && settled.attempt === attempt
    return { view: resolveView(enabled, gate, isCurrent ? settled.outcome : null), reload }
}
