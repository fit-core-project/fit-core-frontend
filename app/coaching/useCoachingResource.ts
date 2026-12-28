"use client"

import { useCallback, useEffect, useState } from "react"
import { coachingErrorMessage, isAccessLost } from "@/app/coaching/coachingLogic"

type ResourceState<T> = { status: "loading" | "ready" | "error"; data: T | null; message: string | null }

/**
 * Loads one private resource. A failed load drops the data that was on screen, and coming back to the tab reloads,
 * so content does not outlive a revoked share or link. Pass a stable `load` (useCallback); remount with a `key`
 * when the target changes so another link's content is never shown.
 *
 * `keepOnNetworkError` is for the outer shell only: a short connection drop must not unmount a half-written comment.
 * Lost access (403/404) always drops the data.
 */
export function useCoachingResource<T>(
    load: (signal: AbortSignal) => Promise<T>,
    keepOnNetworkError = false,
): ResourceState<T> & { reload: () => void } {
    const [state, setState] = useState<ResourceState<T>>({ status: "loading", data: null, message: null })
    const [attempt, setAttempt] = useState(0)
    const reload = useCallback(() => setAttempt((n) => n + 1), [])

    useEffect(() => {
        const controller = new AbortController()
        load(controller.signal).then(
            (data) => {
                if (!controller.signal.aborted) setState({ status: "ready", data, message: null })
            },
            (error) => {
                if (controller.signal.aborted) return
                setState((previous) =>
                    keepOnNetworkError && previous.data !== null && !isAccessLost(error)
                        ? previous
                        : { status: "error", data: null, message: coachingErrorMessage(error) },
                )
            },
        )
        return () => controller.abort()
    }, [load, attempt, keepOnNetworkError])

    useEffect(() => {
        const onVisible = () => {
            if (document.visibilityState === "visible") reload()
        }
        document.addEventListener("visibilitychange", onVisible)
        return () => document.removeEventListener("visibilitychange", onVisible)
    }, [reload])

    return { ...state, reload }
}
