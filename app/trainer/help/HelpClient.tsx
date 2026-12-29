"use client"

import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { Button, ButtonLink, EmptyState, Notice } from "@/components/ui"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import { trainerErrorMessage } from "../errors"
import { TRAINER_PATH } from "../flag"
import { SignInAgain } from "../members/SignInAgain"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "../session"
import { GateMessage } from "../TrainerClient"
import { GuideLibrary } from "./GuideLibrary"
import { HelpChat } from "./HelpChat"
import { HELP_PATH } from "./helpRoutes"
import { createHelpSession, type HelpSession, type HelpState } from "./helpSession"
import { COACH_NAME } from "./helpText"

export default function HelpClient() {
    const token = useAuthStore((s) => s.token)
    const isLoading = useAuthStore((s) => s.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const gate = resolveGate({ isLoading, session, demoMode, requestAccountId })

    return (
        <main className="page-width page-body">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                    <h1 className="page-title">{COACH_NAME}</h1>
                    <p className="mt-1 text-body-sm text-ink-2">등록된 안내와 볼 수 있도록 허용된 회원 기록에서만 답을 찾아요.</p>
                </div>
                <ButtonLink href={TRAINER_PATH} variant="ghost">
                    트레이너 홈
                </ButtonLink>
            </div>
            {gate === "ready" && session ? (
                <HelpHome key={session.accountId} accountId={session.accountId} />
            ) : gate === "login" ? (
                <EmptyState
                    title="로그인이 필요해요"
                    body="승인된 트레이너 계정으로 로그인하면 쓸 수 있어요."
                    action={
                        <ButtonLink href={buildLoginUrl(HELP_PATH)} variant="primary">
                            로그인하기
                        </ButtonLink>
                    }
                />
            ) : gate === "demo" ? (
                <SignInAgain returnPath={HELP_PATH} />
            ) : (
                <GateMessage gate={gate} />
            )}
        </main>
    )
}

function HelpHome({ accountId }: { accountId: string }) {
    const [session] = useState(() => createHelpSession(accountId))
    const state = useSyncExternalStore(session.subscribe, session.getState, session.getState)
    useEffect(() => session.start(), [session])
    return <HelpContent state={state} session={session} />
}

export function HelpContent({ state, session }: { state: HelpState; session: HelpSession }) {
    if (state.access === "checking") return <GateMessage gate="loading" />
    if (state.access === "denied") {
        return (
            <Notice title="승인된 트레이너만 쓸 수 있어요">
                <p>지금 계정의 트레이너 권한을 확인하지 못했어요.</p>
                <Button variant="secondary" className="mt-3" onClick={session.recheck}>
                    다시 확인
                </Button>
            </Notice>
        )
    }
    if (state.access === "failed") {
        return (
            <Notice tone="danger" title="이용 권한을 확인하지 못했어요">
                <p>{trainerErrorMessage("load", state.accessError ?? "unavailable")}</p>
                <Button variant="secondary" className="mt-3" onClick={session.recheck}>
                    다시 확인
                </Button>
            </Notice>
        )
    }
    return (
        <div className="page-grid">
            <div className="page-stack">
                <HelpChat state={state} session={session} />
            </div>
            <div className="page-stack">
                <GuideLibrary guides={state.guides} withheld={state.withheld} />
            </div>
        </div>
    )
}
