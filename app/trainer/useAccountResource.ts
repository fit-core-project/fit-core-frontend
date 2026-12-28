"use client"

import { useCallback, useEffect, useState } from "react"
import { classifyTrainerError, type TrainerErrorKind } from "./errors"

interface ResourceState<T> {
    data: T | null
    error: TrainerErrorKind | null
    loading: boolean
}

export interface AccountResource<T> extends ResourceState<T> {
    reload: () => void
    mutate: (update: (data: T) => T) => void
}

/**
 * Loads one server list for an account. A reload cancels the previous request, so a slow answer from before
 * a revoke cannot bring the revoked row back. `load` and `onForbidden` must be stable references.
 */
export function useAccountResource<T>(
    accountId: string,
    load: (accountId: string) => Promise<T>,
    onForbidden?: () => void,
): AccountResource<T> {
    const [state, setState] = useState<ResourceState<T>>({ data: null, error: null, loading: true })
    const [version, setVersion] = useState(0)

    useEffect(() => {
        let cancelled = false
        load(accountId).then(
            (data) => {
                if (!cancelled) setState({ data, error: null, loading: false })
            },
            (cause: unknown) => {
                if (cancelled) return
                const error = classifyTrainerError(cause)
                // Rows loaded before access was withdrawn must not stay on screen.
                setState((prev) => ({ data: error === "forbidden" || error === "session" ? null : prev.data, error, loading: false }))
                if (error === "forbidden") onForbidden?.()
            },
        )
        return () => {
            cancelled = true
        }
    }, [accountId, load, onForbidden, version])

    const reload = useCallback(() => {
        setState((prev) => ({ ...prev, error: null, loading: true }))
        setVersion((v) => v + 1)
    }, [])

    const mutate = useCallback((update: (data: T) => T) => {
        setState((prev) => (prev.data === null ? prev : { ...prev, data: update(prev.data) }))
    }, [])

    return { ...state, reload, mutate }
}
