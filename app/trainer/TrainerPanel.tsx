"use client"

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Copy } from "lucide-react"
import type { RoutineFinalResponse } from "@/types/routine"
import { getRoutineProgramDisplay } from "@/utils/routineProgramCreation"
import { Button, ButtonLink, cx, EmptyState, Notice, Section, Surface, Tag } from "@/components/ui"
import trainerApi from "./api"
import { type CreatedInvite, type InviteStatus, type InviteSummary, isShareable, toPreviewBlocks } from "./contract"
import { SendRoutine } from "./desk/SendRoutine"
import { classifyTrainerError, trainerErrorMessage } from "./errors"
import { copyText, formatKstDateTime } from "./format"
import { MembershipEntry } from "./members/MembershipGuide"
import { SEND_ROUTINE_ID } from "./roleLinks"
import { TrainerCare } from "./TrainerCare"
import { ConfirmSheet, RefreshButton, ResourceView, RoutinePreviewList, useRevocation } from "./shared"
import { useAccountResource } from "./useAccountResource"
import { WeightEntry } from "./weight/WeightEntry"

const INVITE_STATUS_LABEL: Record<InviteStatus, string> = {
    ACTIVE: "사용 전",
    USED: "사용됨",
    EXPIRED: "만료됨",
    REVOKED: "취소됨",
}

/** Joins pages. A routine saved between two page loads shifts the pages, so any row can come twice. */
export function mergeRoutines(current: readonly RoutineFinalResponse[], next: readonly RoutineFinalResponse[]): RoutineFinalResponse[] {
    const byId = new Map<string, RoutineFinalResponse>()
    for (const routine of [...current, ...next]) {
        if (!byId.has(routine.routineFinalId)) byId.set(routine.routineFinalId, routine)
    }
    return [...byId.values()]
}

/** The code on screen, unless the list says it no longer works. */
export function usableInvite(issued: CreatedInvite | null, invites: readonly InviteSummary[] | null): CreatedInvite | null {
    if (!issued) return null
    const row = invites?.find((invite) => invite.inviteId === issued.inviteId)
    return row && row.status !== "ACTIVE" ? null : issued
}

/** The member was faster: the invite the trainer just cancelled had already been used. */
export function wasUsedBeforeCancel(cancelledId: string | null, invites: readonly InviteSummary[] | null): boolean {
    return invites?.some((invite) => invite.inviteId === cancelledId && invite.status === "USED") ?? false
}

/** Members first, because that is what a trainer opens this screen for every day. Sending a routine comes after. */
export function TrainerPanel(props: { accountId: string; onForbidden: () => void }) {
    return (
        <div className="page-stack">
            <TrainerCare {...props} />
            <RoutineInvites {...props} />
        </div>
    )
}

function RoutineInvites({ accountId, onForbidden }: { accountId: string; onForbidden: () => void }) {
    const firstPage = useAccountResource(accountId, trainerApi.listOwnRoutines, onForbidden)
    const invites = useAccountResource(accountId, trainerApi.listInvites, onForbidden)

    const [extra, setExtra] = useState<{ routines: RoutineFinalResponse[]; page: number; last: boolean } | null>(null)
    const [loadingMore, setLoadingMore] = useState(false)
    const [moreError, setMoreError] = useState<string | null>(null)
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [creating, setCreating] = useState(false)
    const [createError, setCreateError] = useState<string | null>(null)
    /** Holds the raw code. Component state only: never storage, URL, toast or log. */
    const [issued, setIssued] = useState<CreatedInvite | null>(null)
    const [cancelledId, setCancelledId] = useState<string | null>(null)

    const routines = useMemo(() => mergeRoutines(firstPage.data?.content ?? [], extra?.routines ?? []), [firstPage.data, extra])
    const hasMore = extra ? !extra.last : firstPage.data !== null && !firstPage.data.last
    const shownInvite = usableInvite(issued, invites.data)

    const reloadRoutines = () => {
        setExtra(null)
        setMoreError(null)
        firstPage.reload()
    }

    const loadMore = async () => {
        if (loadingMore) return
        const page = (extra?.page ?? 0) + 1
        setLoadingMore(true)
        setMoreError(null)
        try {
            const next = await trainerApi.listOwnRoutines(accountId, page)
            setExtra((prev) => ({ routines: [...(prev?.routines ?? []), ...(next.content ?? [])], page, last: next.last }))
        } catch (cause) {
            const kind = classifyTrainerError(cause)
            if (kind === "forbidden") onForbidden()
            else setMoreError(trainerErrorMessage("load", kind))
        } finally {
            setLoadingMore(false)
        }
    }

    const createInvite = async (routine: RoutineFinalResponse) => {
        if (creating || shownInvite) return
        setCreating(true)
        setCreateError(null)
        try {
            setIssued(await trainerApi.createInvite(accountId, routine.routineFinalId))
        } catch (cause) {
            const kind = classifyTrainerError(cause)
            if (kind === "forbidden") {
                onForbidden()
                return
            }
            setCreateError(trainerErrorMessage("createInvite", kind))
        } finally {
            setCreating(false)
        }
        // Also after a failure: the invite may exist although its answer was lost.
        invites.reload()
    }

    const revocation = useRevocation<InviteSummary>(
        (invite) => trainerApi.revokeInvite(accountId, invite.inviteId),
        (invite, outcome) => {
            setIssued((current) => (current?.inviteId === invite.inviteId ? null : current))
            if (outcome === "revoked") {
                invites.mutate((rows) => rows.map((row) => (row.inviteId === invite.inviteId ? { ...row, status: "REVOKED" } : row)))
            }
            setCancelledId(invite.inviteId)
            invites.reload()
        },
        onForbidden,
    )

    const routineTitle = (routineFinalId: string) => {
        const routine = routines.find((item) => item.routineFinalId === routineFinalId)
        return routine ? getRoutineProgramDisplay(routine).title : "저장한 루틴"
    }
    /** Two codes for the same routine differ only in when they expire. */
    const inviteName = (invite: InviteSummary) => `${routineTitle(invite.routineFinalId)} · ${formatKstDateTime(invite.expiresAt)}까지`

    return (
        <div id={SEND_ROUTINE_ID} className="page-grid scroll-mt-5 border-t border-hairline pt-7">
            <div className="page-stack">
                {shownInvite && <IssuedCode key={shownInvite.inviteId} invite={shownInvite} onClose={() => setIssued(null)} />}

                <Section
                    title="보낼 루틴 고르기"
                    action={<RefreshButton resource={{ loading: firstPage.loading || loadingMore, reload: reloadRoutines }} label="보낼 루틴" />}
                >
                    <p className="text-body-sm text-ink-2">
                        회원에게는 내 공개 닉네임과 운동, 세트, 횟수, 휴식, 예상 시간이 보여요. 루틴 제목과 메모, 무게는 보내지 않아요.
                    </p>
                    <ResourceView resource={firstPage} errorTitle="저장한 루틴을 불러오지 못했어요">
                        {() =>
                            routines.length === 0 ? (
                                <EmptyState
                                    title="저장한 루틴이 없어요"
                                    body="루틴을 먼저 저장하면 회원에게 보낼 수 있어요."
                                    action={
                                        <ButtonLink href="/workout" variant="secondary">
                                            운동 탭으로 가기
                                        </ButtonLink>
                                    }
                                />
                            ) : (
                                <fieldset className="flex min-w-0 flex-col gap-2" disabled={creating}>
                                    <legend className="sr-only">보낼 루틴</legend>
                                    {routines.map((routine) => (
                                        <RoutineOption
                                            key={routine.routineFinalId}
                                            routine={routine}
                                            selected={routine.routineFinalId === selectedId}
                                            onSelect={() => {
                                                setSelectedId(routine.routineFinalId)
                                                setCreateError(null)
                                            }}
                                        >
                                            <SendRoutine accountId={accountId} routineFinalId={routine.routineFinalId} />
                                            {createError && <Notice tone="danger">{createError}</Notice>}
                                            <Button
                                                variant="secondary"
                                                size="lg"
                                                block
                                                loading={creating}
                                                disabled={shownInvite !== null}
                                                onClick={() => void createInvite(routine)}
                                            >
                                                이 루틴으로 초대 코드 만들기
                                            </Button>
                                            <p className="text-caption text-ink-2">
                                                {shownInvite
                                                    ? "위에 있는 코드를 전달하고 닫으면 새 코드를 만들 수 있어요."
                                                    : "내가 승인한 회원만 쓸 수 있어요. 24시간 동안 한 명이 한 번 쓸 수 있어요."}
                                            </p>
                                        </RoutineOption>
                                    ))}
                                </fieldset>
                            )
                        }
                    </ResourceView>
                    {moreError && (
                        <p role="alert" className="text-caption text-danger-ink">
                            {moreError}
                        </p>
                    )}
                    {hasMore && (
                        <Button variant="ghost" block loading={loadingMore} onClick={() => void loadMore()}>
                            루틴 더 보기
                        </Button>
                    )}
                </Section>
            </div>

            <div className="page-stack">
                <Section
                    title="보낸 초대"
                    action={<RefreshButton resource={invites} label="보낸 초대" />}
                >
                    {wasUsedBeforeCancel(cancelledId, invites.data) && (
                        <Notice title="이미 회원이 사용한 초대예요">취소하기 전에 승인된 회원이 루틴을 저장했어요. 저장된 루틴은 회원에게 남아요.</Notice>
                    )}
                    <ResourceView resource={invites} errorTitle="초대 목록을 불러오지 못했어요">
                        {(rows) =>
                            rows.length === 0 ? (
                                <EmptyState title="보낸 초대가 없어요" body="루틴을 고르고 초대 코드를 만들어 보세요." />
                            ) : (
                                <Surface>
                                    <ul className="flex flex-col divide-y divide-hairline">
                                        {rows.map((invite) => (
                                            <li key={invite.inviteId} className="flex min-h-14 items-center gap-3 py-2 first:pt-0 last:pb-0">
                                                <div className="min-w-0 flex-1">
                                                    <p className="truncate text-body font-bold text-ink">{routineTitle(invite.routineFinalId)}</p>
                                                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-body-sm text-ink-2 tabular-nums">
                                                        <Tag>{INVITE_STATUS_LABEL[invite.status]}</Tag>
                                                        {invite.status === "ACTIVE" && <span>{formatKstDateTime(invite.expiresAt)}까지</span>}
                                                    </p>
                                                </div>
                                                {invite.status === "ACTIVE" && (
                                                    <Button
                                                        variant="danger-ghost"
                                                        className="shrink-0"
                                                        onClick={() => revocation.ask(invite)}
                                                        aria-label={`${inviteName(invite)} 초대 취소`}
                                                    >
                                                        초대 취소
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

                <MembershipEntry viewer="TRAINER" />
                <WeightEntry viewer="TRAINER" />
            </div>

            <ConfirmSheet
                open={revocation.target !== null}
                title="이 초대를 취소할까요?"
                description="취소하면 이 코드로는 더 이상 루틴을 받을 수 없어요."
                confirmLabel="초대 취소"
                danger
                busy={revocation.busy}
                error={revocation.error}
                onConfirm={() => void revocation.confirm()}
                onClose={revocation.close}
            >
                <p className="mb-3 text-body-sm text-ink-2">{revocation.target ? inviteName(revocation.target) : ""}</p>
            </ConfirmSheet>
        </div>
    )
}

/** One selectable routine. The selected one opens to show what the member will see, with the action below. */
function RoutineOption({
    routine,
    selected,
    onSelect,
    children,
}: {
    routine: RoutineFinalResponse
    selected: boolean
    onSelect: () => void
    children: ReactNode
}) {
    const display = getRoutineProgramDisplay(routine)
    const shareable = isShareable(routine)
    const meta = [display.exerciseCount !== null ? `${display.exerciseCount}개 운동` : null, display.savedDateLabel].filter(Boolean).join(" · ")

    return (
        <div className={cx("rounded-panel border", selected ? "border-brand bg-tint" : "border-hairline bg-ground")}>
            <label className={cx("flex min-h-14 items-center gap-3 p-4", shareable ? "cursor-pointer" : "cursor-not-allowed opacity-60")}>
                <input
                    type="radio"
                    name="trainer-routine"
                    className="size-5 shrink-0 accent-[var(--color-brand)]"
                    checked={selected}
                    disabled={!shareable}
                    onChange={onSelect}
                />
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-bold text-ink">{display.title}</span>
                    <span className="block text-body-sm text-ink-2 tabular-nums">{shareable ? meta : "운동이나 세트가 비어 있어 보낼 수 없어요."}</span>
                </span>
            </label>
            {selected && (
                <div className="flex flex-col gap-4 border-t border-hairline p-4">
                    <p className="text-body-sm font-bold text-ink">
                        회원에게 보이는 내용{display.estimatedTime !== null && ` · 약 ${display.estimatedTime}분`}
                    </p>
                    <RoutinePreviewList blocks={toPreviewBlocks(routine)} label="회원에게 보이는 운동" />
                    {children}
                </div>
            )}
        </div>
    )
}

/** The code is shown here once. Focus moves to it, because it appears above the button that made it. */
export function IssuedCode({ invite, onClose }: { invite: CreatedInvite; onClose: () => void }) {
    const ref = useRef<HTMLElement>(null)
    const [copied, setCopied] = useState<boolean | null>(null)

    useEffect(() => {
        ref.current?.focus()
    }, [])

    return (
        <section ref={ref} tabIndex={-1} aria-label="새 초대 코드" className="flex flex-col gap-3 rounded-panel border border-brand bg-tint p-4 sm:p-5">
            <div>
                <h2 className="text-title-sm font-bold text-ink">초대 코드를 만들었어요</h2>
                <p className="mt-0.5 text-body-sm text-ink-2">
                    지금만 볼 수 있어요. 닫거나 이 화면을 벗어나면 다시 볼 수 없으니 먼저 복사해 주세요.
                </p>
            </div>
            <p translate="no" className="rounded-control bg-ground px-4 py-3 font-mono text-title-sm font-bold break-all text-ink select-all">
                {invite.code}
            </p>
            <p className="text-body-sm text-ink-2 tabular-nums">{formatKstDateTime(invite.expiresAt)}까지 승인된 회원 한 명만 쓸 수 있어요.</p>
            <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" size="lg" onClick={onClose}>
                    코드 닫기
                </Button>
                <Button
                    variant="primary"
                    size="lg"
                    icon={<Copy className="size-4" aria-hidden />}
                    onClick={() => void copyText(invite.code).then(setCopied)}
                >
                    코드 복사
                </Button>
            </div>
            <p role="status" className="min-h-5 text-body-sm font-medium text-ink">
                {copied === null ? "" : copied ? "복사했어요. 보낼 회원에게만 전달해 주세요." : "복사하지 못했어요. 코드를 길게 눌러 직접 복사해 주세요."}
            </p>
        </section>
    )
}
