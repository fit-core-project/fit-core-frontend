"use client"

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { OperationsReport } from "@/app/admin/accounts/_components/OperationsPanel"
import { useFocusTarget, useRemote } from "@/app/admin/accounts/_lib/accessSession"
import { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { formatDateTime, type Message } from "@/app/admin/accounts/_lib/trainerAdminModel"
import { CodeForm } from "@/components/mfa/CodeForm"
import { Button, ButtonLink, EmptyState, Skeleton, Surface } from "@/components/ui"
import { useLoginKey, useSignedIn } from "@/hooks/useLogin"
import delegationAccess from "@/lib/api/staff/delegationAccessClient"
import { staffOptions } from "@/lib/api/staff/staffClient"
import { SESSION_CHANGED } from "@/lib/api/staff/staffHttp"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { AUTH_STORAGE_KEY, isRenewalEvent } from "@/lib/session/token"
import { useAuthStore } from "@/store/authStore"
import { CLOSED, ISOLATED, endsChallenge, readAs, readEntry, readView, stopMessage, verifiedFor } from "../_lib/operationsAccess"

const subscribeNever = () => () => {}

/**
 * The operations metrics on their own. Outside of /admin, because an invited operator may be a member, and with no way into
 * the admin screens. Without a login and in every kind of trial nothing is asked for.
 */
export default function OperationsScreen() {
    const login = useLoginKey()
    const signedIn = useSignedIn()
    const isLoading = useAuthStore((state) => state.isLoading)
    const isIsolated = useSyncExternalStore(subscribeNever, staffOptions.isIsolated, () => false)
    const [headingRef, focusHeading] = useFocusTarget<HTMLHeadingElement>()

    const content = () => {
        if (isLoading) return <Checking />
        if (isIsolated || signedIn?.demo) return <Stop message={ISOLATED} />
        if (!login || !signedIn) return <Failure error={new TrainerAdminError("unauthenticated")} />
        // Keyed by login: another account starts from nothing, and a renewed token keeps what is on screen.
        return <Metrics key={login} accountId={signedIn.accountId} onVerified={focusHeading} />
    }

    return (
        <div className="mx-auto max-w-4xl">
            <h1 ref={headingRef} tabIndex={-1} className="page-title mb-5">
                운영 지표
            </h1>
            {content()}
        </div>
    )
}

function Metrics({ accountId, onVerified }: { accountId: string; onVerified: () => void }) {
    const load = useCallback((signal: AbortSignal) => readAs(accountId, () => readView(signal)), [accountId])
    // Loading again takes everything off the screen first and starts with the permission.
    const { remote, reload } = useRemote(load)
    const view = remote.phase === "ready" ? remote.data : null
    const isShown = view?.kind === "metrics"

    // The second factor has run out: the server is asked, and wants the next code.
    useEffect(() => {
        const left = verifiedFor(view)
        if (left === null) return
        const timer = window.setTimeout(reload, left)
        return () => window.clearTimeout(timer)
    }, [view, reload])

    // Coming back to open metrics: the grant may have been taken away since. Not while a code is asked for, because
    // everybody leaves for the authenticator app then and must find the form as it was.
    useEffect(() => {
        if (!isShown) return
        let pending: AbortController | null = null
        const onVisible = () => {
            if (document.visibilityState !== "visible") return
            pending?.abort()
            const controller = new AbortController()
            pending = controller
            readAs(accountId, () => readEntry(controller.signal)).then(
                ({ kind }) => {
                    if (!controller.signal.aborted && kind !== "open") reload()
                },
                () => {
                    if (!controller.signal.aborted) reload()
                },
            )
        }
        document.addEventListener("visibilitychange", onVisible)
        return () => {
            document.removeEventListener("visibilitychange", onVisible)
            pending?.abort()
        }
    }, [isShown, accountId, reload])

    // Requests read the token from localStorage, so after a login or logout in another tab they already run as that account.
    useEffect(() => {
        const onStorage = (event: StorageEvent) => {
            if (event.key !== null && event.key !== AUTH_STORAGE_KEY) return
            if (!isRenewalEvent(event)) reload()
        }
        window.addEventListener("storage", onStorage)
        return () => window.removeEventListener("storage", onStorage)
    }, [reload])

    if (remote.phase === "failed") return <Failure error={remote.error} onRetry={reload} />
    if (!view) return <Checking />
    if (view.kind === "closed") return <Stop message={CLOSED} action={<Button onClick={reload}>다시 확인</Button>} />
    if (view.kind === "challenge") {
        return (
            <Challenge
                onRecheck={reload}
                onVerified={() => {
                    reload()
                    onVerified()
                }}
            />
        )
    }
    return (
        <div className="flex flex-col gap-6">
            {view.until && (
                <p className="text-body-sm text-ink-2">이 로그인의 인증은 {formatDateTime(view.until)}까지예요. 그 뒤에는 코드를 다시 입력해야 해요.</p>
            )}
            <OperationsReport operations={view.operations} adminLinks={false} onRefresh={reload} />
        </div>
    )
}

type ChallengeProps = {
    /** The server is asked again and decides, whatever the answer to the code said. */
    onVerified: () => void
    onRecheck: () => void
}

function Challenge({ onVerified, onRecheck }: ChallengeProps) {
    const [ended, setEnded] = useState<TrainerAdminError | null>(null)
    if (ended) return <Failure error={ended} onRetry={onRecheck} />
    return (
        <Surface className="flex max-w-xl flex-col gap-5">
            <div>
                <h2 className="text-title-sm font-bold text-ink">인증 앱의 코드를 입력하세요</h2>
                <p className="mt-1 text-body-sm text-ink-2">로그인할 때마다 한 번, 그 뒤에는 8시간마다 필요해요. 인증하면 운영 지표만 열려요.</p>
            </div>
            <CodeForm
                submitLabel="인증하고 지표 보기"
                request={delegationAccess.challenge}
                onDone={onVerified}
                onFailed={(error) => {
                    if (!endsChallenge(error)) return false
                    setEnded(error)
                    return true
                }}
            />
            <div className="flex flex-col items-start gap-1 border-t border-hairline pt-4">
                <p className="text-body-sm text-ink-2">인증 앱을 쓸 수 없게 됐다면 소유자에게 새 초대를 요청하세요. 복구 코드는 없어요.</p>
                {/* After a lost answer the code may have been accepted. This only reads: a code is never sent twice. */}
                <Button variant="ghost" className="-ml-3" onClick={onRecheck}>
                    인증 상태 다시 확인
                </Button>
            </div>
        </Surface>
    )
}

function Checking() {
    return (
        <div role="status" className="flex flex-col gap-3">
            <span className="sr-only">권한을 확인하고 있어요</span>
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
        </div>
    )
}

function Failure({ error, onRetry }: { error: TrainerAdminError; onRetry?: () => void }) {
    const pathname = usePathname()
    const action = () => {
        if (error.kind === "unauthenticated") {
            return (
                <ButtonLink href={buildLoginUrl(pathname)} variant="primary">
                    로그인하기
                </ButtonLink>
            )
        }
        // This page still belongs to the account that opened it.
        if (error.code === SESSION_CHANGED) return <Button onClick={() => window.location.reload()}>새로고침</Button>
        if (error.code === "REAUTH_REQUIRED") return <ButtonLink href="/my">마이페이지로</ButtonLink>
        return onRetry && <Button onClick={onRetry}>다시 확인</Button>
    }
    return <Stop message={stopMessage(error)} action={action()} />
}

function Stop({ message, action }: { message: Message; action?: ReactNode }) {
    return (
        <div role="alert">
            <EmptyState title={message.title} body={message.body} action={action} />
        </div>
    )
}
