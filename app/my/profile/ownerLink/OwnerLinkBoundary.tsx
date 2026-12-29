"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "@/app/trainer/session"
import { usePersonaPage } from "@/components/persona/usePersonaPage"
import { Button, Notice, Surface } from "@/components/ui"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import { fetchLinkStatus, linkStateOf, OWNER_PROVIDERS, type LinkState, type LinkStatus, type OwnerProvider } from "./ownerLinkApi"
import {
    ABANDONED,
    ARRIVAL_MESSAGE,
    CANCELED,
    confirmMessage,
    confirmText,
    CURRENT_UNKNOWN,
    DISCOVERY_FAILED,
    introText,
    LOGIN_LABEL,
    PROVIDER_NAME,
    REFRESHING,
    startMessage,
    UNCERTAIN,
    UNLINK_CANCELED,
    unlinkMessage,
    unlinkText,
    type Message,
} from "./ownerLinkCopy"
import {
    beginOwnerLink,
    clearPending,
    confirmOwnerLink,
    currentConfirmation,
    currentUnlink,
    goToLogin,
    readArrival,
    REFRESH_DELAY_MS,
    refreshProfile,
    stripResult,
    unlinkProvider,
    watchAccount,
    type ConfirmOutcome,
} from "./ownerLinkFlow"

export interface OwnerLinkOptions {
    /** Every provider, always. While the server has not given a usable status each is "unknown", and `busy` is on. */
    links: readonly { provider: OwnerProvider; state: LinkState }[]
    /** A request is running or waits for the user, or the status is unknown. Clicks should do nothing. */
    busy: boolean
    /** The only way to link. Does nothing unless the provider is "available". */
    startOwnerLink: (provider: OwnerProvider) => void
    /** Asks the user first. Does nothing unless the provider is "linked". */
    askUnlink: (provider: OwnerProvider) => void
}

interface OwnerLinkBoundaryProps {
    children: (options: OwnerLinkOptions) => ReactNode
}

const linksOf = (status: LinkStatus | null) => OWNER_PROVIDERS.map((provider) => ({ provider, state: linkStateOf(status, provider) }))
const BLOCKED: OwnerLinkOptions = { links: linksOf(null), busy: true, startOwnerLink: () => {}, askUnlink: () => {} }

/**
 * Links Kakao, Naver and Google to the signed-in profile in any order, and unlinks them. What is allowed is the server's
 * answer alone; no role is read or changed here.
 */
export default function OwnerLinkBoundary({ children }: OwnerLinkBoundaryProps) {
    const token = useAuthStore((state) => state.token)
    const isLoading = useAuthStore((state) => state.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const gate = resolveGate({ isLoading, session, demoMode, requestAccountId })

    const isRole = usePersonaPage().mode !== "owner"

    // Not tied to this component: a logout unmounts the page before an effect of the next render could clean up.
    useEffect(() => {
        if (!isRole) return watchAccount()
    }, [isRole])

    // The server opens no login of any kind to a test account.
    if (isRole) return <Notice>테스트 계정에는 소셜 로그인을 연결할 수 없어요.</Notice>

    if (gate === "ready" && session) {
        return (
            <AccountOwnerLink key={session.accountId} accountId={session.accountId}>
                {children}
            </AccountOwnerLink>
        )
    }
    // Without a real login on the server there is nothing to link, a left-over demo session included.
    return <>{children(BLOCKED)}</>
}

/** The server's status for this account. `status` is null until it has answered the latest question. */
function useLinkStatus(accountId: string) {
    const [attempt, setAttempt] = useState(0)
    const [settled, setSettled] = useState<{ attempt: number; status: LinkStatus | null } | null>(null)

    useEffect(() => {
        const controller = new AbortController()
        const settle = (status: LinkStatus | null) => {
            if (!controller.signal.aborted) setSettled({ attempt, status })
        }
        const load = async () => {
            // Opened again while an unlink is on its way: ask once it has ended.
            await currentUnlink(accountId)
            return fetchLinkStatus(accountId, controller.signal)
        }
        load().then(settle, () => settle(null))
        return () => controller.abort()
    }, [accountId, attempt])

    const reload = useCallback(() => setAttempt((n) => n + 1), [])
    const loading = settled?.attempt !== attempt
    return { status: loading ? null : settled.status, loading, failed: settled !== null && settled.status === null, reload }
}

type View =
    | { step: "idle"; message: Message | null }
    | { step: "opening" | "linked" | "unlink" | "unlinking"; provider: OwnerProvider; message: null }
    /** `uncertain`: an earlier confirmation got no answer and may have worked. */
    | { step: "confirm" | "confirming"; provider: OwnerProvider; message: Message | null; uncertain: boolean }

const idle = (message: Message | null): View => ({ step: "idle", message })

function firstView(accountId: string): View {
    const arrival = readArrival(accountId)
    if (arrival.kind === "verified") return { step: "confirm", provider: arrival.provider, message: null, uncertain: false }
    if (arrival.kind === "confirming") return { step: "confirming", provider: arrival.provider, message: null, uncertain: false }
    if (arrival.kind === "linked") return { step: "linked", provider: arrival.provider, message: null }
    return idle(ARRIVAL_MESSAGE[arrival.kind])
}

function afterConfirm(view: View, outcome: ConfirmOutcome): View {
    if (view.step !== "confirming") return view
    // The buttons stay locked until the page has loaded again: this profile and its link status are out of date.
    if (outcome === "linked") return { step: "linked", provider: view.provider, message: null }
    if (outcome === "unknown") return { ...view, step: "confirm", message: confirmMessage(outcome, view.provider), uncertain: true }
    return idle(view.uncertain && outcome !== "session" ? UNCERTAIN : confirmMessage(outcome, view.provider))
}

/** What the user is asked right now, if anything. */
function questionOf(view: View) {
    if (view.step === "confirm" || view.step === "confirming") {
        const running = view.step === "confirming"
        return { ...confirmText(view.provider), variant: "primary" as const, running, label: running ? "연결하는 중" : "확인했어요, 연결하기" }
    }
    if (view.step === "unlink" || view.step === "unlinking") {
        const running = view.step === "unlinking"
        return { ...unlinkText(view.provider), variant: "danger" as const, running, label: running ? "해제하는 중" : "확인했어요, 해제하기" }
    }
    return null
}

function AccountOwnerLink({ accountId, children }: OwnerLinkBoundaryProps & { accountId: string }) {
    const { status, loading, failed, reload } = useLinkStatus(accountId)
    const [view, setView] = useState(() => firstView(accountId))
    const starting = useRef<AbortController | null>(null)
    // Stops a second click that comes before React has drawn the disabled button.
    const removing = useRef(false)
    const panel = useRef<HTMLDivElement>(null)
    const id = useId()

    // Only a request that still waits for the user keeps its record and its place in the address bar.
    const [arrivedOpen] = useState(view.step !== "idle")
    useEffect(() => {
        if (arrivedOpen) return
        clearPending()
        stripResult()
    }, [arrivedOpen])

    // Opened again while an earlier confirmation is on its way: show how it ends.
    const [arrivedConfirming] = useState(view.step === "confirming")
    useEffect(() => {
        if (!arrivedConfirming) return
        const running = currentConfirmation() ?? Promise.resolve<ConfirmOutcome>("unknown")
        void running.then((outcome) => setView((current) => afterConfirm(current, outcome)))
    }, [arrivedConfirming])

    useEffect(() => {
        // Back from the provider can restore this page as it was left, still waiting to leave.
        const onPageShow = (event: PageTransitionEvent) => {
            if (!event.persisted || !starting.current) return
            starting.current.abort()
            starting.current = null
            clearPending()
            setView(idle(ABANDONED))
        }
        window.addEventListener("pageshow", onPageShow)
        return () => {
            window.removeEventListener("pageshow", onPageShow)
            // A late ticket must not pull the user away from another screen.
            starting.current?.abort()
            starting.current = null
        }
    }, [])

    // Bound to this view: once the user has left the profile, or another account took over, nothing may move the page.
    const linked = view.step === "linked"
    useEffect(() => {
        if (!linked) return
        const timer = window.setTimeout(() => refreshProfile(accountId), REFRESH_DELAY_MS)
        return () => window.clearTimeout(timer)
    }, [linked, accountId])

    // The pressed button is gone or the page has just loaded, so take the reader to the question or the result. A
    // left-over request is only mentioned: it shows up while the user moves through the tabs.
    useEffect(() => {
        const asks = view.step === "confirm" || view.step === "unlink" || view.step === "linked"
        if (asks || (view.message && view.message !== ABANDONED)) panel.current?.focus()
    }, [view])

    const startOwnerLink = useCallback(
        (provider: OwnerProvider) => {
            if (starting.current || view.step !== "idle" || linkStateOf(status, provider) !== "available") return
            const controller = new AbortController()
            starting.current = controller
            setView({ step: "opening", provider, message: null })
            void beginOwnerLink(accountId, provider, controller.signal).then((outcome) => {
                if (controller.signal.aborted || outcome === "leaving" || outcome === "canceled") return
                starting.current = null
                setView(idle(startMessage(outcome, provider)))
            })
        },
        [accountId, status, view.step],
    )

    const askUnlink = useCallback(
        (provider: OwnerProvider) => {
            if (starting.current || view.step !== "idle" || linkStateOf(status, provider) !== "linked") return
            setView({ step: "unlink", provider, message: null })
        },
        [status, view.step],
    )

    const cancel = () => {
        if (view.step === "unlink") return setView(idle(UNLINK_CANCELED))
        starting.current?.abort()
        starting.current = null
        clearPending()
        stripResult()
        setView(idle("uncertain" in view && view.uncertain ? UNCERTAIN : CANCELED))
    }

    const confirm = () => {
        if (view.step === "confirm") {
            setView({ ...view, step: "confirming", message: null })
            void confirmOwnerLink(accountId).then((outcome) => setView((current) => afterConfirm(current, outcome)))
        }
        if (view.step === "unlink" && !removing.current) {
            removing.current = true
            setView({ ...view, step: "unlinking" })
            void unlinkProvider(accountId, view.provider).then((outcome) => {
                removing.current = false
                setView(idle(unlinkMessage(outcome)))
                // Whatever the answer was, only the server knows what is linked now.
                if (outcome !== "session") reload()
            })
        }
    }

    const login = (
        <Button className="mt-2" onClick={() => goToLogin(accountId)}>
            {LOGIN_LABEL}
        </Button>
    )
    const question = questionOf(view)
    const currentUnknown = view.step === "idle" && !view.message && status !== null && status.currentProvider === null
    const options: OwnerLinkOptions = status ? { links: linksOf(status), busy: view.step !== "idle", startOwnerLink, askUnlink } : BLOCKED

    return (
        <div className="flex min-w-0 flex-col gap-3">
            <div
                ref={panel}
                role="group"
                tabIndex={-1}
                aria-label={question ? undefined : "소셜 계정 연결 안내"}
                aria-labelledby={question ? `${id}-title` : undefined}
                aria-describedby={question ? `${id}-points` : undefined}
                className="flex min-w-0 scroll-mt-5 flex-col gap-3 rounded-panel empty:hidden"
            >
                {view.message && (
                    <Notice tone={view.message.tone} title={view.message.title}>
                        <p>{view.message.body}</p>
                        {view.message.login && login}
                    </Notice>
                )}

                {question && (
                    <Surface>
                        <h3 id={`${id}-title`} className="text-body font-bold text-ink">
                            {question.title}
                        </h3>
                        <ul id={`${id}-points`} className="mt-2 list-disc space-y-1 pl-5 text-body-sm text-ink-2">
                            {question.points.map((point) => (
                                <li key={point}>{point}</li>
                            ))}
                        </ul>
                        <div className="mt-4 flex flex-wrap gap-2">
                            <Button variant={question.variant} loading={question.running} onClick={confirm}>
                                {question.label}
                            </Button>
                            <Button disabled={question.running} onClick={cancel}>
                                취소
                            </Button>
                        </div>
                    </Surface>
                )}

                {view.step === "opening" && (
                    <Notice>
                        <p>{PROVIDER_NAME[view.provider]} 확인 화면으로 이동하고 있어요.</p>
                        <Button className="mt-2" onClick={cancel}>
                            취소
                        </Button>
                    </Notice>
                )}

                {linked && (
                    <Notice>
                        <p>{REFRESHING}</p>
                    </Notice>
                )}

                {failed && (
                    <Notice tone={DISCOVERY_FAILED.tone} title={DISCOVERY_FAILED.title}>
                        <p>{DISCOVERY_FAILED.body}</p>
                        <Button className="mt-2" loading={loading} onClick={reload}>
                            다시 확인
                        </Button>
                    </Notice>
                )}

                {currentUnknown && (
                    <Notice title={CURRENT_UNKNOWN.title}>
                        <p>{CURRENT_UNKNOWN.body}</p>
                        {login}
                    </Notice>
                )}

                {view.step === "idle" && status && status.providers.length > 0 && (
                    <p className="text-body-sm text-ink-2">{introText(status.providers)}</p>
                )}
            </div>
            <SocialButtons options={options} render={children} />
        </div>
    )
}

function SocialButtons({ options, render }: { options: OwnerLinkOptions; render: OwnerLinkBoundaryProps["children"] }) {
    return <>{render(options)}</>
}
