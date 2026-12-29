"use client"

import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { Button, ButtonLink, EmptyState, Notice } from "@/components/ui"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { loginKeyOf } from "@/lib/session/token"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import { trainerErrorMessage } from "../errors"
import { SignInAgain } from "../members/SignInAgain"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "../session"
import { GateMessage } from "../TrainerClient"
import { GuideLibrary } from "./GuideLibrary"
import { HelpChat, HelpHeader } from "./HelpChat"
import { dropQuery, HELP_PATH, readLinkParam } from "./helpRoutes"
import { createHelpSession, type HelpSession, type HelpState } from "./helpSession"

export default function HelpClient() {
    const token = useAuthStore((s) => s.token)
    const isLoading = useAuthStore((s) => s.isLoading)
    const login = useAuthStore(loginKeyOf)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const gate = resolveGate({ isLoading, session, demoMode, requestAccountId })

    return (
        // As high as the space between the headers, so that only the conversation scrolls. On a very low screen the page does.
        <main className="page-width flex min-h-[26rem] flex-1 flex-col gap-3 pt-2 max-lg:px-4 lg:gap-5 lg:py-6">
            {gate === "ready" && session ? (
                // The same account in another role is another conversation. A renewed token goes on with the one on screen.
                <HelpHome key={login} accountId={session.accountId} />
            ) : (
                <>
                    <HelpHeader />
                    {gate === "login" ? (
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
                </>
            )}
        </main>
    )
}

function HelpHome({ accountId }: { accountId: string }) {
    const [session] = useState(() => createHelpSession(accountId, readLinkParam()))
    const state = useSyncExternalStore(session.subscribe, session.getState, session.getState)
    useEffect(() => session.start(), [session])
    useEffect(dropQuery, [])
    return <HelpContent state={state} session={session} />
}

export function HelpContent({ state, session }: { state: HelpState; session: HelpSession }) {
    if (state.access === "ready") return <HelpChat state={state} session={session} library={<GuideLibrary guides={state.guides} withheld={state.withheld} />} />
    return (
        <>
            <HelpHeader />
            {state.access === "checking" ? (
                <GateMessage gate="loading" />
            ) : (
                <Notice
                    tone={state.access === "failed" ? "danger" : "info"}
                    title={state.access === "failed" ? "이용 권한을 확인하지 못했어요" : "승인된 트레이너만 쓸 수 있어요"}
                >
                    <p>
                        {state.access === "failed" ? trainerErrorMessage("load", state.accessError ?? "unavailable") : "지금 계정의 트레이너 권한을 확인하지 못했어요."}
                    </p>
                    <Button variant="secondary" className="mt-3" onClick={session.recheck}>
                        다시 확인
                    </Button>
                </Notice>
            )}
        </>
    )
}
