"use client"

import { type ReactNode, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { useSearchParams } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Button, ButtonLink, EmptyState, Notice } from "@/components/ui"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import trainerApi from "../../api"
import type { TrainerMe } from "../../contract"
import { trainerErrorMessage } from "../../errors"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "../../session"
import { GateMessage } from "../../TrainerClient"
import { useAccountResource } from "../../useAccountResource"
import { MEMBERS_PATH } from "../membersModel"
import { SignInAgain } from "../SignInAgain"
import { careHref, type CareView, readView, withLink } from "./careModel"
import { MemberCare, Untitled } from "./MemberCare"

export default function CareClient() {
    const token = useAuthStore((s) => s.token)
    const isLoading = useAuthStore((s) => s.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const [visit, setVisit] = useState(0)
    const params = useSearchParams()
    const view = readView(params)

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
            <ButtonLink
                href={view.linkId === null ? MEMBERS_PATH : withLink(MEMBERS_PATH, view.linkId)}
                variant="ghost"
                className="mb-2 -ml-3"
                icon={<ArrowLeft className="size-4" aria-hidden />}
            >
                회원 목록
            </ButtonLink>
            {gate === "ready" && session ? (
                <CareHome key={`${session.accountId}:${visit}`} accountId={session.accountId} view={view} />
            ) : (
                <Untitled>
                    {gate === "login" ? (
                        <EmptyState
                            title="로그인이 필요해요"
                            body="로그인하면 연결된 회원의 기록을 볼 수 있어요."
                            action={
                                <ButtonLink href={buildLoginUrl(careHref(view))} variant="primary">
                                    로그인하기
                                </ButtonLink>
                            }
                        />
                    ) : gate === "demo" ? (
                        <SignInAgain returnPath={careHref(view)} />
                    ) : (
                        <GateMessage gate={gate} />
                    )}
                </Untitled>
            )}
        </main>
    )
}

type HomeProps = { accountId: string; view: CareView }

/** A 403 drops everything loaded so far. The role is asked again only when the user does so. */
function CareHome({ accountId, view }: HomeProps) {
    const [denied, setDenied] = useState(false)
    const onForbidden = useCallback(() => setDenied(true), [])

    if (denied) {
        return (
            <Untitled>
                <Notice tone="danger" title="이용 권한이 바뀌었어요">
                    <p>지금 계정으로는 회원 기록을 볼 수 없어요. 권한을 다시 확인해 주세요.</p>
                    <Button className="mt-3" onClick={() => setDenied(false)}>
                        다시 확인
                    </Button>
                </Notice>
            </Untitled>
        )
    }
    return <RoleGate accountId={accountId} view={view} onForbidden={onForbidden} />
}

function RoleGate({ accountId, view, onForbidden }: HomeProps & { onForbidden: () => void }) {
    const me = useAccountResource(accountId, trainerApi.getMe)

    if (me.data) return <CareContent me={me.data} accountId={accountId} view={view} onForbidden={onForbidden} />
    return (
        <Untitled>
            {me.error ? (
                <Notice tone="danger" title="이용 권한을 확인하지 못했어요">
                    <p>{trainerErrorMessage("load", me.error)}</p>
                    <Button className="mt-3" onClick={me.reload}>
                        다시 확인
                    </Button>
                </Notice>
            ) : (
                <GateMessage gate="loading" />
            )}
        </Untitled>
    )
}

/** The role from GET /api/trainer/me decides. Only a trainer's screen asks for anybody's records. */
function CareContent({ me, accountId, view, onForbidden }: HomeProps & { me: TrainerMe; onForbidden: () => void }): ReactNode {
    if (me.role !== "TRAINER") {
        return (
            <Untitled>
                <EmptyState title="트레이너 계정에서 볼 수 있어요" body="연결된 회원이 공유한 기록을 트레이너가 보는 화면이에요." />
            </Untitled>
        )
    }
    if (view.linkId === null) {
        return (
            <Untitled>
                <EmptyState
                    title="회원을 먼저 골라 주세요"
                    body="회원 목록에서 회원을 고르면 기록이 열려요."
                    action={
                        <ButtonLink href={MEMBERS_PATH} variant="primary">
                            회원 목록 보기
                        </ButtonLink>
                    }
                />
            </Untitled>
        )
    }
    return (
        <MemberCare
            key={view.linkId}
            accountId={accountId}
            linkId={view.linkId}
            view={view}
            // Replaced, not pushed: back leaves the member, and coming back finds the same period and day.
            onView={(change) => window.history.replaceState(null, "", careHref({ ...view, ...change }))}
            onForbidden={onForbidden}
        />
    )
}
