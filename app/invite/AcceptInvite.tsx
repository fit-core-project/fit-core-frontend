"use client"

import { useRef, useState, type ReactNode } from "react"
import privacyApi, { type ConsentState } from "@/app/privacy/trainer/privacyApi"
import { NOTICE_ROWS } from "@/app/privacy/trainer/privacyView"
import trainerApi from "@/app/trainer/api"
import { isTrainerEnabled, TRAINER_PATH } from "@/app/trainer/flag"
import { MEMBERS_PATH } from "@/app/trainer/members/membersModel"
import { runForAccount } from "@/app/trainer/session"
import { ResourceView } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import AuthFrame from "@/components/auth/AuthFrame"
import { InviteCard, InviteProblemNotice } from "@/components/auth/InviteCard"
import InviteCodeForm from "@/components/auth/InviteCodeForm"
import { ACCEPT_UNKNOWN, TRAINER_ACCEPT_UNKNOWN } from "@/components/auth/inviteCopy"
import { useInvitePreview } from "@/components/auth/useInvitePreview"
import { Button, ButtonLink, Notice, Skeleton, Surface } from "@/components/ui"
import { invitationApi, inviteProblem, type InvitationKind, type InviteFailure, type InviteProblem } from "@/lib/invite/invitationApi"
import { dropInvite, forgetInviteVisit, readInviteVisit, type HeldInvite, type InviteVisit } from "@/lib/invite/inviteCode"
import { useAuthStore } from "@/store/authStore"
import type { Accepted } from "./InviteDone"

/** One invitation that can be accepted now: the code just opened, or the one reserved by signing up. */
interface Offer {
    key: string
    kind: InvitationKind
    inviterName: string
    expiresAt: string | null
    accept: (consentVersion: string | null) => ReturnType<typeof invitationApi.claim>
}

interface AcceptInviteProps {
    accountId: string
    invite: HeldInvite | null
    /** Shown above everything else, for a link that could not be read. */
    notice: ReactNode
    onAccepted: (accepted: Accepted) => void
}

/** For somebody who is signed in. What they opened comes before what their sign-up reserved. */
export default function AcceptInvite({ accountId, invite, notice, onAccepted }: AcceptInviteProps) {
    const code = invite?.code ?? null
    const pending = useAccountResource(accountId, invitationApi.pending)
    const { state, retry } = useInvitePreview(invite, accountId)
    const [visit] = useState(readInviteVisit)
    const [turn, setTurn] = useState(0)

    const reserved = pending.data ?? []
    const used = state.status === "failed" && state.problem.kind === "invalid"
    // Signing up uses the code up. The link opened once more is invalid then, and the reservation is what it was for.
    const fromCode = state.status === "ready" && invite !== null
    const usesReserved = (state.status === "none" || used) && reserved.length > 0

    if (state.status === "loading" || (!fromCode && pending.loading && pending.data === null)) {
        return (
            <AuthFrame title="초대 받기">
                <div role="status">
                    <span className="sr-only">초대를 확인하고 있어요</span>
                    <Skeleton className="h-28 w-full rounded-panel" />
                </div>
            </AuthFrame>
        )
    }

    if (fromCode || usesReserved) {
        const kept = reserved[turn % Math.max(reserved.length, 1)]
        const offer: Offer = fromCode
            ? { key: `code:${invite.turn}`, ...state.preview, accept: (version) => invitationApi.claim(accountId, invite.code, version) }
            : { key: kept.invitationId, ...kept, accept: (version) => invitationApi.accept(accountId, kept.invitationId, version) }
        const others = fromCode ? reserved.length : reserved.length - 1
        return (
            <AuthFrame title="초대 받기" line="함께하면 더 꾸준하게.">
                {notice}
                <OfferPanel
                    key={offer.key}
                    accountId={accountId}
                    offer={offer}
                    onAccepted={(accepted) => {
                        forgetInviteVisit()
                        dropInvite(code)
                        onAccepted(accepted)
                    }}
                />
                {others > 0 && (
                    <Button variant="ghost" size="lg" block onClick={() => (fromCode ? dropInvite(code) : setTurn((n) => n + 1))}>
                        받아 둔 다른 초대 보기
                    </Button>
                )}
                <LaterLink />
            </AuthFrame>
        )
    }

    return (
        <AuthFrame title="초대 받기">
            {notice}
            {state.status === "failed" ? (
                <InviteProblemNotice problem={state.problem}>{!used && <Button onClick={retry}>다시 확인</Button>}</InviteProblemNotice>
            ) : (
                visit && !notice && <Guidance accountId={accountId} visit={visit} />
            )}
            {pending.error && (
                <Notice tone="danger" title="받아 둔 초대를 확인하지 못했어요">
                    <p>가입할 때 쓴 초대가 있다면 다시 확인해 주세요. 초대는 그대로예요.</p>
                    <Button className="mt-2" loading={pending.loading} onClick={pending.reload}>
                        다시 확인
                    </Button>
                </Notice>
            )}
            <InviteCodeForm submitLabel={state.status === "failed" ? "다른 초대 확인" : undefined} />
            <LaterLink label="홈으로" />
        </AuthFrame>
    )
}

function LaterLink({ label = "나중에 하기" }: { label?: string }) {
    return (
        <ButtonLink
            href="/"
            variant="ghost"
            size="lg"
            block
            onClick={() => {
                forgetInviteVisit()
                dropInvite()
            }}
        >
            {label}
        </ButtonLink>
    )
}

/* ---------- one invitation ---------- */

const loadServiceConsent = (accountId: string): Promise<{ service: ConsentState | null }> =>
    runForAccount(accountId, async () => ({
        service: (await privacyApi.getConsents()).consents.find((item) => item.purpose === "SERVICE") ?? null,
    }))
const needsNoConsent = async (): Promise<{ service: ConsentState | null }> => ({ service: null })

/** Trying again changes nothing: the invitation, the account or the server has to be another one. */
const FINAL: readonly InviteFailure[] = ["invalid", "forbidden", "unsupported"]

function OfferPanel({ accountId, offer, onAccepted }: { accountId: string; offer: Offer; onAccepted: (accepted: Accepted) => void }) {
    const forTrainer = offer.kind === "TRAINER"
    const consent = useAccountResource(accountId, forTrainer ? needsNoConsent : loadServiceConsent)
    /** The version of the notice the box was ticked for. Another version in force leaves the box empty. */
    const [ticked, setTicked] = useState<string | null>(null)
    const [problem, setProblem] = useState<InviteProblem | null>(null)
    const running = useRef(false)
    const [busy, setBusy] = useState(false)

    const accept = async (consentVersion: string | null) => {
        // A second tap can come before React has drawn the disabled button.
        if (running.current) return
        running.current = true
        setBusy(true)
        setProblem(null)
        try {
            const { result, partnerAlias } = await offer.accept(consentVersion)
            onAccepted({ result, trainerName: partnerAlias ?? offer.inviterName })
            // The server has ended every session of the account. This one would only fail at its next request.
            if (result === "TRAINER_GRANTED") useAuthStore.getState().logout({ expired: true })
        } catch (error) {
            const found = inviteProblem(error)
            setProblem(found)
            if (found.kind === "consent" || found.kind === "consentChanged") {
                setTicked(null)
                consent.reload()
            }
        } finally {
            running.current = false
            setBusy(false)
        }
    }

    const ended = problem !== null && FINAL.includes(problem.kind)
    const label = offer.kind === "APPLICATION" ? "신청 보내기" : "초대 수락하기"

    return (
        <>
            <InviteCard kind={offer.kind} inviterName={offer.inviterName} expiresAt={offer.expiresAt} />
            {ended && <AcceptProblem problem={problem} forTrainer={forTrainer} />}
            {ended ? (
                <InviteCodeForm submitLabel="다른 초대 확인" />
            ) : (
                <ResourceView resource={consent} errorTitle="트레이너 기능 안내를 불러오지 못했어요">
                    {({ service }) => {
                        const agreed = forTrainer || service?.granted === true
                        if (!agreed && !service?.available) {
                            return (
                                <Notice title="지금은 트레이너와 연결할 수 없어요">
                                    트레이너 기능 이용 동의를 잠시 받지 않고 있어요. 초대는 그대로예요.
                                </Notice>
                            )
                        }
                        const version = agreed ? null : (service?.version ?? null)
                        return (
                            <>
                                {!agreed && service && (
                                    <ServiceNotice
                                        service={service}
                                        checked={ticked === service.version}
                                        disabled={busy || consent.loading}
                                        onChange={(checked) => setTicked(checked ? service.version : null)}
                                    />
                                )}
                                {forTrainer && (
                                    <p className="text-body-sm text-ink-2">
                                        수락하면 권한이 바뀌어 모든 기기에서 로그아웃돼요. 하던 운동이 있다면 먼저 저장해 주세요.
                                    </p>
                                )}
                                {problem && <AcceptProblem problem={problem} forTrainer={forTrainer} />}
                                <Button
                                    variant="primary"
                                    size="lg"
                                    block
                                    disabled={!agreed && ticked !== version}
                                    loading={busy || consent.loading}
                                    onClick={() => void accept(version)}
                                >
                                    {label}
                                </Button>
                            </>
                        )
                    }}
                </ResourceView>
            )}
        </>
    )
}

function AcceptProblem({ problem, forTrainer }: { problem: InviteProblem; forTrainer: boolean }) {
    const showsLinks = isTrainerEnabled() && !forTrainer && ["hasTrainer", "conflict", "unknown"].includes(problem.kind)
    const link = showsLinks && <ButtonLink href={MEMBERS_PATH}>트레이너 연결 보기</ButtonLink>
    // The request had left when no answer came. "Nothing was found out" would be the wrong thing to say then.
    if (problem.kind === "unknown") {
        const { title, body } = forTrainer ? TRAINER_ACCEPT_UNKNOWN : ACCEPT_UNKNOWN
        return (
            <Notice tone="danger" title={title}>
                <p>{body}</p>
                {link && <div className="mt-2">{link}</div>}
            </Notice>
        )
    }
    return <InviteProblemNotice problem={problem}>{link}</InviteProblemNotice>
}

/** The notice comes from the server, and what is sent back is the version that was read here. */
function ServiceNotice({
    service,
    checked,
    disabled,
    onChange,
}: {
    service: ConsentState
    checked: boolean
    disabled: boolean
    onChange: (checked: boolean) => void
}) {
    return (
        <Surface className="flex flex-col gap-4">
            <h2 className="text-body font-bold text-ink">{service.notice.title}</h2>
            <dl className="flex flex-col gap-3 text-body-sm">
                {NOTICE_ROWS.map(([field, label]) => (
                    <div key={field}>
                        <dt className="font-bold text-ink">{label}</dt>
                        <dd className="mt-0.5 text-ink-2">{service.notice[field]}</dd>
                    </div>
                ))}
            </dl>
            <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
                <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={checked}
                    disabled={disabled}
                    onChange={(event) => onChange(event.target.checked)}
                />
                위 내용을 확인했고 동의해요.
            </label>
        </Surface>
    )
}

/* ---------- no invitation here ---------- */

/** The code is gone after a trip to a login, so this says how to go on from what this tab was doing. */
function Guidance({ accountId, visit }: { accountId: string; visit: InviteVisit }) {
    if (visit.via === "login") {
        return <Notice title="로그인했어요">이제 받은 초대 링크를 한 번 더 열거나, 아래에 붙여 넣어 주세요.</Notice>
    }
    if (visit.kind === "DELEGATION") {
        return <Notice title="가입했어요">받은 권한 초대 링크를 다시 열면 권한을 켤 수 있어요.</Notice>
    }
    // Without a kind the invitation may have been one for a trainer as well.
    if (visit.kind === "TRAINER" || visit.kind === null) return <NewTrainer accountId={accountId} />
    return <OpenAgain />
}

const OpenAgain = () => (
    <Notice title="가입했어요">
        트레이너와 연결하려면 받은 초대 링크를 한 번 더 열거나, 아래에 붙여 넣어 주세요.
    </Notice>
)

/** A trainer invitation is complete with the sign-up. The role is asked from the server and never taken from the token. */
function NewTrainer({ accountId }: { accountId: string }) {
    const me = useAccountResource(accountId, trainerApi.getMe)
    if (me.data?.role !== "TRAINER") return me.loading ? <Skeleton className="h-20 w-full" /> : <OpenAgain />
    return (
        <Notice title="트레이너로 가입했어요">
            <p>이제 회원을 초대하고 관리할 수 있어요.</p>
            {isTrainerEnabled() && (
                <ButtonLink href={TRAINER_PATH} variant="primary" className="mt-2" onClick={forgetInviteVisit}>
                    트레이너 화면 열기
                </ButtonLink>
            )}
        </Notice>
    )
}
