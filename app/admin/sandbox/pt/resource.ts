"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { classifyTrainerError } from "@/app/trainer/errors"
import { shareErrorStatus } from "@/app/trainer/shares/shareText"
import type { AccountResource } from "@/app/trainer/useAccountResource"

/**
 * useAccountResource, except that a failed load drops what was on screen. The shared hook keeps the old rows and shows
 * them again during the next attempt, and here that could be a count that was used up or a share that has ended.
 * `load` must be a stable reference.
 */
export function useServerState<T>(id: string, load: (id: string) => Promise<T>): AccountResource<T> {
    const [state, setState] = useState<Pick<AccountResource<T>, "data" | "error" | "loading">>({
        data: null,
        error: null,
        loading: true,
    })
    const [version, setVersion] = useState(0)

    useEffect(() => {
        let cancelled = false
        load(id).then(
            (data) => {
                if (!cancelled) setState({ data, error: null, loading: false })
            },
            (cause: unknown) => {
                if (!cancelled) setState({ data: null, error: classifyTrainerError(cause), loading: false })
            },
        )
        return () => {
            cancelled = true
        }
    }, [id, load, version])

    const reload = useCallback(() => {
        setState((prev) => ({ ...prev, error: null, loading: true }))
        setVersion((n) => n + 1)
    }, [])

    const mutate = useCallback((update: (data: T) => T) => {
        setState((prev) => (prev.data === null ? prev : { ...prev, data: update(prev.data) }))
    }, [])

    return { ...state, reload, mutate }
}

/** No answer, or one that cannot be read. The server may have done it all the same. */
export const isUnanswered = (cause: unknown): boolean => {
    const status = shareErrorStatus(cause)
    return status === null || status >= 500
}

/** One write at a time: a second press while the first is on its way does nothing. */
export function useSingleFlight() {
    const running = useRef(false)
    const [busy, setBusy] = useState(false)
    const run = async (task: () => Promise<void>): Promise<void> => {
        if (running.current) return
        running.current = true
        setBusy(true)
        try {
            await task()
        } finally {
            running.current = false
            setBusy(false)
        }
    }
    return { busy, run }
}
