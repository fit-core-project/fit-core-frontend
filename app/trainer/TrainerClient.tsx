"use client"

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import { Button, ButtonLink, EmptyState, Notice, Skeleton } from "@/components/ui"
import { AiBudgetAdminEntry } from "@/app/admin/ai-budget/AiBudgetAdminEntry"
import { isPtCalendarEnabled, PT_CALENDAR_PATH } from "@/app/pt-calendar/flag"
import trainerApi from "./api"
import type { TrainerMe } from "./contract"
import { trainerErrorMessage } from "./errors"
import { TRAINER_PATH } from "./flag"
import { HELP_PATH, isHelpEnabled } from "./help/helpRoutes"
import { MemberPanel } from "./MemberPanel"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount, type TrainerGate } from "./session"
import { TrainerPanel } from "./TrainerPanel"
import { useAccountResource } from "./useAccountResource"

export default function TrainerClient() {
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

    return (
        <main className="page-width page-body">
            <h1 className="page-title mb-5">트레이너 연결</h1>
            {gate === "ready" && session ? (
                <TrainerHome key={`${session.accountId}:${visit}`} accountId={session.accountId} />
            ) : (
                <GateMessage gate={gate} />
            )}
        </main>
    )
}

export function GateMessage({ gate }: { gate: TrainerGate }) {
    if (gate === "login") {
        return (
            <EmptyState
                title="로그인이 필요해요"
                body="로그인하면 회원 신청과 루틴 초대를 확인할 수 있어요."
                action={
                    <ButtonLink href={buildLoginUrl(TRAINER_PATH)} variant="primary">
                        로그인하기
                    </ButtonLink>
                }
            />
        )
    }
    if (gate === "demo") {
        return <EmptyState title="테스트 모드에서는 쓸 수 없어요" body="실제 회원과 연결되는 기능이라 내 계정으로 로그인해야 해요." />
    }
    if (gate === "switched" || gate === "signedOut") {
        return (
            <EmptyState
                title={gate === "switched" ? "로그인한 계정이 바뀌었어요" : "로그아웃됐어요"}
                body={
                    gate === "switched"
                        ? "다른 탭에서 계정이 바뀌어 이 화면을 닫았어요. 새로고침하면 지금 계정으로 다시 열려요."
                        : "다른 탭에서 로그아웃했거나 로그인이 만료됐어요. 새로고침한 뒤 다시 로그인해 주세요."
                }
                action={
                    <Button variant="primary" onClick={() => window.location.reload()}>
                        새로고침
                    </Button>
                }
            />
        )
    }
    return <LoadingBlock />
}

function LoadingBlock() {
    return (
        <div className="flex flex-col gap-3" aria-busy="true">
            <span className="sr-only">불러오는 중…</span>
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
        </div>
    )
}

/**
 * A 403 anywhere means the role changed on the server (revoked, suspended). Everything loaded so far is
 * dropped, and the role is asked again only when the user does so: no automatic retry loop.
 */
function TrainerHome({ accountId }: { accountId: string }) {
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
    const me = useAccountResource(accountId, trainerApi.getMe)

    if (me.data) {
        const admin = me.data.role === "ADMIN"
        return (
            <div className="page-stack">
                <nav aria-label="트레이너 기능" className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                    {admin ? <>
                        <ButtonLink href="/admin/accounts" variant="primary">계정 관리</ButtonLink>
                        <ButtonLink href="/privacy/trainer/reports">AI 품질 보고서</ButtonLink>
                    </> : <>
                        <ButtonLink href="/trainer/members" variant="primary">
                            {me.data.role === "TRAINER" ? "회원 관리" : "회원 신청"}
                        </ButtonLink>
                        <ButtonLink href="/trainer/shares">기록 공유</ButtonLink>
                        <ButtonLink href="/coaching">코칭</ButtonLink>
                        {isPtCalendarEnabled() && <ButtonLink href={PT_CALENDAR_PATH}>PT 캘린더</ButtonLink>}
                        {me.data.role === "TRAINER" && me.data.applicationStatus === "APPROVED" && isHelpEnabled() && (
                            <ButtonLink href={HELP_PATH}>코치 도우미</ButtonLink>
                        )}
                        {me.data.role === "MEMBER" && <ButtonLink href="/challenge">주간 챌린지</ButtonLink>}
                        <ButtonLink href="/privacy/trainer">동의 관리</ButtonLink>
                        {me.data.role === "MEMBER" && <ButtonLink href="/ai-budget">AI 이용 횟수</ButtonLink>}
                        {me.data.role === "MEMBER" && <ButtonLink href="/trainer/apply">트레이너 신청</ButtonLink>}
                    </>}
                </nav>
                {admin && <AiBudgetAdminEntry />}
                {!admin && <RoleContent me={me.data} accountId={accountId} onForbidden={onForbidden} />}
            </div>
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
    return <LoadingBlock />
}

/** The role from GET /api/trainer/me is the only thing that picks a view. ADMIN gets neither. */
export function RoleContent({ me, accountId, onForbidden }: { me: TrainerMe; accountId: string; onForbidden: () => void }): ReactNode {
    switch (me.role) {
        case "TRAINER":
            return <TrainerPanel accountId={accountId} onForbidden={onForbidden} />
        case "MEMBER":
            return <MemberPanel accountId={accountId} applicationPending={me.applicationStatus === "PENDING"} onForbidden={onForbidden} />
        case "ADMIN":
            return (
                <EmptyState title="관리자 계정이에요" body="초대를 만들거나 받는 기능은 트레이너와 회원 계정에서만 쓸 수 있어요." />
            )
    }
}
