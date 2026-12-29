"use client"

import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "@/app/trainer/session"
import AuthFrame from "@/components/auth/AuthFrame"
import { InvitePreviewCard, kindOf, mayGoOn } from "@/components/auth/InviteCard"
import InviteCodeForm from "@/components/auth/InviteCodeForm"
import { useInvitePreview } from "@/components/auth/useInvitePreview"
import { Button, ButtonLink, Notice } from "@/components/ui"
import {
    dropInvite,
    isDelegationToken,
    rememberInviteVisit,
    useHeldInvite,
    useInviteLink,
    type HeldInvite,
} from "@/lib/invite/inviteCode"
import { buildLoginUrl, INVITE_PATH, rememberReturnPath, SIGNUP_PATH } from "@/lib/axios/authRedirect"
import { checkAgreement, useAgreementPhase } from "@/store/agreementStore"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import AcceptInvite from "./AcceptInvite"
import InviteDone, { type Accepted } from "./InviteDone"

/**
 * Where every invitation link leads: `/invite#code=...`. Reads the code, says what it is, and accepts it for the member who
 * is signed in. Nothing is accepted without a tap.
 */
export default function InviteScreen() {
    const { state: link, turn } = useInviteLink()
    const invite = useHeldInvite()
    const unreadable = link === "unreadable" && !invite
    /** Told even after the login has ended, which accepting a trainer invitation does. Another link takes its place. */
    const [accepted, setAccepted] = useState<{ what: Accepted; turn: number } | null>(null)

    const token = useAuthStore((state) => state.token)
    const isLoading = useAuthStore((state) => state.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const gate = resolveGate({ isLoading, session, demoMode, requestAccountId })

    if (accepted?.turn === turn) return <InviteDone accepted={accepted.what} />
    if (link === "unread" || gate === "loading") return <AuthFrame title="초대 받기">{WAITING}</AuthFrame>
    if (gate === "ready" && session) {
        const { accountId } = session
        return (
            <SignedIn
                key={accountId}
                accountId={accountId}
                invite={invite}
                unreadable={unreadable}
                onAccepted={(what) => setAccepted({ what, turn })}
            />
        )
    }
    if (gate === "switched" || gate === "signedOut") {
        return (
            <AuthFrame title="로그인한 계정이 바뀌었어요" body="다른 탭에서 로그인이나 로그아웃을 했어요. 새로고침한 뒤 초대 링크를 다시 열어 주세요.">
                <Button variant="primary" size="lg" block onClick={() => window.location.reload()}>
                    새로고침
                </Button>
            </AuthFrame>
        )
    }
    return invite ? <SignedOut key={invite.turn} invite={invite} /> : <NoInvite unreadable={unreadable} />
}

const WAITING = (
    <p role="status" className="text-body text-ink-2">
        로그인을 확인하고 있어요
    </p>
)

const UNREADABLE = (
    <Notice tone="danger" title="초대 링크가 잘렸거나 바뀌었어요">
        받은 메시지에서 링크 전체를 복사해 붙여 넣어 주세요.
    </Notice>
)

function NoInvite({ unreadable }: { unreadable: boolean }) {
    return (
        <AuthFrame title="초대 받기" body="받은 초대 링크를 열거나 여기에 붙여 넣어 주세요.">
            {unreadable && UNREADABLE}
            <InviteCodeForm />
            <ButtonLink href={buildLoginUrl(INVITE_PATH)} variant="ghost" size="lg" block>
                로그인하기
            </ButtonLink>
        </AuthFrame>
    )
}

function SignedOut({ invite }: { invite: HeldInvite }) {
    const isDelegation = isDelegationToken(invite.code)
    const { state, retry } = useInvitePreview(invite, null)
    const invalid = state.status === "failed" && state.problem.kind === "invalid"

    return (
        <AuthFrame title="초대 받기" line="함께하면 더 꾸준하게.">
            <InvitePreviewCard state={state} isDelegation={isDelegation} onRetry={retry} />
            {invalid && <InviteCodeForm submitLabel="다른 초대 확인" />}
            {mayGoOn(state) && (
                <div className="flex flex-col gap-2">
                    <ButtonLink href={SIGNUP_PATH} variant="primary" size="lg" block>
                        가입하고 초대 받기
                    </ButtonLink>
                    <ButtonLink
                        href={buildLoginUrl(INVITE_PATH)}
                        size="lg"
                        block
                        onClick={() => rememberInviteVisit({ via: "login", kind: kindOf(state, isDelegation) })}
                    >
                        이미 계정이 있어요
                    </ButtonLink>
                    {/* The code is kept nowhere, so the trip to a login loses it. Better said before than after. */}
                    <p className="text-center text-body-sm text-ink-2">계정이 있다면 로그인한 뒤 이 초대 링크를 한 번 더 열어 주세요.</p>
                </div>
            )}
        </AuthFrame>
    )
}

interface SignedInProps {
    accountId: string
    invite: HeldInvite | null
    unreadable: boolean
    onAccepted: (accepted: Accepted) => void
}

/** The terms of the app come first, as on every private screen. This page is public, so the gate does not see to it. */
function SignedIn({ accountId, invite, unreadable, onAccepted }: SignedInProps) {
    const router = useRouter()
    const token = useAuthStore((state) => state.token)
    const phase = useAgreementPhase()
    const asksTerms = phase === "required" || phase === "outdated"

    useEffect(() => {
        if (!asksTerms) return
        rememberReturnPath(INVITE_PATH)
        router.replace("/onboarding")
    }, [asksTerms, router])

    if (phase === "failed" && token) {
        return (
            <AuthFrame title="초대 받기">
                <Notice tone="danger" title="약관 동의를 확인하지 못했어요">
                    <p>연결을 확인하고 다시 시도해 주세요. 초대는 그대로예요.</p>
                    <Button className="mt-2" onClick={() => void checkAgreement(token).catch(() => {})}>
                        다시 확인
                    </Button>
                </Notice>
            </AuthFrame>
        )
    }
    if (phase !== "accepted") return <AuthFrame title="초대 받기">{WAITING}</AuthFrame>
    if (invite && isDelegationToken(invite.code)) return <Delegation code={invite.code} />
    return <AcceptInvite accountId={accountId} invite={invite} notice={unreadable ? UNREADABLE : null} onAccepted={onAccepted} />
}

/** A grant is switched on by its own page, with a second factor. This one only knows how to sign up with it. */
function Delegation({ code }: { code: string }) {
    return (
        <AuthFrame title="관리 권한 초대예요" body="로그인했으니 이제 권한을 켤 수 있어요. 메일이나 메시지로 받은 권한 초대 링크를 다시 열어 주세요.">
            <div className="flex flex-col gap-2">
                <ButtonLink href="/" variant="primary" size="lg" block>
                    홈으로
                </ButtonLink>
                <Button variant="ghost" size="lg" block onClick={() => dropInvite(code)}>
                    다른 초대 쓰기
                </Button>
            </div>
        </AuthFrame>
    )
}
