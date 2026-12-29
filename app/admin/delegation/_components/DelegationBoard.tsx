"use client"

import { useCallback, useState } from "react"
import { OutcomeNotice, PagedList, RemoteSection, type Outcome } from "@/app/admin/accounts/_components/parts"
import { useAccess, useFocusTarget, useRemote } from "@/app/admin/accounts/_lib/accessSession"
import type { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { formatDateTime } from "@/app/admin/accounts/_lib/trainerAdminModel"
import { Button, ButtonLink, EmptyState, Section, Tag } from "@/components/ui"
import { GRANT_LABEL } from "@/lib/api/staff/delegationAccessApi"
import type { Grant } from "../_lib/delegationApi"
import delegationApi from "../_lib/delegationClient"
import { OWNER_ONLY, auditLabel, auditPerson, delegationFailureMessage, personLabel, personName } from "../_lib/delegationModel"
import { InviteList, NewInvite } from "./InviteSection"
import { RevokeSheet } from "./RevokeSheet"

const loadDirectory = (signal: AbortSignal) => delegationApi.getDirectory(signal)

/** The server lets only the owner in, so nobody else's screen asks it anything. */
export default function DelegationBoard() {
    const { access } = useAccess()
    if (access.owner) return <OwnerBoard />
    return (
        <EmptyState
            title="소유자만 열 수 있어요"
            body="운영 권한을 맡기거나 해제하는 일은 소유자만 할 수 있어요."
            action={<ButtonLink href="/admin/accounts">계정 관리로 가기</ButtonLink>}
        />
    )
}

function OwnerBoard() {
    const { remote, reload } = useRemote(loadDirectory)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [outcomeRef, focusOutcome] = useFocusTarget<HTMLDivElement>()
    /** Stays mounted after closing, so <dialog> can hand the focus back. A new id starts with an empty checkbox. */
    const [revoking, setRevoking] = useState<{ id: number; open: boolean; grant: Grant } | null>(null)
    /** Each change adds an audit entry. */
    const [changes, setChanges] = useState(0)

    const directory = remote.phase === "ready" ? remote.data : null
    const closeSheet = () => setRevoking((current) => current && { ...current, open: false })

    const settled = (next: Outcome | null) => {
        closeSheet()
        setOutcome(next)
        setChanges((n) => n + 1)
        reload()
        if (next) focusOutcome()
    }
    const failed = (error: TrainerAdminError) => settled({ tone: "danger", ...delegationFailureMessage(error) })

    if (remote.phase === "ready" && remote.data === null) {
        return <EmptyState title="아직 열리지 않은 기능이에요" body="서버에 권한 위임이 준비되면 이곳에서 초대할 수 있어요." />
    }

    return (
        <div className="page-stack">
            <div ref={outcomeRef} tabIndex={-1} className="outline-none empty:hidden">
                <OutcomeNotice outcome={outcome} />
            </div>
            <div className="page-grid">
                <div className="page-stack min-w-0">
                    <Section title="권한을 맡긴 사람">
                        <RemoteSection remote={remote} label="권한을 맡긴 사람" onRetry={reload}>
                            {(loaded) =>
                                loaded && loaded.grants.length > 0 ? (
                                    <ul aria-label="권한을 맡긴 사람 목록" className="divide-y divide-hairline border-y border-hairline">
                                        {loaded.grants.map((grant) => (
                                            <GrantRow
                                                key={grant.grantId}
                                                grant={grant}
                                                onRevoke={() => setRevoking((current) => ({ id: (current?.id ?? 0) + 1, open: true, grant }))}
                                            />
                                        ))}
                                    </ul>
                                ) : (
                                    <EmptyState title="아직 맡긴 사람이 없어요" body="초대 링크를 만들어 믿을 수 있는 사람에게 전해 주세요." />
                                )
                            }
                        </RemoteSection>
                    </Section>
                    {directory && <InviteList invites={directory.invites} onDone={settled} onFailed={failed} />}
                </div>
                <div className="page-stack min-w-0">
                    <NewInvite onDone={settled} onFailed={failed} />
                    <Section title="맡길 수 없는 일">
                        <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink">
                            {OWNER_ONLY.map((item) => (
                                <li key={item}>{item}</li>
                            ))}
                        </ul>
                    </Section>
                </div>
            </div>
            {/* Both keys below count from one, so each needs its own prefix. */}
            {directory && <AuditSection key={`audit:${changes}`} grants={directory.grants} />}
            {revoking && (
                <RevokeSheet
                    key={`revoke:${revoking.id}`}
                    grant={revoking.grant}
                    open={revoking.open}
                    onClose={closeSheet}
                    onDone={() => settled({ tone: "info", title: `${GRANT_LABEL[revoking.grant.grantType]} 권한을 해제했어요`, body: personLabel(revoking.grant) })}
                    onFailed={failed}
                />
            )}
        </div>
    )
}

function GrantRow({ grant, onRevoke }: { grant: Grant; onRevoke: () => void }) {
    return (
        <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-col gap-1">
                <p className="flex flex-wrap items-center gap-2">
                    <span className="text-body font-bold break-words text-ink">{personName(grant)}</span>
                    <Tag>{GRANT_LABEL[grant.grantType]}</Tag>
                    {!grant.active && <Tag tone="danger">작동 안 함</Tag>}
                </p>
                <p className="text-body-sm break-all text-ink-2">{grant.maskedEmail ?? "이메일 비공개"}</p>
                <p className="text-body-sm tabular-nums text-ink-2">{formatDateTime(grant.grantedAt)}부터</p>
                {!grant.active && <p className="text-body-sm text-ink">계정이 정지됐거나 역할이 바뀌어 권한이 끝났어요. 다시 맡기려면 새로 초대하세요.</p>}
            </div>
            <Button
                variant="danger-ghost"
                className="-ml-3 shrink-0 self-start sm:ml-0"
                aria-label={`${GRANT_LABEL[grant.grantType]} ${personLabel(grant)}, 권한 해제하기`}
                onClick={onRevoke}
            >
                해제하기
            </Button>
        </li>
    )
}

function AuditSection({ grants }: { grants: Grant[] }) {
    const [page, setPage] = useState(0)
    const load = useCallback((signal: AbortSignal) => delegationApi.getAudit(page, signal), [page])
    const { remote, reload } = useRemote(load)
    return (
        <Section title="권한 기록">
            <RemoteSection remote={remote} label="권한 기록" onRetry={reload}>
                {(data) => (
                    <PagedList
                        data={data}
                        label="권한 기록"
                        emptyTitle="아직 기록이 없어요"
                        emptyBody="초대하거나 해제하면 이곳에 남아요."
                        itemKey={(item) => item.auditId}
                        onPage={setPage}
                    >
                        {(item) => (
                            <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                                <div className="min-w-0">
                                    <p className="text-body-sm font-bold text-ink">
                                        {item.grantType ? `${GRANT_LABEL[item.grantType]} ` : ""}
                                        {auditLabel(item.action)}
                                    </p>
                                    {item.targetId && <p className="text-body-sm break-words text-ink-2">대상 {auditPerson(item.targetId, grants)}</p>}
                                </div>
                                <p className="shrink-0 text-body-sm tabular-nums text-ink-2">{formatDateTime(item.createdAt)}</p>
                            </div>
                        )}
                    </PagedList>
                )}
            </RemoteSection>
        </Section>
    )
}
