"use client"

import { useState, type FormEvent } from "react"
import { Button, EmptyState, Section, Surface, Tag, TextField } from "@/components/ui"
import trainerApi from "../api"
import { formatKstDate, formatKstDateTime, INVITE_CODE_MAX_LENGTH, normalizeInviteCode } from "../format"
import { ConfirmSheet, RefreshButton, ResourceView } from "../shared"
import { useAccountResource } from "../useAccountResource"
import { LeaveFacts } from "./LeaveFacts"
import { MemberRelationships } from "./MemberRelationships"
import membersApi, { type Membership, type MembershipStatus } from "./membersApi"
import { ManualRecordNotice, MembershipGuide } from "./MembershipGuide"
import { appliedMessage, endMembership, filterMemberships, STATUS_LABEL, upsertMembership } from "./membersModel"
import relationshipsApi from "./relationshipsApi"
import { OutcomeNotice, useMembershipAction } from "./useMembershipAction"

const STATUS_NOTE: Record<MembershipStatus, string> = {
    PENDING: "트레이너가 승인하기 전에는 연결되지 않아요.",
    ACTIVE: "이 트레이너가 보낸 루틴 초대 코드를 쓸 수 있어요. 승인만으로 기록이 공유되지는 않아요. 공유는 내가 따로 골라요.",
    PAUSED: "지금은 쉬는 중이라 공유, 코칭, PT를 쓸 수 없어요. 위의 내 트레이너에서 다시 활성으로 바꿀 수 있어요.",
    REJECTED: "다시 신청하려면 새 참여 코드가 필요해요.",
    CANCELED: "다시 신청하려면 새 참여 코드가 필요해요.",
    RELEASED: "다시 연결하려면 새 참여 코드로 신청하고 승인받아야 해요.",
}

type Leaving = { kind: "cancel" | "release"; application: Membership }

const LEAVE_COPY = {
    cancel: {
        title: "신청을 취소할까요?",
        note: "트레이너가 이 신청을 승인할 수 없게 돼요. 다시 신청하려면 새 참여 코드가 필요해요.",
        confirmLabel: "신청 취소",
    },
    release: {
        title: "트레이너와 연결을 끊을까요?",
        note: "연결이 바로 끊기고, 공유하던 기록도 더는 보이지 않아요. 이미 저장한 루틴과 내 기록은 그대로 남아요.",
        confirmLabel: "연결 끊기",
    },
} as const

export function MemberApplications({ accountId, onForbidden }: { accountId: string; onForbidden: () => void }) {
    const applications = useAccountResource(accountId, membersApi.listApplications, onForbidden)
    /** The open connections. Without them, as on an older server, the history below still ends a connection. */
    const relationships = useAccountResource(accountId, relationshipsApi.list)
    const refresh = () => {
        applications.reload()
        relationships.reload()
    }
    const action = useMembershipAction<Leaving>(refresh, onForbidden)
    /** The participation code. Component state only: never storage, URL, toast or log. */
    const [input, setInput] = useState("")
    const code = normalizeInviteCode(input)
    const copy = LEAVE_COPY[action.target?.kind ?? "cancel"]

    const apply = (event: FormEvent) => {
        event.preventDefault()
        if (!code) return
        void action.run(
            "apply",
            () => membersApi.apply(accountId, code),
            (created) => {
                setInput("")
                applications.mutate((rows) => upsertMembership(rows, created))
                return appliedMessage(created)
            },
        )
    }

    const leave = () => {
        if (!action.target) return
        const { kind, application } = action.target
        const { applicationId, linkId } = application
        if (kind === "cancel") {
            void action.run(
                "cancel",
                () => membersApi.cancelApplication(accountId, applicationId),
                () => {
                    applications.mutate((rows) => endMembership(rows, applicationId, "CANCELED"))
                    return "신청을 취소했어요."
                },
            )
        } else if (linkId !== null) {
            void action.run(
                "release",
                () => trainerApi.revokeLink(accountId, linkId),
                () => {
                    applications.mutate((rows) => endMembership(rows, applicationId, "RELEASED"))
                    return "연결을 끊었어요."
                },
            )
        }
    }

    return (
        <div className="page-grid">
            <ConfirmSheet
                open={action.target !== null}
                title={copy.title}
                description={action.target ? `${action.target.application.partnerAlias} 트레이너` : ""}
                confirmLabel={copy.confirmLabel}
                danger
                busy={action.busy}
                onConfirm={leave}
                onClose={action.close}
            >
                {action.target?.kind === "release" && action.target.application.linkId !== null && (
                    <LeaveFacts accountId={accountId} linkId={action.target.application.linkId} viewer="MEMBER" />
                )}
                <p className="text-body-sm text-ink">{copy.note}</p>
            </ConfirmSheet>

            <div className="page-stack">
                <OutcomeNotice outcome={action.outcome} />
                <MemberRelationships accountId={accountId} resource={relationships} onChanged={refresh} onForbidden={onForbidden} />

                <Section title="트레이너에게 회원 신청">
                    <Surface>
                        <form className="flex flex-col gap-4" onSubmit={apply}>
                            <TextField
                                label="참여 코드"
                                hint="트레이너에게 받은 참여 코드를 넣으세요. 루틴 초대 코드는 여기에 쓸 수 없어요."
                                value={input}
                                onChange={(event) => setInput(event.target.value)}
                                maxLength={INVITE_CODE_MAX_LENGTH}
                                readOnly={action.busy}
                                autoComplete="off"
                                autoCapitalize="none"
                                autoCorrect="off"
                                spellCheck={false}
                                enterKeyHint="send"
                            />
                            <p className="text-body-sm text-ink">
                                신청하면 트레이너에게 내 공개 닉네임과 신청 시각이 보여요. 운동·식단 기록은 공유되지 않아요.
                            </p>
                            <Button type="submit" variant="primary" size="lg" block loading={action.busy && !action.target} disabled={!code}>
                                회원 신청하기
                            </Button>
                        </form>
                    </Surface>
                </Section>

                <Section title="신청 내역" action={<RefreshButton resource={applications} label="신청 내역" />}>
                    <ResourceView resource={applications} errorTitle="신청 내역을 불러오지 못했어요">
                        {(rows) =>
                            rows.length === 0 ? (
                                <EmptyState title="신청한 트레이너가 없어요" body="트레이너에게 참여 코드를 받아 신청해 보세요." />
                            ) : (
                                <Surface>
                                    <ul className="flex flex-col divide-y divide-hairline">
                                        {filterMemberships(rows, "ALL").map((application) => (
                                            <ApplicationRow
                                                key={application.applicationId}
                                                application={application}
                                                busy={action.busy}
                                                managed={relationships.data !== null}
                                                onLeave={(kind) => action.ask({ kind, application })}
                                            />
                                        ))}
                                    </ul>
                                </Surface>
                            )
                        }
                    </ResourceView>
                </Section>
            </div>

            <div className="page-stack">
                <ManualRecordNotice />
                <Section title="코드와 공유는 서로 달라요">
                    <Surface>
                        <MembershipGuide viewer="MEMBER" />
                    </Surface>
                </Section>
            </div>
        </div>
    )
}

export function ApplicationRow({
    application,
    busy,
    managed = false,
    onLeave,
}: {
    application: Membership
    busy: boolean
    /** 내 트레이너 above already ends the connection. One button for it is enough. */
    managed?: boolean
    onLeave: (kind: Leaving["kind"]) => void
}) {
    const { status, partnerAlias, createdAt } = application
    const kind = status === "PENDING" ? "cancel" : status === "ACTIVE" && !managed ? "release" : null
    return (
        <li className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-48">
                <p className="text-body font-bold break-words text-ink">{partnerAlias}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-body-sm text-ink-2 tabular-nums">
                    <Tag>{STATUS_LABEL[status]}</Tag>
                    <span>{formatKstDate(createdAt)} 신청</span>
                </p>
                <p className="mt-1 text-body-sm text-ink-2">{STATUS_NOTE[status]}</p>
            </div>
            {kind && (
                <Button
                    variant="danger-ghost"
                    disabled={busy}
                    onClick={() => onLeave(kind)}
                    aria-label={`${partnerAlias}, ${formatKstDateTime(createdAt)} 신청, ${LEAVE_COPY[kind].confirmLabel}`}
                >
                    {LEAVE_COPY[kind].confirmLabel}
                </Button>
            )}
        </li>
    )
}
