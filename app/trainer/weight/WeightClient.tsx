"use client"

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react"
import { Button, ButtonLink, EmptyState, Notice } from "@/components/ui"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import trainerApi from "../api"
import type { TrainerMe } from "../contract"
import { trainerErrorMessage } from "../errors"
import { SignInAgain } from "../members/SignInAgain"
import { ScreenHeader } from "../ScreenHeader"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "../session"
import { GateMessage } from "../TrainerClient"
import { TRAINER_HOME, TrainerTabs } from "../TrainerTabs"
import { useAccountResource } from "../useAccountResource"
import { MemberWeight } from "./MemberWeight"
import { TrainerWeight } from "./TrainerWeight"
import { WEIGHT_PATH } from "./weightModel"

export default function WeightClient() {
    const token = useAuthStore((s) => s.token)
    const isLoading = useAuthStore((s) => s.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const [visit, setVisit] = useState(0)

    // The back/forward cache would bring back what a member has stopped sharing since. Remounting drops all of it.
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
            <ScreenHeader title="무게 처방과 공유" back={TRAINER_HOME} />
            {gate === "ready" && session ? (
                <WeightHome key={`${session.accountId}:${visit}`} accountId={session.accountId} />
            ) : gate === "login" ? (
                <EmptyState
                    title="로그인이 필요해요"
                    body="로그인하면 무게 공유를 고르거나 회원에게 무게를 처방할 수 있어요."
                    action={
                        <ButtonLink href={buildLoginUrl(WEIGHT_PATH)} variant="primary">
                            로그인하기
                        </ButtonLink>
                    }
                />
            ) : gate === "demo" ? (
                <SignInAgain returnPath={WEIGHT_PATH} />
            ) : (
                <GateMessage gate={gate} />
            )}
        </main>
    )
}

/** For a lost role only. A member who does not share is refused with 403 too, and the panel deals with that itself. */
function WeightHome({ accountId }: { accountId: string }) {
    const [denied, setDenied] = useState(false)
    const onForbidden = useCallback(() => setDenied(true), [])

    if (denied) {
        return (
            <Notice tone="danger" title="이용 권한이 바뀌었어요">
                <p>지금 계정으로는 이 작업을 할 수 없어요. 권한을 다시 확인해 주세요.</p>
                <Button variant="secondary" className="mt-3" onClick={() => setDenied(false)}>
                    다시 확인
                </Button>
            </Notice>
        )
    }
    return <RoleGate accountId={accountId} onForbidden={onForbidden} />
}

function RoleGate({ accountId, onForbidden }: { accountId: string; onForbidden: () => void }) {
    const me = useAccountResource(accountId, trainerApi.getActingMe)

    if (me.data) {
        return (
            <>
                {me.data.role === "TRAINER" && <TrainerTabs current="weight" className="mb-6" />}
                <WeightContent me={me.data} accountId={accountId} onForbidden={onForbidden} />
            </>
        )
    }
    if (me.error) {
        return (
            <Notice tone="danger" title="이용 권한을 확인하지 못했어요">
                <p>{trainerErrorMessage("load", me.error)}</p>
                <Button variant="secondary" className="mt-3" onClick={me.reload}>
                    다시 확인
                </Button>
            </Notice>
        )
    }
    return <GateMessage gate="loading" />
}

/** Only the role from `getActingMe` picks a view. An ADMIN gets neither, unless it is the owner as a trainer. */
export function WeightContent({ me, accountId, onForbidden }: { me: TrainerMe; accountId: string; onForbidden: () => void }): ReactNode {
    switch (me.role) {
        case "TRAINER":
            return <TrainerWeight accountId={accountId} onForbidden={onForbidden} />
        case "MEMBER":
            return <MemberWeight accountId={accountId} onForbidden={onForbidden} />
        case "ADMIN":
            return <EmptyState title="관리자 계정이에요" body="무게 처방과 공유는 회원과 트레이너 계정에서만 쓸 수 있어요." />
    }
}
