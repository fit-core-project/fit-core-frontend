"use client"

import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { Button, ButtonLink, EmptyState, Notice } from "@/components/ui"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import trainerApi from "../api"
import { trainerErrorMessage } from "../errors"
import { SignInAgain } from "../members/SignInAgain"
import { ScreenHeader } from "../ScreenHeader"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "../session"
import { GateMessage } from "../TrainerClient"
import { TRAINER_HOME, TrainerTabs } from "../TrainerTabs"
import { useAccountResource } from "../useAccountResource"
import { SETTLEMENTS_PATH } from "./flag"
import { SettlementsView } from "./SettlementsView"

export default function SettlementsClient() {
    const token = useAuthStore((s) => s.token)
    const isLoading = useAuthStore((s) => s.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const [visit, setVisit] = useState(0)

    // The back/forward cache would bring figures and names back. Remounting on the way in drops all of it.
    useEffect(() => {
        const onPageHide = (event: PageTransitionEvent) => {
            if (event.persisted) setVisit((v) => v + 1)
        }
        window.addEventListener("pagehide", onPageHide)
        return () => window.removeEventListener("pagehide", onPageHide)
    }, [])

    const gate = resolveGate({ isLoading, session, demoMode, requestAccountId })

    return (
        <main className="page-width page-body">
            <ScreenHeader
                title="PT 정산"
                back={TRAINER_HOME}
                body="비활성이거나 종료된 연결의 지난 수업과 남은 횟수예요. 결제와 환불은 여기서 다루지 않아요."
            />
            {gate === "ready" && session ? (
                <RoleGate key={`${session.accountId}:${visit}`} accountId={session.accountId} onRecheck={() => setVisit((v) => v + 1)} />
            ) : gate === "login" ? (
                <EmptyState
                    title="로그인이 필요해요"
                    body="로그인하면 끝난 PT의 수업과 남은 횟수를 볼 수 있어요."
                    action={
                        <ButtonLink href={buildLoginUrl(SETTLEMENTS_PATH)} variant="primary">
                            로그인하기
                        </ButtonLink>
                    }
                />
            ) : gate === "demo" ? (
                <SignInAgain returnPath={SETTLEMENTS_PATH} />
            ) : (
                <GateMessage gate={gate} />
            )}
        </main>
    )
}

/**
 * Only the role from `getActingMe` picks a view. An ADMIN gets neither, unless it is the owner as a trainer, and no
 * settlement is asked for.
 */
function RoleGate({ accountId, onRecheck }: { accountId: string; onRecheck: () => void }) {
    const me = useAccountResource(accountId, trainerApi.getActingMe)
    if (me.data?.role === "ADMIN") {
        return <EmptyState title="관리자 계정이에요" body="PT 정산은 그 연결의 회원과 트레이너만 볼 수 있어요." />
    }
    if (me.data) {
        return (
            <>
                {me.data.role === "TRAINER" && <TrainerTabs current="settlements" className="mb-6" />}
                <SettlementsView accountId={accountId} role={me.data.role} onRecheck={onRecheck} />
            </>
        )
    }
    if (!me.error) return <GateMessage gate="loading" />
    return (
        <Notice tone="danger" title="이용 권한을 확인하지 못했어요">
            <p>{trainerErrorMessage("load", me.error)}</p>
            <Button className="mt-3" onClick={me.reload}>다시 확인</Button>
        </Notice>
    )
}
