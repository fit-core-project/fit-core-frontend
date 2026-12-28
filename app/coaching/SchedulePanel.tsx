"use client"

import { useCallback, useRef, useState } from "react"
import { CalendarDays } from "lucide-react"
import coachingApi from "@/app/coaching/coachingApi"
import {
    coachingErrorMessage,
    dateLabel,
    findSchedule,
    isAccessLost,
    percentLabel,
    planningDays,
    requestFor,
    SCHEDULE_STATUS_LABEL,
    scheduleChange,
    statusOf,
    type PendingRequest,
} from "@/app/coaching/coachingLogic"
import type { CoachingRole, CoachingSchedule, ScheduleAction } from "@/app/coaching/coachingTypes"
import { useCoachingResource } from "@/app/coaching/useCoachingResource"
import { Button, EmptyState, Notice, Section, Sheet, Skeleton, Surface, Tag, ToggleChip } from "@/components/ui"
import { getKstToday } from "@/utils/date"

const CONFIRM: Record<ScheduleAction, { title: string; body: string; button: string }> = {
    ACCEPT: {
        title: "이 일정을 수락할까요?",
        body: "수락하면 이 루틴의 일정이 아래 날짜로 바뀌어요. 수락 여부는 트레이너에게 보이지만, 실제로 운동했는지는 보이지 않아요.",
        button: "일정 수락하기",
    },
    DECLINE: { title: "제안을 거절할까요?", body: "지금 일정은 그대로 유지돼요. 거절했다는 사실만 트레이너에게 보여요.", button: "제안 거절하기" },
    WITHDRAW: { title: "제안을 취소할까요?", body: "회원이 아직 수락하지 않은 제안이 사라져요.", button: "제안 취소하기" },
    CANCEL: { title: "일정을 중단할까요?", body: "저장한 루틴과 운동 기록은 그대로 남아요. 중단했다는 사실만 트레이너에게 보여요.", button: "일정 중단하기" },
}

export default function SchedulePanel({ linkId, role }: { linkId: string; role: CoachingRole }) {
    const load = useCallback((signal: AbortSignal) => coachingApi.schedules(linkId, signal), [linkId])
    const { status, data, message, reload } = useCoachingResource(load)
    const [confirm, setConfirm] = useState<{ schedule: CoachingSchedule; action: ScheduleAction } | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const run = async (action: () => Promise<unknown>): Promise<boolean> => {
        if (busy) return false
        setBusy(true)
        setError(null)
        try {
            await action()
            reload()
            return true
        } catch (failure) {
            setError(coachingErrorMessage(failure))
            if (isAccessLost(failure) || statusOf(failure) === 409) reload()
            return false
        } finally {
            setBusy(false)
            setConfirm(null)
        }
    }

    if (status === "loading") return <Skeleton className="h-40 rounded-panel" />
    if (status === "error" || !data) {
        return (
            <Notice tone="danger" title="일정을 불러오지 못했어요">
                <p>{message}</p>
                <Button className="mt-2" onClick={reload}>다시 불러오기</Button>
            </Notice>
        )
    }
    if (!data.available) return <Notice title="일정 기능을 준비하고 있어요">수락한 루틴 정보를 연결한 뒤 사용할 수 있어요.</Notice>
    if (data.copies.length === 0) {
        return (
            <EmptyState
                icon={<CalendarDays aria-hidden />}
                title="일정을 잡을 루틴이 없어요"
                body={role === "TRAINER" ? "회원이 초대 코드로 루틴을 저장하면 일정을 제안할 수 있어요." : "트레이너의 초대 코드로 저장한 루틴에만 일정을 받을 수 있어요."}
            />
        )
    }

    return (
        <div className="flex min-w-0 flex-col gap-6">
            {error && <Notice tone="danger">{error}</Notice>}
            {data.copies.map((copy, index) => {
                const accepted = findSchedule(data.schedules, copy.copyId, "ACCEPTED")
                const proposed = findSchedule(data.schedules, copy.copyId, "PROPOSED")
                const past = data.schedules.filter((s) => s.copyId === copy.copyId && s !== accepted && s !== proposed).slice(0, 5)
                return (
                    <Section key={copy.copyId} title={copy.title?.trim() || `저장한 루틴 ${index + 1}`}>
                        {accepted && (
                            <Surface className="flex flex-col gap-3">
                                <ScheduleHeading schedule={accepted} />
                                <DateList dates={accepted.plannedDates} />
                                {accepted.adherence && (
                                    <p className="text-body-sm text-ink-2">
                                        수행률 {percentLabel(accepted.adherence.rate)}
                                        {accepted.adherence.dueDays > 0 && ` (${accepted.adherence.dueDays}일 중 ${accepted.adherence.doneDays}일)`} · 나만 볼 수 있어요
                                    </p>
                                )}
                                {role === "MEMBER" && (
                                    <Button variant="danger-ghost" disabled={busy} onClick={() => setConfirm({ schedule: accepted, action: "CANCEL" })}>
                                        일정 중단
                                    </Button>
                                )}
                            </Surface>
                        )}
                        {proposed && (
                            <Surface tone="sunken" className="flex flex-col gap-3">
                                <ScheduleHeading schedule={proposed} />
                                <ProposalDates current={accepted?.plannedDates ?? null} proposed={proposed.plannedDates} />
                                {role === "MEMBER" ? (
                                    <div className="grid grid-cols-2 gap-2">
                                        <Button disabled={busy} onClick={() => setConfirm({ schedule: proposed, action: "DECLINE" })}>거절</Button>
                                        <Button variant="primary" disabled={busy} onClick={() => setConfirm({ schedule: proposed, action: "ACCEPT" })}>수락</Button>
                                    </div>
                                ) : (
                                    <Button disabled={busy} onClick={() => setConfirm({ schedule: proposed, action: "WITHDRAW" })}>제안 취소</Button>
                                )}
                            </Surface>
                        )}
                        {!accepted && !proposed && role === "MEMBER" && <p className="text-body-sm text-ink-2">아직 받은 일정이 없어요.</p>}
                        {!proposed && role === "TRAINER" && (
                            <ProposalForm
                                changing={accepted !== null}
                                busy={busy}
                                onSubmit={(requestId, plannedDates) => run(() => coachingApi.propose(linkId, { requestId, copyId: copy.copyId, plannedDates }))}
                            />
                        )}
                        {past.length > 0 && (
                            <details className="text-body-sm text-ink-2">
                                <summary className="flex min-h-11 cursor-pointer items-center">지난 제안 {past.length}개</summary>
                                <ul className="flex flex-col gap-2">
                                    {past.map((schedule) => (
                                        <li key={schedule.scheduleId}>
                                            {SCHEDULE_STATUS_LABEL[schedule.status]} · {schedule.plannedDates.map(dateLabel).join(", ")}
                                        </li>
                                    ))}
                                </ul>
                            </details>
                        )}
                    </Section>
                )
            })}

            <Sheet
                open={confirm !== null}
                onClose={() => setConfirm(null)}
                title={confirm ? CONFIRM[confirm.action].title : ""}
                footer={
                    confirm && (
                        <div className="grid grid-cols-2 gap-2">
                            <Button onClick={() => setConfirm(null)}>돌아가기</Button>
                            <Button
                                variant={confirm.action === "ACCEPT" ? "primary" : "danger"}
                                loading={busy}
                                onClick={() => void run(() => coachingApi.decide(linkId, confirm.schedule.scheduleId, confirm.action))}
                            >
                                {CONFIRM[confirm.action].button}
                            </Button>
                        </div>
                    )
                }
            >
                {confirm && (
                    <div className="flex flex-col gap-3">
                        <p className="text-body-sm text-ink-2">{CONFIRM[confirm.action].body}</p>
                        <DateList dates={confirm.schedule.plannedDates} />
                    </div>
                )}
            </Sheet>
        </div>
    )
}

function ScheduleHeading({ schedule }: { schedule: CoachingSchedule }) {
    return (
        <div className="flex items-center gap-2">
            <Tag>{SCHEDULE_STATUS_LABEL[schedule.status]}</Tag>
            <span className="text-body-sm text-ink-2">{schedule.plannedDates.length}일</span>
        </div>
    )
}

function DateList({ dates }: { dates: string[] }) {
    return (
        <ul className="flex flex-wrap gap-2">
            {dates.map((date) => (
                <li key={date} className="rounded-lg bg-tint px-2 py-1 text-body-sm text-ink">{dateLabel(date)}</li>
            ))}
        </ul>
    )
}

export function ProposalDates({ current, proposed }: { current: string[] | null; proposed: string[] }) {
    if (current === null) return <DateList dates={proposed} />
    const change = scheduleChange(current, proposed)
    const rows = [
        { label: "추가", dates: change.added },
        { label: "제외", dates: change.removed },
        { label: "그대로", dates: change.kept },
    ].filter((row) => row.dates.length > 0)
    return (
        <dl className="flex flex-col gap-2">
            {rows.map((row) => (
                <div key={row.label} className="flex flex-col gap-1">
                    <dt className="text-caption font-bold text-ink-2">{row.label}</dt>
                    <dd><DateList dates={row.dates} /></dd>
                </div>
            ))}
        </dl>
    )
}

type ProposalFormProps = {
    changing: boolean
    busy: boolean
    onSubmit: (requestId: string, plannedDates: string[]) => Promise<boolean>
}

function ProposalForm({ changing, busy, onSubmit }: ProposalFormProps) {
    const [days] = useState(() => planningDays(getKstToday()))
    const [selected, setSelected] = useState<string[]>([])
    const pending = useRef<PendingRequest | null>(null)

    const toggle = (date: string) =>
        setSelected((current) => (current.includes(date) ? current.filter((d) => d !== date) : [...current, date].sort()))

    const submit = async () => {
        pending.current = requestFor(pending.current, selected.join(","))
        if (await onSubmit(pending.current.requestId, selected)) {
            pending.current = null
            setSelected([])
        }
    }

    return (
        <Surface className="flex flex-col gap-3">
            <p className="text-body font-bold text-ink">{changing ? "일정 변경 제안" : "새 일정 제안"}</p>
            <p className="text-body-sm text-ink-2">날짜를 고르세요. 회원이 수락해야 적용돼요.</p>
            <div className="grid grid-cols-7 gap-1" role="group" aria-label="운동 날짜">
                {["월", "화", "수", "목", "금", "토", "일"].map((label) => (
                    <span key={label} aria-hidden className="text-center text-caption text-ink-2">{label}</span>
                ))}
                {days.map(({ date, selectable }) => (
                    <ToggleChip
                        key={date}
                        pressed={selected.includes(date)}
                        disabled={!selectable || busy}
                        aria-label={dateLabel(date)}
                        className="px-0! disabled:opacity-40"
                        onClick={() => toggle(date)}
                    >
                        {Number(date.slice(8))}
                    </ToggleChip>
                ))}
            </div>
            <Button variant="primary" loading={busy} disabled={selected.length === 0} onClick={() => void submit()}>
                {selected.length > 0 ? `${selected.length}일 제안하기` : "날짜를 골라 주세요"}
            </Button>
        </Surface>
    )
}
