"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "@/app/trainer/session"
import { Button, Notice, Surface } from "@/components/ui"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import { fetchOwnerProviders, OWNER_PROVIDERS, type OwnerProvider } from "./ownerLinkApi"
import {
    ABANDONED,
    ARRIVAL_MESSAGE,
    CANCELED,
    CONFIRM_MESSAGE,
    confirmText,
    DISCOVERY_FAILED,
    introText,
    PROVIDER_NAME,
    REFRESHING,
    START_MESSAGE,
    UNCERTAIN,
    type Message,
} from "./ownerLinkCopy"
import {
    beginOwnerLink,
    clearPending,
    confirmOwnerLink,
    currentConfirmation,
    readArrival,
    REFRESH_DELAY_MS,
    refreshProfile,
    stripResult,
    watchAccount,
    type ConfirmOutcome,
} from "./ownerLinkFlow"

export interface OwnerLinkOptions {
    /**
     * Providers that must go through startOwnerLink, never through the ordinary link flow. While the server has not
     * answered this names both, with `busy` on, so no click can fall back to the ordinary flow by accident.
     */
    ownerProviders: readonly OwnerProvider[]
    /** A request is running or waits for the user, or the capability is unknown. Clicks should do nothing. */
    busy: boolean
    startOwnerLink: (provider: OwnerProvider) => void
}

interface OwnerLinkBoundaryProps {
    children: (options: OwnerLinkOptions) => ReactNode
}

const BLOCKED: OwnerLinkOptions = { ownerProviders: OWNER_PROVIDERS, busy: true, startOwnerLink: () => {} }
/** The demo has no server account: the buttons keep doing whatever they did, and nothing is asked. */
const ORDINARY: OwnerLinkOptions = { ownerProviders: [], busy: false, startOwnerLink: () => {} }

/**
 * Lets the owner move an empty Google or Naver account into the signed-in profile. Whether that is allowed is the
 * server's answer alone; no role is read here.
 */
export default function OwnerLinkBoundary({ children }: OwnerLinkBoundaryProps) {
    const token = useAuthStore((state) => state.token)
    const isLoading = useAuthStore((state) => state.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const gate = resolveGate({ isLoading, session, demoMode, requestAccountId })

    // Not tied to this component: a logout unmounts the page before an effect of the next render could clean up.
    useEffect(watchAccount, [])

    if (gate === "ready" && session) {
        return (
            <AccountOwnerLink key={session.accountId} accountId={session.accountId}>
                {children}
            </AccountOwnerLink>
        )
    }
    return <>{children(gate === "demo" ? ORDINARY : BLOCKED)}</>
}

/** The server's list for this account. `providers` is null until it has answered the latest question. */
function useOwnerProviders(accountId: string) {
    const [attempt, setAttempt] = useState(0)
    const [settled, setSettled] = useState<{ attempt: number; providers: OwnerProvider[] | null } | null>(null)

    useEffect(() => {
        const controller = new AbortController()
        const settle = (providers: OwnerProvider[] | null) => {
            if (!controller.signal.aborted) setSettled({ attempt, providers })
        }
        fetchOwnerProviders(accountId, controller.signal).then(settle, () => settle(null))
        return () => controller.abort()
    }, [accountId, attempt])

    const retry = useCallback(() => setAttempt((n) => n + 1), [])
    const loading = settled?.attempt !== attempt
    return { providers: loading ? null : settled.providers, loading, failed: settled !== null && settled.providers === null, retry }
}

type View =
    | { step: "idle"; message: Message | null }
    | { step: "opening" | "linked"; provider: OwnerProvider; message: null }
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
    // The buttons stay locked until the page has loaded again: this profile and its provider list are out of date.
    if (outcome === "linked") return { step: "linked", provider: view.provider, message: null }
    if (outcome === "unknown") return { ...view, step: "confirm", message: CONFIRM_MESSAGE.unknown, uncertain: true }
    return idle(view.uncertain && outcome !== "session" ? UNCERTAIN : CONFIRM_MESSAGE[outcome])
}

function AccountOwnerLink({ accountId, children }: OwnerLinkBoundaryProps & { accountId: string }) {
    const { providers, loading, failed, retry } = useOwnerProviders(accountId)
    const [view, setView] = useState(() => firstView(accountId))
    const starting = useRef<AbortController | null>(null)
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
        if (view.step === "confirm" || view.step === "linked" || (view.message && view.message !== ABANDONED)) panel.current?.focus()
    }, [view])

    const startOwnerLink = useCallback(
        (provider: OwnerProvider) => {
            if (starting.current || view.step !== "idle" || !providers?.includes(provider)) return
            const controller = new AbortController()
            starting.current = controller
            setView({ step: "opening", provider, message: null })
            void beginOwnerLink(accountId, provider, controller.signal).then((outcome) => {
                if (controller.signal.aborted || outcome === "leaving" || outcome === "canceled") return
                starting.current = null
                setView(idle(START_MESSAGE[outcome]))
            })
        },
        [accountId, providers, view.step],
    )

    const cancel = () => {
        starting.current?.abort()
        starting.current = null
        clearPending()
        stripResult()
        setView(idle("uncertain" in view && view.uncertain ? UNCERTAIN : CANCELED))
    }

    const confirm = () => {
        if (view.step !== "confirm") return
        setView({ ...view, step: "confirming", message: null })
        void confirmOwnerLink(accountId).then((outcome) => setView((current) => afterConfirm(current, outcome)))
    }

    const asking = view.step === "confirm" || view.step === "confirming"
    const question = asking ? confirmText(view.provider) : null
    const options: OwnerLinkOptions = providers ? { ownerProviders: providers, busy: view.step !== "idle", startOwnerLink } : BLOCKED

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
                            <Button variant="primary" loading={view.step === "confirming"} onClick={confirm}>
                                {view.step === "confirming" ? "연결하는 중" : "확인했어요, 연결하기"}
                            </Button>
                            <Button disabled={view.step === "confirming"} onClick={cancel}>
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
                        <Button className="mt-2" loading={loading} onClick={retry}>
                            다시 확인
                        </Button>
                    </Notice>
                )}

                {view.step === "idle" && providers && providers.length > 0 && (
                    <p className="text-body-sm text-ink-2">{introText(providers)}</p>
                )}
            </div>
            <SocialButtons options={options} render={children} />
        </div>
    )
}

function SocialButtons({ options, render }: { options: OwnerLinkOptions; render: OwnerLinkBoundaryProps["children"] }) {
    return <>{render(options)}</>
}
