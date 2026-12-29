"use client"

import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { Copy } from "lucide-react"
import { MemberSessions } from "@/app/pt-calendar/PtSessionBridge"
import { Button, EmptyState, Notice, Section, Surface, Tag, TextField, ToggleChip } from "@/components/ui"
import trainerApi from "../api"
import { copyText, formatKstDate, formatKstDateTime } from "../format"
import { ConfirmSheet, RefreshButton, ResourceView } from "../shared"
import { useAccountResource } from "../useAccountResource"
import { MemberWeightLink } from "../weight/WeightEntry"
import membersApi, { type Capacity, type Membership, type ParticipationCode } from "./membersApi"
import { MembershipGuide } from "./MembershipGuide"
import {
    approvalBlock,
    decidedMessage,
    endMembership,
    filterLabel,
    filterMemberships,
    MEMBER_FILTERS,
    type MemberFilter,
    STATUS_LABEL,
    upsertMembership,
} from "./membersModel"
import { OutcomeNotice, useMembershipAction } from "./useMembershipAction"

type DecisionKind = "approve" | "reject" | "release"
type Decision = { kind: DecisionKind; member: Membership }

const DECISION_COPY: Record<DecisionKind, { title: string; confirmLabel: string; notes: string[] }> = {
    approve: {
        title: "이 회원을 승인할까요?",
        confirmLabel: "승인",
        notes: [
            "회원과 연결되고 정원에서 한 자리를 써요.",
            "승인해도 회원의 운동·식단 기록은 볼 수 없어요. 회원이 직접 골라 공유한 기록만 보여요.",
            "루틴은 루틴 초대 코드로 따로 보내요.",
        ],
    },
    reject: {
        title: "이 신청을 거절할까요?",
        confirmLabel: "거절",
        notes: ["자리를 쓰지 않아요.", "회원이 다시 신청하려면 새 참여 코드가 필요해요."],
    },
    release: {
        title: "이 회원과 연결을 끊을까요?",
        confirmLabel: "연결 끊기",
        notes: [
            "바로 끊기고, 공유받던 기록도 더는 볼 수 없어요.",
            "회원이 저장한 루틴은 회원에게 그대로 남아요.",
            "다시 연결하려면 회원이 새로 신청하고 내가 승인해야 해요.",
        ],
    },
}

export function TrainerMembers({ accountId, onForbidden }: { accountId: string; onForbidden: () => void }) {
    const members = useAccountResource(accountId, membersApi.listMembers, onForbidden)
    const capacity = useAccountResource(accountId, membersApi.getCapacity, onForbidden)
    const refresh = () => {
        members.reload()
        capacity.reload()
    }
    const action = useMembershipAction<Decision>(refresh, onForbidden)
    /** Holds the raw code. Component state only: never storage, URL, toast or log. */
    const [issued, setIssued] = useState<ParticipationCode | null>(null)
    const [filter, setFilter] = useState<MemberFilter>("PENDING")
    const [query, setQuery] = useState("")
    const capacityId = useId()
    const codeSection = useRef<HTMLElement>(null)
    const copy = DECISION_COPY[action.target?.kind ?? "approve"]

    const issueCode = () =>
        void action.run(
            "issueCode",
            () => membersApi.issueCode(accountId),
            (created) => {
                setIssued(created)
                return null
            },
        )

    const revokeCode = () =>
        void action.run(
            "revokeCode",
            () => membersApi.revokeCode(accountId),
            () => {
                setIssued(null)
                return "참여 코드를 철회했어요. 이미 들어온 신청은 그대로 남아요."
            },
            () => setIssued(null),
        )

    /** The focused button leaves with the card, so focus moves to the section that stays. */
    const closeCode = () => {
        codeSection.current?.focus()
        setIssued(null)
    }

    const decide = () => {
        if (!action.target) return
        const { kind, member } = action.target
        const { applicationId, linkId } = member
        if (kind !== "release") {
            void action.run(
                kind,
                () => membersApi[kind](accountId, applicationId),
                (updated) => {
                    members.mutate((rows) => upsertMembership(rows, updated))
                    return decidedMessage(updated)
                },
            )
        } else if (linkId !== null) {
            void action.run(
                "release",
                () => trainerApi.revokeLink(accountId, linkId),
                () => {
                    members.mutate((rows) => endMembership(rows, applicationId, "RELEASED"))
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
                description={action.target ? `${action.target.member.partnerAlias} · ${formatKstDateTime(action.target.member.createdAt)} 신청` : ""}
                confirmLabel={copy.confirmLabel}
                danger={action.target !== null && action.target.kind !== "approve"}
                busy={action.busy}
                onConfirm={decide}
                onClose={action.close}
            >
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
                    {copy.notes.map((note) => (
                        <li key={note}>{note}</li>
                    ))}
                </ul>
            </ConfirmSheet>

            <div className="page-stack">
                <OutcomeNotice outcome={action.outcome} />

                <Section
                    title="회원 목록"
                    action={<RefreshButton resource={{ loading: members.loading || capacity.loading, reload: refresh }} label="회원 목록과 정원" />}
                >
                    <div id={capacityId}>
                        <ResourceView resource={capacity} errorTitle="정원을 불러오지 못했어요">
                            {(data) => <CapacitySummary capacity={data} />}
                        </ResourceView>
                    </div>
                    <ResourceView resource={members} errorTitle="회원 목록을 불러오지 못했어요">
                        {(rows) => {
                            const shown = filterMemberships(rows, filter, query)
                            return (
                                <>
                                    <TextField
                                        type="search"
                                        label="회원 닉네임 검색"
                                        value={query}
                                        onChange={(event) => setQuery(event.target.value)}
                                        maxLength={100}
                                        autoComplete="off"
                                        enterKeyHint="search"
                                    />
                                    <div role="group" aria-label="상태로 거르기" className="flex flex-wrap gap-2">
                                        {MEMBER_FILTERS.map((item) => (
                                            <ToggleChip key={item} pressed={item === filter} onClick={() => setFilter(item)}>
                                                {filterLabel(item)} {filterMemberships(rows, item).length}
                                            </ToggleChip>
                                        ))}
                                    </div>
                                    <p role="status" className="text-caption text-ink-2 tabular-nums">
                                        {filterLabel(filter)} {shown.length}건
                                    </p>
                                    {shown.length === 0 ? (
                                        <EmptyState
                                            title={rows.length === 0 ? "아직 들어온 신청이 없어요" : "조건에 맞는 회원이 없어요"}
                                            body={rows.length === 0 ? "참여 코드를 만들어 회원에게 보내 주세요." : "검색어나 상태를 바꿔 보세요."}
                                        />
                                    ) : (
                                        <Surface>
                                            <ul className="flex flex-col divide-y divide-hairline">
                                                {shown.map((member) => (
                                                    <MemberRow
                                                        key={member.applicationId}
                                                        member={member}
                                                        busy={action.busy}
                                                        approvable={approvalBlock(capacity.data) === null}
                                                        capacityId={capacityId}
                                                        onDecide={(kind) => action.ask({ kind, member })}
                                                    >
                                                        <MemberWeightLink
                                                            member={member}
                                                            name={`${member.partnerAlias}, ${formatKstDateTime(member.createdAt)} 신청`}
                                                        />
                                                        <MemberSessions accountId={accountId} member={member} onAccessLost={refresh} />
                                                    </MemberRow>
                                                ))}
                                            </ul>
                                        </Surface>
                                    )}
                                </>
                            )
                        }}
                    </ResourceView>
                </Section>
            </div>

            <div className="page-stack">
                <Section ref={codeSection} tabIndex={-1} className="outline-none" title="회원 참여 코드">
                    {issued ? (
                        <ParticipationCodeCard
                            issued={issued}
                            busy={action.busy && !action.target}
                            onClose={closeCode}
                            onRevoke={revokeCode}
                        />
                    ) : (
                        <Surface className="flex flex-col gap-4">
                            <p className="text-body-sm text-ink">
                                24시간 동안 한 명이 한 번 신청할 수 있는 코드예요. 새로 만들면 앞서 만든 코드는 바로 쓸 수 없으니, 앞 회원이 신청한 뒤에 다음 코드를
                                만들어 주세요.
                            </p>
                            <Button variant="primary" size="lg" block loading={action.busy && !action.target} onClick={issueCode}>
                                참여 코드 만들기
                            </Button>
                            <Button variant="danger-ghost" block disabled={action.busy} onClick={revokeCode}>
                                만들어 둔 코드 철회
                            </Button>
                        </Surface>
                    )}
                </Section>
                <Section title="코드와 공유는 서로 달라요">
                    <Surface>
                        <MembershipGuide viewer="TRAINER" />
                    </Surface>
                </Section>
            </div>
        </div>
    )
}

export function CapacitySummary({ capacity }: { capacity: Capacity }) {
    const block = approvalBlock(capacity)
    if (block === "unset") {
        return (
            <Notice title="정원이 아직 정해지지 않았어요">
                관리자가 정원을 정해야 승인할 수 있어요. 지금 활성 회원은 {capacity.activeCount}명이에요.
            </Notice>
        )
    }
    const figures = [
        ["정원", capacity.maxMembers],
        ["활성 회원", capacity.activeCount],
        ["남은 자리", capacity.remaining],
    ] as const
    return (
        <Surface tone="sunken">
            <dl className="grid grid-cols-3 gap-2 text-center">
                {figures.map(([label, value]) => (
                    <div key={label} className="flex flex-col">
                        <dt className="text-caption text-ink-2">{label}</dt>
                        <dd className="text-title-sm font-bold text-ink tabular-nums">{value}명</dd>
                    </div>
                ))}
            </dl>
            {block === "full" && (
                <p className="mt-3 text-body-sm text-ink">남은 자리가 없어 승인할 수 없어요. 연결을 끊거나 관리자가 정원을 늘리면 승인할 수 있어요.</p>
            )}
        </Surface>
    )
}

export function MemberRow({
    member,
    busy,
    approvable,
    capacityId,
    onDecide,
    children,
}: {
    member: Membership
    busy: boolean
    approvable: boolean
    capacityId: string
    onDecide: (kind: DecisionKind) => void
    children?: ReactNode
}) {
    const { status, partnerAlias, createdAt } = member
    /** Nicknames repeat, so the time tells two rows apart for a screen reader. */
    const name = `${partnerAlias}, ${formatKstDateTime(createdAt)} 신청`
    return (
        <li className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-40">
                <p className="text-body font-bold break-words text-ink">{partnerAlias}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-body-sm text-ink-2 tabular-nums">
                    <Tag>{STATUS_LABEL[status]}</Tag>
                    <span>{formatKstDate(createdAt)} 신청</span>
                </p>
            </div>
            {status === "PENDING" && (
                <div className="flex gap-2">
                    <Button variant="danger-ghost" disabled={busy} onClick={() => onDecide("reject")} aria-label={`${name}, 거절`}>
                        거절
                    </Button>
                    <Button
                        variant="primary"
                        disabled={busy || !approvable}
                        onClick={() => onDecide("approve")}
                        aria-label={`${name}, 승인`}
                        aria-describedby={approvable ? undefined : capacityId}
                    >
                        승인
                    </Button>
                </div>
            )}
            {status === "ACTIVE" && (
                <Button variant="danger-ghost" disabled={busy} onClick={() => onDecide("release")} aria-label={`${name}, 연결 끊기`}>
                    연결 끊기
                </Button>
            )}
            {children}
        </li>
    )
}

/** The code is shown here once. There is no way to ask the server for it again. */
export function ParticipationCodeCard({
    issued,
    busy,
    onClose,
    onRevoke,
}: {
    issued: ParticipationCode
    busy: boolean
    onClose: () => void
    onRevoke: () => void
}) {
    const ref = useRef<HTMLDivElement>(null)
    const [copied, setCopied] = useState<boolean | null>(null)

    useEffect(() => {
        ref.current?.focus()
    }, [])

    return (
        <div ref={ref} tabIndex={-1} role="group" aria-label="새 참여 코드" className="flex flex-col gap-3 rounded-panel border border-brand bg-tint p-4 sm:p-5">
            <p className="text-body-sm text-ink">지금만 볼 수 있어요. 닫거나 이 화면을 벗어나면 다시 볼 수 없으니 먼저 복사해 주세요.</p>
            <p translate="no" className="rounded-control bg-ground px-4 py-3 font-mono text-title-sm font-bold break-all text-ink select-all">
                {issued.code}
            </p>
            <p className="text-body-sm text-ink-2 tabular-nums">
                {formatKstDateTime(issued.expiresAt)}까지 한 명이 한 번 신청할 수 있어요. 신청이 들어와도 승인하기 전에는 연결되지 않아요.
            </p>
            <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" size="lg" disabled={busy} onClick={onClose}>
                    코드 닫기
                </Button>
                <Button
                    variant="primary"
                    size="lg"
                    icon={<Copy className="size-4" aria-hidden />}
                    onClick={() => void copyText(issued.code).then(setCopied)}
                >
                    코드 복사
                </Button>
            </div>
            <Button variant="danger-ghost" block loading={busy} onClick={onRevoke}>
                이 코드 철회
            </Button>
            <p role="status" className="min-h-5 text-body-sm font-medium text-ink">
                {copied === null ? "" : copied ? "복사했어요. 신청할 회원에게만 전달해 주세요." : "복사하지 못했어요. 코드를 길게 눌러 직접 복사해 주세요."}
            </p>
        </div>
    )
}
