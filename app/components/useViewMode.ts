"use client"

import { useEffect, useSyncExternalStore } from "react"
import { usePathname } from "next/navigation"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { readRequestAccountId, resolveGate, subscribeAccount } from "@/app/trainer/session"
import { useLoginKey, useSignedIn } from "@/hooks/useLogin"
import { useAgreementPhase } from "@/store/agreementStore"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import { modeAt, type Mode } from "./modes"
import { chooseMode, refreshViewMode, rememberMode, useViewModeStore, type ViewMode } from "./viewMode"

interface CurrentMode {
    /** The mode of this screen. "personal" until the server has said more. */
    mode: Mode
    /** Null while nothing is known about the account. */
    view: ViewMode | null
    choose: (mode: Mode) => void
}

/** For the menus. However many of them are on screen, the server is asked once. */
export function useViewMode(): CurrentMode {
    const pathname = usePathname()
    const login = useLoginKey()
    const session = useSignedIn()
    const isLoading = useAuthStore((state) => state.isLoading)
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const isAgreed = useAgreementPhase() === "accepted"
    const state = useViewModeStore()

    const isReady = isTrainerEnabled() && isAgreed && resolveGate({ isLoading, session, demoMode, requestAccountId }) === "ready"
    const accountId = isReady && session ? session.accountId : null
    const { view, last } = accountId !== null && state.login === login ? state : { view: null, last: null }
    const mode = modeAt(pathname, view?.modes ?? [], last ?? view?.chosen ?? null)
    const isKnown = view !== null

    useEffect(() => {
        if (login !== null && accountId !== null) void refreshViewMode(login, accountId)
    }, [login, accountId, pathname])

    useEffect(() => {
        if (login !== null && isKnown) rememberMode(login, mode)
    }, [login, isKnown, mode])

    return {
        mode,
        view,
        choose: (next) => {
            if (login !== null && accountId !== null) void chooseMode(login, accountId, next)
        },
    }
}
