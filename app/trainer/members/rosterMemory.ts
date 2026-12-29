"use client"

/**
 * Where a trainer was in a member list: search, filters and place. It is what makes 뒤로 lead back to the same spot.
 *
 * It lives in a variable of this tab and nowhere else. A search is a member's name, so it is never written to storage or an
 * address, and a page load forgets it. It belongs to one login as a trainer: any other login, account or role starts
 * from nothing. No answer of the server is kept here. The list itself is read again every time.
 */
import { useEffect, useState } from "react"
import { useLoginKey } from "@/hooks/useLogin"
import type { MemberFilter } from "./membersModel"
import type { CareFilter } from "./rosterModel"

/** The two lists do not disturb each other. */
export type RosterScreen = "home" | "members"

export interface RosterView {
    query: string
    care: CareFilter
    /** null: the trainer has not picked one, so the list decides. */
    status: MemberFilter | null
}

interface Kept extends RosterView {
    /** The link that led away, by its element id, for one return. */
    opened: { elementId: string; scrollTop: number } | null
}

const START: Kept = { query: "", care: "ALL", status: null, opened: null }

let memory: { login: string; screens: Partial<Record<RosterScreen, Kept>> } | null = null

/** After a refusal, a sign-out or another role. */
export function forgetRoster(): void {
    memory = null
}

function recall(login: string | null, screen: RosterScreen): Kept {
    return (memory !== null && memory.login === login && memory.screens[screen]) || START
}

/** Only from events and effects: this module also runs on the server, where a variable would be everybody's. */
function keep(login: string | null, screen: RosterScreen, patch: Partial<Kept>): void {
    if (login === null) return
    const kept = { ...recall(login, screen), ...patch }
    memory = { login, screens: { ...(memory?.login === login ? memory.screens : {}), [screen]: kept } }
}

export function useForgetRoster(when: boolean): void {
    useEffect(() => {
        if (when) forgetRoster()
    }, [when])
}

/** AppShell scrolls this element, not the window. */
const scroller = () => document.getElementById("content")

/** `ready`: the rows are on screen. Only then is there a place to go back to. */
export function useRosterView(screen: RosterScreen, ready: boolean) {
    const login = useLoginKey()
    const [view, setView] = useState<RosterView>(() => recall(login, screen))

    useEffect(() => {
        if (!ready) return
        const { opened } = recall(login, screen)
        if (!opened) return
        keep(login, screen, { opened: null })
        scroller()?.scrollTo({ top: opened.scrollTop })
        document.getElementById(opened.elementId)?.focus({ preventScroll: true })
    }, [ready, login, screen])

    return {
        view,
        change: (patch: Partial<RosterView>) => {
            keep(login, screen, patch)
            setView((current) => ({ ...current, ...patch }))
        },
        onOpen: (elementId: string) => keep(login, screen, { opened: { elementId, scrollTop: scroller()?.scrollTop ?? 0 } }),
    }
}
