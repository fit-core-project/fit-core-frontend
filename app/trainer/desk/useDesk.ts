"use client"

import { useCallback, useEffect, useState } from "react"
import deskApi, { type DeskOverview } from "./deskApi"
import { classifyDeskError, type DeskErrorKind } from "./deskModel"

/** Nothing tells an open screen that a member left or answered a proposal, so it asks. */
const RECHECK_MS = 60_000

export interface DeskResource {
    /** Only for the days that were asked for. */
    data: DeskOverview | null
    error: DeskErrorKind | null
    loading: boolean
    reload: () => void
}

/**
 * The names and times of all members. As in useCareRoster, any failure and a hidden tab drop what was on screen: a member
 * who left must not stay named. A failure stays in the section that asked, also a 403, because the rest of the page has its
 * own answers.
 */
export function useDesk(accountId: string, from: string, to: string, /** Any value that changes when it has to be read again. */ revision = 0): DeskResource {
    const [state, setState] = useState<Omit<DeskResource, "reload">>({ data: null, error: null, loading: true })
    const [version, setVersion] = useState(0)

    useEffect(() => {
        if (document.visibilityState === "hidden") return
        let cancelled = false
        const show = (next: Omit<DeskResource, "reload">) => {
            if (!cancelled && document.visibilityState !== "hidden") setState(next)
        }
        deskApi.overview(accountId, from, to).then(
            (data) => show({ data, error: null, loading: false }),
            (cause: unknown) => show({ data: null, error: classifyDeskError(cause), loading: false }),
        )
        return () => {
            cancelled = true
        }
    }, [accountId, from, to, version, revision])

    const reload = useCallback(() => {
        setState((current) => ({ ...current, error: null, loading: true }))
        setVersion((current) => current + 1)
    }, [])

    const shown = state.data !== null
    useEffect(() => {
        if (!shown) return
        const timer = setInterval(() => {
            if (document.visibilityState === "visible") setVersion((current) => current + 1)
        }, RECHECK_MS)
        return () => clearInterval(timer)
    }, [shown])

    useEffect(() => {
        const reset = () => {
            setState({ data: null, error: null, loading: true })
            setVersion((current) => current + 1)
        }
        document.addEventListener("visibilitychange", reset)
        return () => document.removeEventListener("visibilitychange", reset)
    }, [])

    // Right after another week was picked, the answer on hand is still the one for the week before.
    const current = state.data !== null && state.data.from === from && state.data.to === to
    return { ...state, data: current ? state.data : null, loading: state.loading || (state.data !== null && !current), reload }
}
