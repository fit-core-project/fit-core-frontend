"use client"

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react"
import { Button, ButtonLink, EmptyState, Notice } from "@/components/ui"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import trainerApi from "../api"
import type { TrainerMe, TrainerRole } from "../contract"
import { trainerErrorMessage } from "../errors"
import { TRAINER_PATH } from "../flag"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "../session"
import { GateMessage } from "../TrainerClient"
import { TrainerTabs } from "../TrainerTabs"
import { useAccountResource } from "../useAccountResource"
import { MemberApplications } from "./MemberApplications"
import { MEMBERS_PATH } from "./membersModel"
import { forgetRoster, useForgetRoster } from "./rosterMemory"
import { SignInAgain } from "./SignInAgain"
import { TrainerMembers } from "./TrainerMembers"

export default function MembersClient() {
    const token = useAuthStore((s) => s.token)
    const isLoading = useAuthStore((s) => s.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const [visit, setVisit] = useState(0)

    // The back/forward cache would bring a displayed code back. Remounting on the way in drops all of it.
    useEffect(() => {
        const onPageHide = (event: PageTransitionEvent) => {
            if (event.persisted) setVisit((v) => v + 1)
        }
        window.addEventListener("pagehide", onPageHide)
        return () => window.removeEventListener("pagehide", onPageHide)
    }, [])

    const gate = resolveGate({ isLoading, session, demoMode, requestAccountId })
    useForgetRoster(gate !== "ready" && gate !== "loading")

    return (
        <main className="page-width page-body">
            {gate === "ready" && session ? (
                <MembersHome key={`${session.accountId}:${visit}`} accountId={session.accountId} />
            ) : (
                <>
                    <MembersHeader />
                    {gate === "login" ? (
                        <EmptyState
                            title="로그인이 필요해요"
                            body="로그인하면 회원 신청을 보내거나 관리할 수 있어요."
                            action={
                                <ButtonLink href={buildLoginUrl(MEMBERS_PATH)} variant="primary">
                                    로그인하기
                                </ButtonLink>
                            }
                        />
                    ) : gate === "demo" ? (
                        <SignInAgain returnPath={MEMBERS_PATH} />
                    ) : (
                        <GateMessage gate={gate} />
                    )}
                </>
            )}
        </main>
    )
}

/** Named as in the menu of each role. */
function MembersHeader({ role }: { role?: TrainerRole }) {
    return (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <h1 className="page-title">{role === "MEMBER" ? "회원 신청" : "회원 관리"}</h1>
            {role === "TRAINER" ? (
                <div className="w-full">
                    <TrainerTabs current="members" />
                </div>
            ) : (
                <ButtonLink href={TRAINER_PATH} variant="ghost">
                    루틴 받기로 가기
                </ButtonLink>
            )}
        </div>
    )
}

/** A 403 drops everything loaded so far. The role is asked again only when the user does so. */
function MembersHome({ accountId }: { accountId: string }) {
    const [denied, setDenied] = useState(false)
    const onForbidden = useCallback(() => {
        forgetRoster()
        setDenied(true)
    }, [])

    if (denied) {
        return (
            <>
                <MembersHeader />
                <Notice tone="danger" title="이용 권한이 바뀌었어요">
                    <p>지금 계정으로는 이 작업을 할 수 없어요. 권한을 다시 확인해 주세요.</p>
                    <Button variant="secondary" className="mt-3" onClick={() => setDenied(false)}>
                        다시 확인
                    </Button>
                </Notice>
            </>
        )
    }
    return <RoleGate accountId={accountId} onForbidden={onForbidden} />
}

function RoleGate({ accountId, onForbidden }: { accountId: string; onForbidden: () => void }) {
    const me = useAccountResource(accountId, trainerApi.getActingMe)
    useForgetRoster(me.data !== null && me.data.role !== "TRAINER")

    return (
        <>
            <MembersHeader role={me.data?.role} />
            {me.data ? (
                <MembersContent me={me.data} accountId={accountId} onForbidden={onForbidden} />
            ) : me.error ? (
                <Notice tone="danger" title="이용 권한을 확인하지 못했어요">
                    <p>{trainerErrorMessage("load", me.error)}</p>
                    <Button variant="secondary" className="mt-3" onClick={me.reload}>
                        다시 확인
                    </Button>
                </Notice>
            ) : (
                <GateMessage gate="loading" />
            )}
        </>
    )
}

/** Only the role from `getActingMe` picks a view. An ADMIN gets neither, unless it is the owner as a trainer. */
export function MembersContent({ me, accountId, onForbidden }: { me: TrainerMe; accountId: string; onForbidden: () => void }): ReactNode {
    switch (me.role) {
        case "TRAINER":
            return <TrainerMembers accountId={accountId} onForbidden={onForbidden} />
        case "MEMBER":
            return <MemberApplications accountId={accountId} onForbidden={onForbidden} />
        case "ADMIN":
            return <EmptyState title="관리자 계정이에요" body="회원 신청과 승인은 회원과 트레이너 계정에서만 할 수 있어요." />
    }
}
