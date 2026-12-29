"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { classifyWeightError, isDenied, type WeightErrorKind } from "./weightModel"

export type LiveState<T> =
    | { status: "loading"; data: null; error: null }
    | { status: "ready"; data: T; error: null }
    /** 403 or 404: not shared, no longer shared, or not there. The server does not say which. */
    | { status: "denied"; data: null; error: WeightErrorKind }
    | { status: "error"; data: null; error: WeightErrorKind }

export type LiveRead<T> = LiveState<T> & {
    /** Takes what is on screen away and reads again. */
    reload: () => void
    /** Reads again and keeps what is on screen until the answer is there. */
    refresh: () => void
    /** Shows what a write answered. A read that started before the write is dropped, so it cannot undo it. */
    apply: (update: (data: T) => T) => void
}

const LOADING = { status: "loading", data: null, error: null } as const

/**
 * One thing that the other person may stop sharing at any moment. Unlike useAccountResource it keeps nothing it could not
 * confirm: any failed read takes the data away, a hidden tab shows none, and coming back asks again. `pollMs` repeats the
 * read while data is on screen, because nothing tells an open page that sharing ended. A failed read is not repeated by
 * itself. `load` must be stable.
 */
export function useLiveRead<T>(load: () => Promise<T>, pollMs?: number): LiveRead<T> {
    const [state, setState] = useState<LiveState<T>>(LOADING)
    const [attempt, setAttempt] = useState(0)
    const reading = useRef(false)

    useEffect(() => {
        if (document.visibilityState === "hidden") return
        let current = true
        reading.current = true
        load().then(
            (data) => {
                if (!current) return
                reading.current = false
                setState({ status: "ready", data, error: null })
            },
            (cause: unknown) => {
                if (!current) return
                reading.current = false
                const error = classifyWeightError(cause)
                setState({ status: isDenied(error) ? "denied" : "error", data: null, error })
            },
        )
        return () => {
            current = false
            reading.current = false
        }
    }, [load, attempt])

    const refresh = useCallback(() => setAttempt((n) => n + 1), [])
    const reload = useCallback(() => {
        setState(LOADING)
        setAttempt((n) => n + 1)
    }, [])
    const apply = useCallback((update: (data: T) => T) => {
        setState((previous) => (previous.status === "ready" ? { ...previous, data: update(previous.data) } : previous))
        setAttempt((n) => n + 1)
    }, [])

    // Both ways: hiding drops the data and any answer on its way, showing reads again.
    useEffect(() => {
        document.addEventListener("visibilitychange", reload)
        return () => document.removeEventListener("visibilitychange", reload)
    }, [reload])

    const { status } = state
    useEffect(() => {
        if (pollMs === undefined || status !== "ready") return
        // A slow answer is waited for: replacing it every time could put off all of them.
        const timer = setInterval(() => {
            if (!reading.current) refresh()
        }, pollMs)
        return () => clearInterval(timer)
    }, [pollMs, status, refresh])

    return { ...state, reload, refresh, apply }
}
