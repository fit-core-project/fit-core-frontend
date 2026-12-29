import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import {
    isAccessFailure,
    toTrainerAdminError,
    type AccountDetail,
    type AccountLink,
    type AccountSummary,
    type TrainerAccess,
    type TrainerAdminError,
} from "./trainerAdminApi"

/** The server-verified role plus the ways to give it up. Kept in memory only. */
export interface AccessSession {
    access: TrainerAccess
    /** Hides everything behind the gate until the user asks to check again. */
    lock: (error: TrainerAdminError) => void
    /** Clears the screen and asks the server for the role again. */
    recheck: () => void
}

export const AccessContext = createContext<AccessSession | null>(null)

export function useAccess(): AccessSession {
    const session = useContext(AccessContext)
    if (!session) throw new Error("useAccess must be used inside AccessGate")
    return session
}

export type Remote<T> =
    | { phase: "loading" }
    | { phase: "failed"; error: TrainerAdminError }
    | { phase: "ready"; data: T }

const LOADING = { phase: "loading" } as const

/**
 * Loads data into component state. Not React Query on purpose: its cache outlives logout and account switches.
 * `load` must be stable (useCallback); a new `load` or a reload drops the previous data at once, and a late
 * response is ignored. A 401/403 locks the gate instead of retrying, so a disagreeing backend cannot cause a loop.
 */
export function useRemote<T>(load: (signal: AbortSignal) => Promise<T>): { remote: Remote<T>; reload: () => void } {
    const lock = useContext(AccessContext)?.lock
    const [attempt, setAttempt] = useState(0)
    const [settled, setSettled] = useState<{ load: typeof load; attempt: number; remote: Remote<T> } | null>(null)

    useEffect(() => {
        const controller = new AbortController()
        // One tick later, so StrictMode's mount-unmount-mount sends one request (account views are audited).
        const timer = window.setTimeout(() => {
            load(controller.signal).then(
                (data) => {
                    if (!controller.signal.aborted) setSettled({ load, attempt, remote: { phase: "ready", data } })
                },
                (cause: unknown) => {
                    if (controller.signal.aborted) return
                    const error = toTrainerAdminError(cause)
                    setSettled({ load, attempt, remote: { phase: "failed", error } })
                    if (isAccessFailure(error)) lock?.(error)
                },
            )
        }, 0)
        return () => {
            window.clearTimeout(timer)
            controller.abort()
        }
    }, [load, attempt, lock])

    const reload = useCallback(() => setAttempt((n) => n + 1), [])
    const isCurrent = settled !== null && settled.load === load && settled.attempt === attempt
    return { remote: isCurrent ? settled.remote : LOADING, reload }
}

/**
 * What the detail screen may show and act on. The detail endpoint is not in V14, so without it the account that the
 * list or the last decision confirmed is used and `links` is null. Null when nothing confirmed is left to show.
 */
export function shownAccount(
    remote: Remote<AccountDetail>,
    confirmed: AccountSummary | null,
): { account: AccountSummary; links: AccountLink[] | null } | null {
    if (remote.phase === "ready") return { account: remote.data, links: remote.data.links }
    if (remote.phase === "loading" || !confirmed) return null
    if (isAccessFailure(remote.error) || remote.error.kind === "not-found" || remote.error.code === "ACCOUNT_NOT_FOUND") return null
    return { account: confirmed, links: null }
}

/** A ref and a function that focuses it after the next commit, once closing sheets have restored their own focus. */
export function useFocusTarget<T extends HTMLElement>() {
    const ref = useRef<T>(null)
    const [requests, setRequests] = useState(0)

    useEffect(() => {
        if (requests > 0) ref.current?.focus()
    }, [requests])

    const focus = useCallback(() => setRequests((n) => n + 1), [])
    return [ref, focus] as const
}

const LAYER = "fitcoreAdminLayer"

/**
 * Makes the browser's back button close what is open on this page, instead of leaving the page. The history entry has the
 * same URL and only a mark, so neither a search text nor an account id gets into the history. Closing it in another way
 * takes the entry back.
 */
export function useBackToClose(open: boolean, onBack: () => void) {
    const latest = useRef(onBack)
    useEffect(() => {
        latest.current = onBack
    })

    useEffect(() => {
        const { history } = window
        if (!open || !history) return
        // Next.js keeps its own data in the state and reloads the page for an entry without it.
        history.pushState({ ...history.state, [LAYER]: true }, "")
        let popped = false
        const onPop = () => {
            popped = true
            latest.current()
        }
        window.addEventListener("popstate", onPop)
        return () => {
            window.removeEventListener("popstate", onPop)
            // After following a link the entry on top belongs to the next page.
            if (!popped && history.state?.[LAYER]) history.back()
        }
    }, [open])
}
