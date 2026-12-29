"use client"

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { Copy } from "lucide-react"
import { MemberSessions } from "@/app/pt-calendar/PtSessionBridge"
import { isPtCalendarEnabled } from "@/app/pt-calendar/flag"
import { Button, ButtonLink, EmptyState, Notice, Section, Skeleton, Surface, Tag, ToggleChip } from "@/components/ui"
import trainerApi from "../api"
import { MemberNotes } from "../desk/MemberNotes"
import { copyText, formatKstDate, formatKstDateTime } from "../format"
import { ApplicationQr } from "../invitations/ApplicationQr"
import { InvitationIssuer } from "../invitations/InvitationIssuer"
import { canInvite } from "../invitations/invitationsApi"
import { ConfirmSheet, RefreshButton, ResourceView } from "../shared"
import { useAccountResource } from "../useAccountResource"
import { MemberWeightLink } from "../weight/WeightEntry"
import type { CareMember } from "./careApi"
import { LeaveFacts } from "./LeaveFacts"
import membersApi, { type Capacity, type Membership, type ParticipationCode } from "./membersApi"
import { MembershipGuide } from "./MembershipGuide"
import {
    approvalBlock,
    decidedMessage,
    endMembership,
    filterLabel,
    filterMemberships,
    firstFilter,
    MEMBER_FILTERS,
    type MemberFilter,
    STATUS_LABEL,
    upsertMembership,
} from "./membersModel"
import { PausedMembers } from "./PausedMembers"
import relationshipsApi, { type Relationship } from "./relationshipsApi"
import { byPriority, CARE_FILTER_LABEL, CARE_FILTERS, matchesCare } from "./rosterModel"
import { CareNotice, CareRow, CareTiles, RosterList, RosterSearch } from "./RosterParts"
import { useRosterView } from "./rosterMemory"
import settlementApi from "./settlementApi"
import { StoppedLessons } from "./StoppedLessons"
import { type CareResource, useCareRoster } from "./useCareRoster"
import { OutcomeNotice, useMembershipAction } from "./useMembershipAction"

type DecisionKind = "approve" | "reject" | "release" | "pause"
/** `paused`: a link the member list no longer names, so it is ended through the relationship list. */
type Decision = { kind: DecisionKind; member: Membership } | { kind: "release"; paused: Relationship }

/** Where 회원 초대 starts. On a phone it is below the whole member list. */
const INVITE_ID = "invite-members"

const DECISION_COPY: Record<DecisionKind, { title: string; confirmLabel: string; notes: string[] }> = {
    approve: {
        title: "이 회원을 승인할까요?",
        confirmLabel: "승인",
        notes: [
            "회원과 연결되고 정원에서 한 자리를 써요.",
            "승인해도 회원의 운동·식단 기록은 볼 수 없어요. 회원이 직접 골라 공유한 기록만 보여요.",
            "루틴은 따로 보내고, 회원이 확인한 뒤 저장해요.",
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
            "바로 끊기고, 공유받던 기록과 내 메모도 더는 볼 수 없어요.",
            "앞으로 잡힌 PT는 진행할 수 없어요. 남은 횟수는 새 연결이나 다른 트레이너에게 넘어가지 않아요.",
            "회원이 저장한 루틴은 회원에게 그대로 남아요.",
            "다시 연결하려면 새로 초대하거나 신청을 승인해야 해요.",
        ],
    },
    pause: {
        title: "이 회원을 비활성으로 바꿀까요?",
        confirmLabel: "비활성으로 바꾸기",
        notes: [
            "바로 정원에서 빠지고 한 자리가 비어요.",
            "공유 기록, 코칭, PT가 닫혀요. 앞으로 잡힌 수업은 회원에게 먼저 알려 주세요.",
            "공유 동의와 공유한 기록, 거기 단 댓글은 지워져요. PT 횟수와 보낸 루틴은 남아요.",
            "다시 활성으로 바꾸는 건 회원만 할 수 있고, 그때 남은 자리가 있어야 해요.",
        ],
    },
}

export function TrainerMembers({ accountId, onForbidden }: { accountId: string; onForbidden: () => void }) {
    const members = useAccountResource(accountId, membersApi.listMembers, onForbidden)
    const capacity = useAccountResource(accountId, membersApi.getCapacity, onForbidden)
    /** What each member shares now. The list and everything done to a link work without it. */
    const care = useCareRoster(accountId, onForbidden)
    /** Who may be paused, and the links of the paused ones. A server without it has no pausing, and all else still works. */
    const relationships = useAccountResource(accountId, relationshipsApi.list)
    /** Lessons before a pause or an end that still have no result. Also its own answer, for the same reason. */
    const settlements = useAccountResource(accountId, settlementApi.listOpen)
    const names = useMemo(() => new Map(members.data?.map(({ applicationId, partnerAlias }) => [applicationId, partnerAlias])), [members.data])
    const refresh = () => {
        settlements.reload()
        relationships.reload()
        members.reload()
        capacity.reload()
        care.reload()
    }
    const action = useMembershipAction<Decision>(refresh, onForbidden)
    /** Holds the raw code. Component state only: never storage, URL, toast or log. */
    const [issued, setIssued] = useState<ParticipationCode | null>(null)
    const { view, change, onOpen } = useRosterView("members", members.data !== null && !care.waiting)
    /** Decided by the first answer and then left alone: approving somebody must not change the list under the trainer. */
    const [first, setFirst] = useState<MemberFilter | null>(null)
    if (first === null && members.data) setFirst(firstFilter(members.data))
    const filter = view.status ?? first ?? "ACTIVE"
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

    const pausable = new Set(relationships.data?.relationships.filter(({ actions }) => actions.includes("PAUSE")).map(({ linkId }) => linkId))
    const target =
        action.target === null
            ? ""
            : "paused" in action.target
              ? `${action.target.paused.partnerAlias} · ${formatKstDate(action.target.paused.startedAt)} 연결`
              : `${action.target.member.partnerAlias} · ${formatKstDateTime(action.target.member.createdAt)} 신청`

    const decide = () => {
        if (!action.target) return
        if ("paused" in action.target) {
            const { linkId } = action.target.paused
            void action.run(
                "release",
                () => relationshipsApi.end(accountId, linkId),
                () => "연결을 끊었어요.",
            )
            return
        }
        const { kind, member } = action.target
        const { applicationId, linkId } = member
        if (kind === "pause") {
            if (linkId === null) return
            void action.run(
                "pause",
                () => relationshipsApi.pause(accountId, linkId),
                () => {
                    members.mutate((rows) => endMembership(rows, applicationId, "PAUSED"))
                    return "비활성으로 바꿨어요. 정원에서 한 자리가 비었어요."
                },
            )
        } else if (kind !== "release") {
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
                description={target}
                confirmLabel={copy.confirmLabel}
                danger={action.target !== null && action.target.kind !== "approve"}
                busy={action.busy}
                onConfirm={decide}
                onClose={action.close}
            >
                {action.target && "member" in action.target && action.target.member.linkId !== null && (
                    <LeaveFacts accountId={accountId} linkId={action.target.member.linkId} viewer="TRAINER" />
                )}
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
                    {copy.notes.map((note) => (
                        <li key={note}>{note}</li>
                    ))}
                </ul>
            </ConfirmSheet>

            <div className="page-stack">
                <OutcomeNotice outcome={action.outcome} />
                {/* Side by side from 56rem on, so only a narrow screen needs the way down. */}
                <ButtonLink href={`#${INVITE_ID}`} variant="primary" className="self-start min-[56rem]:hidden">
                    회원 초대하기
                </ButtonLink>

                <Section
                    title="회원 목록"
                    action={
                        <RefreshButton
                            resource={{ loading: members.loading || capacity.loading || care.loading, reload: refresh }}
                            label="회원 목록과 정원"
                        />
                    }
                >
                    <ResourceView resource={members} errorTitle="회원 목록을 불러오지 못했어요">
                        {(rows) => (
                            <div className="flex flex-col gap-3">
                                <div role="group" aria-label="상태로 거르기" className="flex flex-wrap gap-2">
                                    {statusFilters(rows, filter).map((item) => (
                                        <ToggleChip key={item} pressed={item === filter} onClick={() => change({ status: item })}>
                                            {filterLabel(item)} {filterMemberships(rows, item).length}
                                        </ToggleChip>
                                    ))}
                                </div>
                                <PendingNotice rows={rows} filter={filter} onShow={() => change({ status: "PENDING" })} />
                                <CareNotice care={care} />
                                {relationships.error && relationships.error !== "notFound" && (
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <p className="text-body-sm text-ink-2">비활성으로 바꿀 수 있는지 확인하지 못했어요.</p>
                                        <Button variant="ghost" loading={relationships.loading} onClick={relationships.reload}>
                                            비활성 다시 확인
                                        </Button>
                                    </div>
                                )}
                                {filter === "PAUSED" && relationships.data ? (
                                    <PausedMembers
                                        relationships={relationships.data.relationships}
                                        query={view.query}
                                        onQuery={(query) => change({ query })}
                                        busy={action.busy}
                                        onEnd={(paused) => action.ask({ kind: "release", paused })}
                                    />
                                ) : (
                                    <MemberList
                                        rows={rows}
                                        care={care}
                                        filter={filter}
                                        block={approvalBlock(capacity.data)}
                                        view={view}
                                        change={change}
                                        onOpen={onOpen}
                                        row={(member) => {
                                            const name = `${member.partnerAlias}, ${formatKstDateTime(member.createdAt)} 신청`
                                            return {
                                                busy: action.busy,
                                                approvable: approvalBlock(capacity.data) === null,
                                                pausable: member.linkId !== null && pausable.has(member.linkId),
                                                capacityId,
                                                onDecide: (kind) => action.ask({ kind, member }),
                                                children: (
                                                    <>
                                                        <MemberWeightLink member={member} name={name} />
                                                        <MemberSessions accountId={accountId} member={member} onAccessLost={refresh} />
                                                        {member.linkId !== null && <MemberNotes accountId={accountId} linkId={member.linkId} name={name} />}
                                                    </>
                                                ),
                                            }
                                        }}
                                    />
                                )}
                            </div>
                        )}
                    </ResourceView>
                </Section>
                <StoppedLessons accountId={accountId} settlements={settlements} names={names} />
            </div>

            <div className="page-stack">
                <Section title="정원">
                    <div id={capacityId}>
                        <ResourceView resource={capacity} errorTitle="정원을 불러오지 못했어요">
                            {(data) => <CapacitySummary capacity={data} paused={filterMemberships(members.data ?? [], "PAUSED").length} />}
                        </ResourceView>
                    </div>
                </Section>
                <Section id={INVITE_ID} className="scroll-mt-5" title="회원 초대">
                    <InvitationIssuer accountId={accountId} kind="MEMBER" remaining={capacity.data?.maxMembers == null ? null : capacity.data.remaining} />
                </Section>
                {canInvite() && (
                    <Section title="회원 신청 QR">
                        <ApplicationQr accountId={accountId} />
                    </Section>
                )}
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
                            <Button variant="secondary" size="lg" block loading={action.busy && !action.target} onClick={issueCode}>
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

/** Pausing is rare, so its place appears with the first paused member. */
const statusFilters = (rows: readonly Membership[], current: MemberFilter): MemberFilter[] =>
    MEMBER_FILTERS.filter((item) => item !== "PAUSED" || item === current || filterMemberships(rows, item).length > 0)

/** Applications wait behind the active members, so they are announced there. */
function PendingNotice({ rows, filter, onShow }: { rows: readonly Membership[]; filter: MemberFilter; onShow: () => void }) {
    const pending = filterMemberships(rows, "PENDING").length
    if (pending === 0 || filter !== "ACTIVE") return null
    return (
        <div role="status" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-control bg-tint py-2 pr-2 pl-4">
            <p className="text-body-sm font-bold text-ink tabular-nums">승인을 기다리는 신청이 {pending}건 있어요</p>
            <Button variant="ghost" onClick={onShow}>
                신청 보기
            </Button>
        </div>
    )
}

type RowProps = Omit<Parameters<typeof MemberRow>[0], "member" | "care" | "today" | "repeated" | "onOpen">

function MemberList({
    rows,
    care,
    filter,
    block,
    view,
    change,
    onOpen,
    row,
}: Pick<ReturnType<typeof useRosterView>, "view" | "change" | "onOpen"> & {
    rows: readonly Membership[]
    care: CareResource
    filter: MemberFilter
    block: ReturnType<typeof approvalBlock>
    row: (member: Membership) => RowProps
}) {
    const byLink = useMemo(() => new Map(care.data?.members.map((member) => [member.linkId, member])), [care.data])
    const careOf = ({ linkId }: Membership) => (linkId === null ? undefined : byLink.get(linkId))
    const active = filter === "ACTIVE"
    const filters = CARE_FILTERS.filter((item) => item !== "TODAY" || isPtCalendarEnabled())
    /** Without the figures nobody would match, and the members are still there. */
    const careFilter = active && care.data && filters.includes(view.care) ? view.care : "ALL"

    const named = filterMemberships(rows, filter, view.query)
    const shown = named.filter((member) => matchesCare(careOf(member), careFilter))
    if (active) {
        shown.sort((a, b) => {
            const [left, right] = [careOf(a), careOf(b)]
            return left && right ? byPriority(left, right) : Number(!left) - Number(!right)
        })
    }
    const names = rows.filter(({ status }) => status === "ACTIVE").map(({ partnerAlias }) => partnerAlias)
    const connected = filterMemberships(rows, "ACTIVE")

    return (
        <>
            {active && connected.length > 0 && !care.error && (
                <CareTiles
                    counts={filters.map((item) => {
                        if (item === "ALL") return [item, connected.length] as const
                        return [item, care.data ? connected.filter((member) => matchesCare(careOf(member), item)).length : null] as const
                    })}
                    selected={careFilter}
                    onSelect={(next) => change({ care: next })}
                />
            )}
            <RosterSearch value={view.query} onChange={(query) => change({ query })} />
            <p role="status" className="text-caption text-ink-2 tabular-nums">
                {active ? `${CARE_FILTER_LABEL[careFilter]} ${shown.length}명` : `${filterLabel(filter)} ${shown.length}건`}
                {active && care.data && shown.length > 1 && " · 확인할 점이 있는 회원부터 보여요"}
            </p>
            {block && shown.some(({ status }) => status === "PENDING") && (
                <Notice>{block === "full" ? "남은 자리가 없어 지금은 승인할 수 없어요." : "정원이 아직 정해지지 않아 지금은 승인할 수 없어요."}</Notice>
            )}
            {active && care.waiting ? (
                // The order depends on the figures. Rows that jump under a finger are worse than a short wait. Later on the
                // rows stay whatever happens, because an open PT panel may hold a write that was not answered yet.
                <Skeleton className="h-40 w-full" />
            ) : shown.length === 0 ? (
                <NobodyShown rows={rows} filter={filter} narrowed={view.query.trim() !== "" || careFilter !== "ALL"} onReset={() => change({ query: "", care: "ALL" })} />
            ) : (
                <RosterList aria-label={`${filterLabel(filter)} 목록`}>
                    {shown.map((member) => (
                        <MemberRow
                            key={member.applicationId}
                            {...row(member)}
                            member={member}
                            care={careOf(member)}
                            today={care.data?.today}
                            repeated={names.filter((name) => name === member.partnerAlias).length > 1}
                            onOpen={onOpen}
                        />
                    ))}
                </RosterList>
            )}
        </>
    )
}

function NobodyShown({ rows, filter, narrowed, onReset }: { rows: readonly Membership[]; filter: MemberFilter; narrowed: boolean; onReset: () => void }) {
    if (rows.length === 0) return <EmptyState title="아직 들어온 신청이 없어요" body="초대 링크를 만들어 회원에게 보내 주세요." />
    if (narrowed) {
        return (
            <EmptyState
                title="조건에 맞는 회원이 없어요"
                body="검색어나 상태를 바꿔 보세요."
                action={
                    <Button variant="secondary" onClick={onReset}>
                        검색과 조건 지우기
                    </Button>
                }
            />
        )
    }
    if (filter === "ACTIVE") return <EmptyState title="연결된 회원이 없어요" body="회원이 초대 링크로 들어오거나 내가 신청을 승인하면 여기에 보여요." />
    return <EmptyState title={filter === "PENDING" ? "승인을 기다리는 신청이 없어요" : "해당하는 신청이 없어요"} />
}

/** `paused` members are not part of the active ones. */
export function CapacitySummary({ capacity, paused = 0 }: { capacity: Capacity; paused?: number }) {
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
                <p className="mt-3 text-body-sm text-ink">
                    남은 자리가 없어 승인할 수 없어요. 쉬는 회원을 비활성으로 바꾸거나 연결을 끊으면 자리가 생겨요. 정원은 관리자가 늘릴 수 있어요.
                </p>
            )}
            {paused > 0 && <p className="mt-3 text-body-sm text-ink-2 tabular-nums">비활성 회원 {paused}명은 정원에 들지 않아요.</p>}
        </Surface>
    )
}

/** An active member opens their records and keeps everything else under 더보기. An application shows its decision. */
export function MemberRow({
    member,
    care,
    today,
    repeated = false,
    busy,
    approvable,
    pausable = false,
    capacityId,
    onDecide,
    onOpen = () => {},
    children,
}: {
    member: Membership
    care?: CareMember
    today?: string
    /** Another active member has the same nickname. */
    repeated?: boolean
    busy: boolean
    approvable: boolean
    /** The server offers pausing for this link now. */
    pausable?: boolean
    capacityId: string
    onDecide: (kind: DecisionKind) => void
    onOpen?: (id: string) => void
    children?: ReactNode
}) {
    const { status, partnerAlias, linkId, createdAt } = member
    /** Nicknames repeat, so the time tells two rows apart for a screen reader. */
    const name = `${partnerAlias}, ${formatKstDateTime(createdAt)} 신청`
    const applied = <span className="text-body-sm text-ink-2 tabular-nums">{formatKstDate(createdAt)} 신청</span>

    if (status === "ACTIVE" && linkId !== null) {
        return (
            <CareRow
                linkId={linkId}
                name={partnerAlias}
                label={name}
                note={repeated && applied}
                care={care}
                today={today}
                onOpen={onOpen}
                manage={
                    <>
                        <p className="basis-full px-1">{applied}</p>
                        {children}
                        {pausable && (
                            <Button variant="ghost" disabled={busy} onClick={() => onDecide("pause")} aria-label={`${name}, 비활성으로 바꾸기`}>
                                비활성으로 바꾸기
                            </Button>
                        )}
                        <Button variant="danger-ghost" disabled={busy} onClick={() => onDecide("release")} aria-label={`${name}, 연결 끊기`}>
                            연결 끊기
                        </Button>
                    </>
                }
            />
        )
    }
    return (
        <li className="flex flex-wrap items-center gap-3 py-3.5">
            <div className="min-w-0 flex-1 basis-40">
                <p className="text-body font-bold break-words text-ink">{partnerAlias}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    <Tag>{STATUS_LABEL[status]}</Tag>
                    {applied}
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
