"use client"

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { Button, ButtonLink, EmptyState } from "@/components/ui"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useLoginKey } from "@/hooks/useLogin"
import { AUTH_STORAGE_KEY, isRenewalEvent } from "@/lib/session/token"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import { AccessContext, useRemote } from "../_lib/accessSession"
import { TrainerAdminError, toTrainerAdminError } from "../_lib/trainerAdminApi"
import trainerAdminApi, { TRAINER_ENABLED } from "../_lib/trainerAdminClient"
import { failureMessage } from "../_lib/trainerAdminModel"

const subscribeNever = () => () => {}
const loadAccess = (signal: AbortSignal) => trainerAdminApi.getAccess(signal)

type AccessGateProps = {
    /** Only a server-confirmed ADMIN passes. Without it any verified account passes and the page reads the role. */
    requireAdmin?: boolean
    children: ReactNode
}

/**
 * Renders children only after GET /api/trainer/me confirms the role for the current login. The JWT role claim is
 * never consulted. Flag off, demo mode, no login, errors and unreadable answers all keep the children unmounted.
 */
export default function AccessGate({ requireAdmin = false, children }: AccessGateProps) {
    const login = useLoginKey()
    const isLoading = useAuthStore((state) => state.isLoading)
    const isDemo = useSyncExternalStore(subscribeNever, isDemoMode, () => false)

    if (!TRAINER_ENABLED) return <GateFailure error={new TrainerAdminError("disabled")} />
    if (isLoading) return <GateChecking />
    if (!login) return <GateFailure error={new TrainerAdminError("unauthenticated")} />
    if (isDemo) return <GateFailure error={new TrainerAdminError("demo")} />
    // Keyed by login: another account starts from nothing, and a renewed token keeps what is on screen.
    return (
        <VerifiedAccess key={login} requireAdmin={requireAdmin}>
            {children}
        </VerifiedAccess>
    )
}

function VerifiedAccess({ requireAdmin, children }: { requireAdmin: boolean; children: ReactNode }) {
    const { remote, reload } = useRemote(loadAccess)
    const [lockedBy, setLockedBy] = useState<TrainerAdminError | null>(null)
    const recheck = useCallback(() => {
        setLockedBy(null)
        reload()
    }, [reload])

    // Requests read the token from localStorage, so after a login or logout in another tab they already run
    // as that account while this tab still shows the old one.
    useEffect(() => {
        const onStorage = (event: StorageEvent) => {
            if (event.key !== null && event.key !== AUTH_STORAGE_KEY) return
            // Checking again unmounts the page, and another tab renews the token every hour.
            if (!isRenewalEvent(event)) recheck()
        }
        window.addEventListener("storage", onStorage)
        return () => window.removeEventListener("storage", onStorage)
    }, [recheck])

    const access = remote.phase === "ready" ? remote.data : null
    const confirmedOwner = access?.owner

    // Coming back to an open admin screen: confirm the role again and lock if that fails for any reason. If the account
    // became the owner or stopped being it, start over so no screen keeps the old answer.
    useEffect(() => {
        if (!requireAdmin) return
        let pending: AbortController | null = null
        const onVisible = () => {
            if (document.visibilityState !== "visible") return
            pending?.abort()
            const controller = new AbortController()
            pending = controller
            loadAccess(controller.signal).then(
                ({ role, owner }) => {
                    if (controller.signal.aborted) return
                    if (role !== "ADMIN") setLockedBy(new TrainerAdminError("forbidden"))
                    else if (confirmedOwner !== undefined && owner !== confirmedOwner) recheck()
                },
                (cause: unknown) => {
                    if (!controller.signal.aborted) setLockedBy(toTrainerAdminError(cause))
                },
            )
        }
        document.addEventListener("visibilitychange", onVisible)
        return () => {
            document.removeEventListener("visibilitychange", onVisible)
            pending?.abort()
        }
    }, [requireAdmin, confirmedOwner, recheck])

    const session = useMemo(() => (access ? { access, lock: setLockedBy, recheck } : null), [access, recheck])

    if (lockedBy) return <GateFailure error={lockedBy} onRetry={recheck} />
    if (remote.phase === "failed") return <GateFailure error={remote.error} onRetry={recheck} />
    if (!session) return <GateChecking />
    if (requireAdmin && session.access.role !== "ADMIN") {
        return <GateFailure error={new TrainerAdminError("forbidden")} onRetry={recheck} />
    }
    return <AccessContext.Provider value={session}>{children}</AccessContext.Provider>
}

function GateChecking() {
    return (
        <p role="status" className="py-12 text-center text-body text-ink-2 motion-safe:animate-pulse">
            권한을 확인하고 있어요
        </p>
    )
}

function GateFailure({ error, onRetry }: { error: TrainerAdminError; onRetry?: () => void }) {
    const pathname = usePathname()
    const { title, body } = failureMessage(error)
    const action =
        error.kind === "unauthenticated" ? (
            <ButtonLink href={buildLoginUrl(pathname)} variant="primary">
                로그인하기
            </ButtonLink>
        ) : onRetry ? (
            <Button onClick={onRetry}>다시 확인</Button>
        ) : undefined
    return (
        <div role="alert">
            <EmptyState title={title} body={body} action={action} />
        </div>
    )
}
