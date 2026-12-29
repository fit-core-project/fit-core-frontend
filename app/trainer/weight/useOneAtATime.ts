"use client"

import { useCallback, useRef, useState } from "react"

/** Runs one write at a time: a second tap before the first answer does nothing. Nothing is ever repeated by itself. */
export function useOneAtATime() {
    const running = useRef(false)
    const [busy, setBusy] = useState(false)

    const run = useCallback(async (job: () => Promise<void>): Promise<void> => {
        if (running.current) return
        running.current = true
        setBusy(true)
        try {
            await job()
        } finally {
            running.current = false
            setBusy(false)
        }
    }, [])

    return { busy, run }
}
