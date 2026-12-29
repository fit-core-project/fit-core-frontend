"use client"

import { useState } from "react"
import { copyText, formatKstDate, formatKstDateTime } from "@/app/trainer/format"
import type { Capacity, Membership, ParticipationCode } from "@/app/trainer/members/membersApi"
import { approvalBlock, decidedMessage, filterMemberships, STATUS_LABEL, upsertMembership } from "@/app/trainer/members/membersModel"
import { OutcomeNotice, useMembershipAction } from "@/app/trainer/members/useMembershipAction"
import { ConfirmSheet, RefreshButton, ResourceView } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { Button, EmptyState, Section, Surface, Tag } from "@/components/ui"
import type { PersonaSession } from "../_lib/sandboxSession"

type Decision = { kind: "approve" | "reject" | "release"; member: Membership }

const DECISION: Record<Decision["kind"], { title: string; label: string; note: string }> = {
    approve: { title: "이 회원을 승인할까요?", label: "승인", note: "회원과 연결되고 정원에서 한 자리를 써요." },
    reject: { title: "이 신청을 거절할까요?", label: "거절", note: "자리를 쓰지 않아요. 다시 신청하려면 새 참여 코드가 필요해요." },
    release: { title: "이 회원과 연결을 끊을까요?", label: "연결 끊기", note: "바로 끊겨요. 다시 연결하려면 새로 신청하고 승인해야 해요." },
}

const capacityText = ({ maxMembers, activeCount, remaining }: Capacity): string =>
    maxMembers === null ? `정원이 아직 없어 승인할 수 없어요. 활성 회원 ${activeCount}명` : `정원 ${maxMembers}명 · 활성 ${activeCount}명 · 남은 자리 ${remaining}명`

/** A refusal closes the whole persona (sandboxSession.ts), so there is nothing left to do here. */
const closedElsewhere = () => {}

/** `onLinksChanged` runs after an approval or a release, also when its answer was lost. */
export function TrainerSections({ session, onLinksChanged }: { session: PersonaSession; onLinksChanged: () => void }) {
    const members = useAccountResource(session.id, session.listMembers)
    const capacity = useAccountResource(session.id, session.getCapacity)
    const refresh = () => {
        members.reload()
        capacity.reload()
    }
    const action = useMembershipAction<Decision>(refresh, closedElsewhere)
    /** Holds the raw code. Component state only: never storage, URL, toast or log. */
    const [issued, setIssued] = useState<ParticipationCode | null>(null)
    const [copied, setCopied] = useState<boolean | null>(null)
    const copy = DECISION[action.target?.kind ?? "approve"]

    const showCode = (code: ParticipationCode | null) => {
        setIssued(code)
        setCopied(null)
        return null
    }

    const decide = async () => {
        if (!action.target) return
        const { kind, member } = action.target
        const { applicationId, linkId } = member
        if (kind !== "release") {
            await action.run(
                kind,
                () => session.decide(applicationId, kind),
                (updated) => {
                    members.mutate((rows) => upsertMembership(rows, updated))
                    return decidedMessage(updated)
                },
            )
        } else if (linkId !== null) {
            await action.run(
                kind,
                () => session.revokeLink(linkId),
                () => "연결을 끊었어요.",
            )
        }
        if (kind !== "reject") onLinksChanged()
    }

    return (
        <>
            <ConfirmSheet
                open={action.target !== null}
                title={copy.title}
                description={action.target ? `테스트 회원 ${action.target.member.partnerAlias}` : ""}
                confirmLabel={copy.label}
                danger={action.target !== null && action.target.kind !== "approve"}
                busy={action.busy}
                onConfirm={() => void decide()}
                onClose={action.close}
            >
                <p className="text-body-sm text-ink">{copy.note}</p>
            </ConfirmSheet>
            <OutcomeNotice outcome={action.outcome} />

            <Section title="회원 참여 코드">
                <Surface className="flex flex-col gap-3">
                    <p className="text-body-sm text-ink">코드를 복사한 뒤 회원 1이나 회원 2로 바꿔 신청해 보세요. 새로 만들면 앞 코드는 쓸 수 없어요.</p>
                    {issued && (
                        <div role="group" aria-label="새 참여 코드" className="flex flex-col gap-2">
                            <p translate="no" className="rounded-control bg-tint px-4 py-3 font-mono text-title-sm font-bold break-all text-ink select-all">
                                {issued.code}
                            </p>
                            <p className="text-body-sm text-ink-2 tabular-nums">{formatKstDateTime(issued.expiresAt)}까지 쓸 수 있어요. 역할을 바꾸면 다시 볼 수 없어요.</p>
                            <Button block onClick={() => void copyText(issued.code).then(setCopied)}>
                                코드 복사
                            </Button>
                            <p role="status" className="min-h-5 text-body-sm text-ink">
                                {copied === null ? "" : copied ? "복사했어요." : "복사하지 못했어요. 코드를 길게 눌러 직접 복사해 주세요."}
                            </p>
                        </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                        <Button
                            variant="primary"
                            loading={action.busy && !action.target}
                            onClick={() => void action.run("issueCode", session.issueCode, showCode)}
                        >
                            참여 코드 만들기
                        </Button>
                        <Button
                            variant="danger-ghost"
                            disabled={action.busy}
                            onClick={() =>
                                void action.run(
                                    "revokeCode",
                                    session.revokeCode,
                                    () => {
                                        showCode(null)
                                        return "참여 코드를 철회했어요."
                                    },
                                    () => showCode(null),
                                )
                            }
                        >
                            코드 철회
                        </Button>
                    </div>
                </Surface>
            </Section>

            <Section
                title="회원 목록"
                action={<RefreshButton resource={{ loading: members.loading || capacity.loading, reload: refresh }} label="회원 목록과 정원" />}
            >
                <ResourceView resource={capacity} errorTitle="정원을 불러오지 못했어요">
                    {(data) => <p className="text-body-sm text-ink tabular-nums">{capacityText(data)}</p>}
                </ResourceView>
                <ResourceView resource={members} errorTitle="회원 목록을 불러오지 못했어요">
                    {(rows) =>
                        rows.length === 0 ? (
                            <EmptyState title="아직 들어온 신청이 없어요" body="참여 코드를 만들어 테스트 회원으로 신청해 보세요." />
                        ) : (
                            <Surface>
                                <ul className="flex flex-col divide-y divide-hairline">
                                    {filterMemberships(rows, "ALL").map((member) => (
                                        <li key={member.applicationId} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                                            <div className="min-w-0 flex-1 basis-40">
                                                <p className="text-body font-bold break-words text-ink">{member.partnerAlias}</p>
                                                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-body-sm text-ink-2 tabular-nums">
                                                    <Tag>{STATUS_LABEL[member.status]}</Tag>
                                                    {formatKstDate(member.createdAt)} 신청
                                                </p>
                                            </div>
                                            {member.status === "PENDING" && (
                                                <div className="flex gap-2">
                                                    <Button variant="danger-ghost" disabled={action.busy} onClick={() => action.ask({ kind: "reject", member })}>
                                                        거절
                                                    </Button>
                                                    <Button
                                                        variant="primary"
                                                        disabled={action.busy || approvalBlock(capacity.data) !== null}
                                                        onClick={() => action.ask({ kind: "approve", member })}
                                                    >
                                                        승인
                                                    </Button>
                                                </div>
                                            )}
                                            {member.status === "ACTIVE" && (
                                                <Button variant="danger-ghost" disabled={action.busy} onClick={() => action.ask({ kind: "release", member })}>
                                                    연결 끊기
                                                </Button>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            </Surface>
                        )
                    }
                </ResourceView>
            </Section>
        </>
    )
}
