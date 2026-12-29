"use client"

import { useCallback, useEffect, useState } from "react"
import { classifyTrainerError, type TrainerErrorKind } from "../errors"
import careApi, { type CareRoster } from "./careApi"

/** Nothing tells an open screen that a member stopped sharing or left, so it asks. */
export const RECHECK_MS = 60_000

export interface CareResource {
    data: CareRoster | null
    error: TrainerErrorKind | null
    loading: boolean
    /** Nothing has been answered yet, good or bad. */
    waiting: boolean
    reload: () => void
}

/**
 * The care list, only as the last answer had it. Unlike useAccountResource, any failure drops what was on screen: figures
 * that the server no longer confirms may have been withdrawn. It is read again at intervals and when the tab comes back,
 * and after a failure only when the trainer asks. `onForbidden` must be a stable reference.
 */
export function useCareRoster(accountId: string, onForbidden: () => void): CareResource {
    const [state, setState] = useState<Omit<CareResource, "reload">>({ data: null, error: null, loading: true, waiting: true })
    const [version, setVersion] = useState(0)

    useEffect(() => {
        if (document.visibilityState === "hidden") return
        let cancelled = false
        careApi.getRoster(accountId).then(
            (data) => {
                if (!cancelled && document.visibilityState !== "hidden") setState({ data, error: null, loading: false, waiting: false })
            },
            (cause: unknown) => {
                if (cancelled || document.visibilityState === "hidden") return
                const error = classifyTrainerError(cause)
                setState({ data: null, error, loading: false, waiting: false })
                if (error === "forbidden") onForbidden()
            },
        )
        return () => {
            cancelled = true
        }
    }, [accountId, onForbidden, version])

    const shown = state.data !== null
    useEffect(() => {
        if (!shown) return
        const recheck = () => {
            if (document.visibilityState === "visible") setVersion((current) => current + 1)
        }
        const timer = setInterval(recheck, RECHECK_MS)
        return () => clearInterval(timer)
    }, [shown])

    // Redact immediately, including in-flight answers. Never redisplay the old summary while revalidating.
    useEffect(() => {
        if (state.error !== null) return
        const reset = () => {
            setState((current) => ({ ...current, data: null, error: null, loading: true }))
            setVersion((current) => current + 1)
        }
        document.addEventListener("visibilitychange", reset)
        return () => document.removeEventListener("visibilitychange", reset)
    }, [state.error])

    const reload = useCallback(() => {
        setState((current) => ({ ...current, error: null, loading: true }))
        setVersion((current) => current + 1)
    }, [])

    return { ...state, reload }
}
