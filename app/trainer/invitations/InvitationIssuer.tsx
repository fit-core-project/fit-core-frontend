"use client"

/**
 * Issues one-use invitations. The one component for both issuers:
 *   <InvitationIssuer accountId={accountId} kind="MEMBER" remaining={capacity?.remaining} />   a trainer's member list
 *   <InvitationIssuer accountId={accountId} kind="TRAINER" />                                  the owner's account page
 * The host only says who is signed in. The server decides who may issue what, and a refusal stays inside this component.
 */
import { useCallback, useRef, useState } from "react"
import { Button, EmptyState, Notice, Skeleton, Surface, Tag } from "@/components/ui"
import { formatKstDateTime } from "../format"
import { ConfirmSheet, RefreshButton } from "../shared"
import { useAccountResource } from "../useAccountResource"
import invitationsApi, { canInvite, type Invitation, type InvitationKind, type IssuedInvitation } from "./invitationsApi"
import {
    classifyInvitationError,
    INVITATION_STATUS_LABEL,
    isOpen,
    issueErrorMessage,
    loadErrorMessage,
    revokeErrorMessage,
    SHARE_TEXT,
    shownStatus,
} from "./invitationsModel"
import { InviteLinkCard, useDropOnLeave } from "./InviteLinkCard"

const COPY: Record<InvitationKind, { about: string; issue: string; issued: string; empty: string }> = {
    MEMBER: {
        about: "한 사람이 7일 안에 한 번 쓸 수 있는 링크예요. 받은 회원이 로그인하고 동의하면 따로 승인하지 않아도 바로 연결돼요.",
        issue: "회원 초대 링크 만들기",
        issued: "회원 초대 링크",
        empty: "회원마다 링크를 하나씩 만들어 보내 주세요.",
    },
    TRAINER: {
        about: "한 사람이 7일 안에 한 번 쓸 수 있는 링크예요. 받은 사람이 로그인하면 바로 트레이너 계정이 되니, 확인한 사람에게만 보내 주세요.",
        issue: "트레이너 초대 링크 만들기",
        issued: "트레이너 초대 링크",
        empty: "트레이너마다 링크를 하나씩 만들어 보내 주세요.",
    },
}

type Outcome = { tone: "info" | "danger"; text: string }

export function InvitationIssuer(props: { accountId: string; kind: InvitationKind; /** Free seats, when they are known. */ remaining?: number | null }) {
    if (!canInvite()) {
        return <Notice title="이전 화면에서는 초대를 보낼 수 없어요">초대 링크는 실제 계정에서만 만들 수 있어요.</Notice>
    }
    return <Issuer key={`${props.accountId}:${props.kind}`} {...props} />
}

function Issuer({ accountId, kind, remaining = null }: { accountId: string; kind: InvitationKind; remaining?: number | null }) {
    const load = useCallback((id: string) => invitationsApi.list(id, kind), [kind])
    const invitations = useAccountResource(accountId, load)
    /** Component state only: never storage, URL, toast or log. */
    const [issued, setIssued] = useState<IssuedInvitation | null>(null)
    const [busy, setBusy] = useState(false)
    /** `busy` is known one render later, too late for the second press of a double tap. */
    const running = useRef(false)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [revoking, setRevoking] = useState<Invitation | null>(null)
    useDropOnLeave(() => setIssued(null))
    const copy = COPY[kind]

    const run = async (request: () => Promise<Outcome | null>, failed: (cause: unknown) => string) => {
        if (running.current) return
        running.current = true
        setBusy(true)
        setOutcome(null)
        try {
            setOutcome(await request())
        } catch (cause) {
            setOutcome({ tone: "danger", text: failed(cause) })
        }
        running.current = false
        setBusy(false)
        setRevoking(null)
        // Also after a failure: it may have happened although its answer was lost.
        invitations.reload()
    }

    const issue = () =>
        run(
            async () => {
                setIssued(await invitationsApi.issue(accountId, kind))
                return null
            },
            (cause) => issueErrorMessage(classifyInvitationError(cause)),
        )

    const revoke = ({ invitationId }: Invitation) =>
        run(
            async () => {
                await invitationsApi.revoke(accountId, invitationId)
                setIssued((current) => (current?.invitationId === invitationId ? null : current))
                return { tone: "info", text: "초대를 취소했어요. 이 링크로는 더 들어올 수 없어요." }
            },
            (cause) => revokeErrorMessage(classifyInvitationError(cause)),
        )

    // Nothing is offered until the server has shown that it has invitations.
    if (invitations.data === null) {
        return invitations.error ? (
            <Notice tone={invitations.error === "notFound" ? "info" : "danger"} title={invitations.error === "notFound" ? undefined : "초대를 불러오지 못했어요"}>
                <p>{loadErrorMessage(invitations.error)}</p>
                {invitations.error !== "notFound" && (
                    <Button className="mt-2" onClick={invitations.reload}>
                        다시 불러오기
                    </Button>
                )}
            </Notice>
        ) : (
            <Skeleton className="h-40 w-full" />
        )
    }

    // eslint-disable-next-line react-hooks/purity -- only decides whether a deadline has passed
    const now = Date.now()
    const open = invitations.data.filter((row) => isOpen(row, now))
    const past = invitations.data.filter((row) => !isOpen(row, now))

    return (
        <div className="flex flex-col gap-4">
            {issued && (
                <InviteLinkCard
                    key={issued.invitationId}
                    title={copy.issued}
                    note={`${formatKstDateTime(issued.expiresAt)}까지 한 사람만 쓸 수 있어요. 이 링크는 지금만 볼 수 있으니 닫기 전에 보내 주세요.`}
                    url={issued.url}
                    shareText={SHARE_TEXT[kind]}
                >
                    <div className="grid grid-cols-2 gap-2">
                        <Button variant="ghost" disabled={busy} onClick={() => setIssued(null)}>
                            링크 닫기
                        </Button>
                        <Button variant="ghost" loading={busy} onClick={() => void issue()}>
                            한 명 더 초대
                        </Button>
                    </div>
                </InviteLinkCard>
            )}
            {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
            {!issued && (
                <Surface className="flex flex-col gap-4">
                    <p className="text-body-sm text-ink">{copy.about}</p>
                    <Button variant="primary" size="lg" block loading={busy && !revoking} onClick={() => void issue()}>
                        {copy.issue}
                    </Button>
                </Surface>
            )}
            {remaining !== null && open.length > remaining && (
                <Notice>
                    {remaining === 0 ? "지금은 남은 자리가 없어요." : `남은 자리는 ${remaining}개인데 대기 중인 초대는 ${open.length}건이에요.`} 자리가 없으면 링크를 열어도
                    연결되지 않아요. 자리가 생기면 같은 링크로 다시 들어올 수 있어요.
                </Notice>
            )}

            <div className="flex items-center justify-between gap-2">
                <h3 className="text-body font-bold text-ink tabular-nums">보낸 초대 {open.length > 0 && `· 대기 ${open.length}건`}</h3>
                <RefreshButton resource={invitations} label="보낸 초대" />
            </div>
            {invitations.data.length === 0 ? (
                <EmptyState title="아직 보낸 초대가 없어요" body={copy.empty} />
            ) : (
                open.length > 0 && <InvitationList rows={open} now={now} busy={busy} onRevoke={setRevoking} />
            )}
            {past.length > 0 && (
                <details>
                    <summary className="flex min-h-11 cursor-pointer items-center text-body-sm font-bold text-ink tabular-nums">끝난 초대 {past.length}건</summary>
                    <InvitationList rows={past} now={now} busy={busy} onRevoke={setRevoking} />
                </details>
            )}

            <ConfirmSheet
                open={revoking !== null}
                title="이 초대를 취소할까요?"
                description={revoking ? `${formatKstDateTime(revoking.createdAt)}에 만든 초대` : ""}
                confirmLabel="초대 취소"
                danger
                busy={busy}
                onConfirm={() => revoking && void revoke(revoking)}
                onClose={() => {
                    if (!busy) setRevoking(null)
                }}
            >
                <p className="text-body-sm text-ink">보낸 링크가 바로 막혀요. 다시 초대하려면 새 링크를 보내야 해요.</p>
            </ConfirmSheet>
        </div>
    )
}

/** A link names nobody, so when it was made is what tells two of them apart. */
function InvitationList({ rows, now, busy, onRevoke }: { rows: readonly Invitation[]; now: number; busy: boolean; onRevoke: (row: Invitation) => void }) {
    return (
        <ul className="flex flex-col divide-y divide-hairline rounded-panel border border-hairline bg-ground px-4">
            {rows.map((row) => {
                const made = `${formatKstDateTime(row.createdAt)}에 만듦`
                return (
                    <li key={row.invitationId} className="flex min-h-14 items-center gap-3 py-2.5">
                        <div className="min-w-0 flex-1 text-body-sm tabular-nums">
                            <p className="flex flex-wrap items-center gap-1.5 font-bold text-ink">
                                {made}
                                <Tag>{INVITATION_STATUS_LABEL[shownStatus(row, now)]}</Tag>
                            </p>
                            {isOpen(row, now) && <p className="mt-0.5 text-ink-2">{formatKstDateTime(row.expiresAt)}까지</p>}
                        </div>
                        {isOpen(row, now) && (
                            <Button variant="danger-ghost" className="shrink-0" disabled={busy} aria-label={`${made}, 초대 취소`} onClick={() => onRevoke(row)}>
                                취소
                            </Button>
                        )}
                    </li>
                )
            })}
        </ul>
    )
}
