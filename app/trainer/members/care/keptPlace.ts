"use client"

import { useEffect, useLayoutEffect } from "react"

/** The app scrolls this element, not the window, so the browser cannot bring the position back by itself. */
const scroller = () => document.getElementById("content")

/** In memory only and used once. Gone after a page load. */
let kept: { linkId: string; top: number } | null = null

/** Call when the trainer goes on to another screen for this member. */
export function keepPlace(linkId: string): void {
    const element = scroller()
    if (element) kept = { linkId, top: element.scrollTop }
}

/**
 * Hiding the tab or leaving takes the records off the screen, and with them the height of the page. Once they were read
 * again, the trainer is back where they were. The listener captures, so it runs before the one that drops the records.
 */
export function useKeptPlace(linkId: string, ready: boolean): void {
    useEffect(() => {
        if (!ready) return
        const onChange = () => {
            if (document.visibilityState === "hidden") keepPlace(linkId)
        }
        document.addEventListener("visibilitychange", onChange, true)
        return () => document.removeEventListener("visibilitychange", onChange, true)
    }, [linkId, ready])

    useLayoutEffect(() => {
        if (!ready) return
        const element = scroller()
        if (element && kept?.linkId === linkId) element.scrollTop = kept.top
        kept = null
    }, [linkId, ready])
}
