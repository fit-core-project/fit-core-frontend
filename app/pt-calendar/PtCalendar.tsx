"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react"
import { OutcomeNotice } from "@/app/trainer/members/useMembershipAction"
import { ConfirmSheet, RefreshButton } from "@/app/trainer/shared"
import { Button, EmptyState, Notice, Section, Skeleton, Surface, Tag, TextField } from "@/components/ui"
import {
    actionsFor,
    addDays,
    type AppointmentAction,
    appointmentsOn,
    type Clock,
    countOf,
    dateLabel,
    isActive,
    isEnded,
    kstClock,
    lastDayOf,
    slotLabel,
    slotProblem,
    type SlotProblem,
    STATUS_LABEL,
    timeLabel,
    upcoming,
    WINDOW_DAYS,
} from "./calendar"
import { type CalendarState, type Command, createPtCalendarStore, type Draft, isLocked, type PtCalendarOptions } from "./calendarStore"
import type { Appointment, PtRole } from "./contract"
import { ConfirmedMark, DateGrid, PendingMark } from "./DateGrid"
import { ENDED_MESSAGE } from "./errors"
import { LinkSessions } from "./PtSessionBridge"
import { SeriesBooking } from "./SeriesBooking"

const TICK_MS = 30_000

const ACTION_LABEL: Record<AppointmentAction, string> = {
    accept: "수락",
    decline: "거절",
    reschedule: "시간 변경",
    cancel: "일정 취소",
}

const CONFIRM_COPY: Record<Command["kind"], { title: string; confirmLabel: string; notes: string[] }> = {
    propose: {
        title: "이 시간으로 제안할까요?",
        confirmLabel: "제안 보내기",
        notes: ["회원이 수락해야 확정돼요.", "답을 기다리는 동안에도 이 시간에는 다른 PT를 잡을 수 없어요."],
    },
    reschedule: {
        title: "일정을 이 시간으로 바꿀까요?",
        confirmLabel: "변경 제안 보내기",
        notes: ["지금 시간은 바로 비워져요.", "확정된 일정이어도 회원이 다시 수락해야 확정돼요."],
    },
    accept: {
        title: "이 일정을 수락할까요?",
        confirmLabel: "일정 수락하기",
        notes: ["수락하면 확정되고 트레이너에게도 확정으로 보여요."],
    },
    decline: {
        title: "이 제안을 거절할까요?",
        confirmLabel: "제안 거절하기",
        notes: ["거절한 제안은 되돌릴 수 없어요.", "다른 시간이 필요하면 트레이너가 새로 제안해야 해요."],
    },
    cancel: {
        title: "이 일정을 취소할까요?",
        confirmLabel: "일정 취소하기",
        notes: ["두 사람 모두에게 취소된 일정으로 보여요.", "취소하면 되돌릴 수 없어요."],
    },
}

const PROBLEM_TEXT: Record<SlotProblem, string> = {
    incomplete: "시작과 종료 시각을 넣어 주세요.",
    order: "종료 시각은 같은 날의 시작 시각보다 늦어야 해요.",
    past: "이미 지난 시간이에요. 지금보다 늦은 시간을 골라 주세요.",
    unchanged: "지금 일정과 같아요. 달력에서 다른 날짜를 고르거나 시간을 바꿔 주세요.",
    ended: "이미 끝난 일정이라 시간을 바꿀 수 없어요.",
}

/** Leaves only the empty frame of the calendar, so the page does not jump when it is filled again. */
const COVERED: Pick<CalendarState, "phase" | "appointments" | "command" | "draft" | "outcome"> = {
    phase: "loading",
    appointments: [],
    command: null,
    draft: null,
    outcome: null,
}

/**
 * Mount with a key per link and role: nothing from one person's calendar may carry over to another's.
 * `covered`: the tab is hidden, or the link was not confirmed since. It stays mounted, because an unanswered write of
 * the session panel must not be forgotten.
 */
export function PtCalendar({
    partnerName,
    covered,
    revision: known = 0,
    onChanged,
    ...options
}: PtCalendarOptions & {
    partnerName: string
    covered: boolean
    /** Changes when the host learned that a lesson of somebody changed. The lessons are then read again. */
    revision?: number
    /** After every request that may have changed a lesson, answered or not. */
    onChanged?: () => void
}) {
    const { role } = options
    const [store] = useState(() => createPtCalendarStore(options))
    const current = useSyncExternalStore(store.subscribe, store.getState, store.getState)
    const changed = useRef(onChanged)
    const before = useRef({ busy: false, known })
    // Decided while rendering: the effect below runs only after this was painted once more.
    const state = covered ? { ...current, ...COVERED } : current
    const agenda = useRef<HTMLElement>(null)

    useEffect(() => {
        if (covered) store.hide()
        else store.show()
    }, [store, covered])

    useEffect(() => {
        store.start()
        const timer = setInterval(store.tick, TICK_MS)
        return () => {
            clearInterval(timer)
            store.stop()
        }
    }, [store])

    useEffect(() => {
        changed.current = onChanged
    }, [onChanged])
    useEffect(() => {
        if (before.current.busy && !current.busy) changed.current?.()
        before.current.busy = current.busy
    }, [current.busy])
    useEffect(() => {
        if (before.current.known === known) return
        before.current.known = known
        store.refresh()
    }, [store, known])

    const { appointments, clock, command, draft, phase, selected, windowStart } = state
    const locked = isLocked(state)
    const copy = CONFIRM_COPY[command?.kind ?? "propose"]
    const onDay = appointmentsOn(appointments, selected)
    const next = upcoming(appointments, clock)
    /** Differs once an appointment changed or ended, and after a failed load, so the count beside the calendar is read again. */
    const revision =
        phase === "loading" ? undefined : `${known}|${appointments.map((item) => `${item.id}:${item.version}:${isEnded(item, clock)}`).sort().join()}`

    const act = (action: AppointmentAction, target: Appointment) => {
        if (action === "reschedule") store.openDraft(target)
        else store.ask({ kind: action, target })
    }
    /** The pressed button is about to disappear or is far from the day's list, so focus moves to that list. */
    const focusAgenda = () => agenda.current?.focus()

    return (
        <div className="page-grid">
            <ConfirmSheet
                open={command !== null}
                title={copy.title}
                description={command ? `${partnerName} · ${slotLabel("slot" in command ? command.slot : command.target)}` : ""}
                confirmLabel={copy.confirmLabel}
                danger={command?.kind === "decline" || command?.kind === "cancel"}
                // Also while the appointment in question is read again.
                busy={locked}
                onConfirm={() => void store.confirm()}
                onClose={store.close}
            >
                {command?.kind === "reschedule" && (
                    <dl className="mb-3 flex flex-col gap-2 text-body-sm text-ink">
                        <div>
                            <dt className="text-caption text-ink-2">지금</dt>
                            <dd>{slotLabel(command.target)}</dd>
                        </div>
                        <div>
                            <dt className="text-caption text-ink-2">바꿀 시간</dt>
                            <dd className="font-bold">{slotLabel(command.slot)}</dd>
                        </div>
                    </dl>
                )}
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
                    {copy.notes.map((note) => (
                        <li key={note}>{note}</li>
                    ))}
                </ul>
            </ConfirmSheet>

            <div className="page-stack">
                <OutcomeNotice outcome={state.outcome} />

                <Section
                    title={partnerName}
                    action={!covered && <RefreshButton resource={{ loading: state.reading, reload: store.refresh }} label="PT 일정" />}
                >
                    <div className="flex items-center justify-between gap-2">
                        <Button variant="ghost" className="min-w-11 shrink-0" aria-label="이전 6주" onClick={() => store.select(addDays(selected, -WINDOW_DAYS))}>
                            <ChevronLeft className="size-5" aria-hidden />
                        </Button>
                        <p className="min-w-0 text-center text-body-sm font-bold text-ink tabular-nums">
                            {dateLabel(windowStart)} ~ {dateLabel(lastDayOf(windowStart))}
                        </p>
                        <Button variant="ghost" className="min-w-11 shrink-0" aria-label="다음 6주" onClick={() => store.select(addDays(selected, WINDOW_DAYS))}>
                            <ChevronRight className="size-5" aria-hidden />
                        </Button>
                    </div>

                    {phase === "error" && (
                        <div role="alert">
                            <Notice tone="danger" title="일정을 불러오지 못했어요">
                                <p>{state.loadError}</p>
                                <Button className="mt-2" onClick={store.refresh}>
                                    다시 불러오기
                                </Button>
                            </Notice>
                        </div>
                    )}

                    <DateGrid
                        windowStart={windowStart}
                        today={clock.date}
                        selected={selected}
                        appointments={phase === "ready" ? appointments : null}
                        onSelect={store.select}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p role="status" className="text-body-sm text-ink-2 tabular-nums">
                            {phase === "loading" && !covered && "일정을 불러오는 중…"}
                            {phase === "ready" && `확정 ${countOf(appointments, "CONFIRMED")}건 · 수락 대기 ${countOf(appointments, "PENDING")}건`}
                        </p>
                        <Button variant="ghost" onClick={() => store.select(kstClock().date)}>
                            오늘로 가기
                        </Button>
                    </div>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-2">
                        <span className="inline-flex items-center gap-1">
                            <ConfirmedMark /> 확정
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <PendingMark /> 수락 대기
                        </span>
                        <span>모든 시각은 한국 시간이에요.</span>
                    </p>
                </Section>
            </div>

            <div className="page-stack">
                <Section ref={agenda} tabIndex={-1} className="outline-none" title={dateLabel(selected)}>
                    {phase === "loading" && <Skeleton className="h-24 w-full" />}
                    {phase === "ready" && (
                        <>
                            {onDay.length === 0 ? (
                                <p className="text-body-sm text-ink-2">이 날에는 일정이 없어요.</p>
                            ) : (
                                <ul className="flex flex-col gap-3">
                                    {onDay.map((item) => (
                                        <AppointmentCard key={item.id} appointment={item} role={role} clock={clock} disabled={locked} onAction={act} />
                                    ))}
                                </ul>
                            )}
                            {role === "TRAINER" &&
                                !draft &&
                                (selected < clock.date ? (
                                    <p className="text-body-sm text-ink-2">지난 날짜에는 제안할 수 없어요.</p>
                                ) : (
                                    <Button variant="primary" block disabled={locked} onClick={() => store.openDraft(null)}>
                                        이 날짜에 제안하기
                                    </Button>
                                ))}
                        </>
                    )}
                    {/* Outside the block above: choosing a day on another page must not reset or refocus the form. */}
                    {draft && (
                        <SlotForm
                            key={draft.target?.id ?? "new"}
                            draft={draft}
                            date={selected}
                            clock={clock}
                            disabled={locked}
                            onChange={store.editDraft}
                            onSubmit={store.submitDraft}
                            onClose={() => {
                                focusAgenda()
                                store.closeDraft()
                            }}
                        />
                    )}
                </Section>

                {/* Both always mounted: an unanswered write must outlive a reload of the calendar. */}
                {role === "TRAINER" && (
                    <div hidden={covered}>
                        <SeriesBooking
                            accountId={options.accountId}
                            linkId={options.linkId}
                            name={partnerName}
                            onBooked={() => {
                                store.refresh()
                                onChanged?.()
                            }}
                        />
                    </div>
                )}
                <LinkSessions
                    accountId={options.accountId}
                    linkId={options.linkId}
                    role={role}
                    covered={covered}
                    revision={revision}
                    onAccessLost={store.refresh}
                />

                {phase === "ready" && (
                    <Section title="예정된 일정">
                        {next.length === 0 ? (
                            <EmptyState
                                icon={<CalendarDays aria-hidden />}
                                title="이 기간에 예정된 일정이 없어요"
                                body={
                                    role === "TRAINER"
                                        ? "달력에서 날짜를 고르고 시간을 제안해 보세요."
                                        : "트레이너가 시간을 제안하면 여기에서 확인하고 수락할 수 있어요."
                                }
                            />
                        ) : (
                            <ul className="flex flex-col gap-2">
                                {next.map((item) => (
                                    <li key={item.id}>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                store.select(item.date)
                                                focusAgenda()
                                            }}
                                            className="flex min-h-14 w-full flex-wrap items-center justify-between gap-2 rounded-panel border border-hairline bg-ground p-4 text-left text-body-sm text-ink tabular-nums hover:bg-surface"
                                        >
                                            <span>{slotLabel(item)}</span> <Tag>{STATUS_LABEL[item.status]}</Tag>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Section>
                )}
            </div>
        </div>
    )
}

function stateNote({ status }: Appointment, role: PtRole, actions: AppointmentAction[]): string | null {
    if (status !== "PENDING") return null
    if (role === "TRAINER") return "회원의 답을 기다리고 있어요."
    return actions.includes("accept") ? "수락해야 확정돼요." : "시작 시각이 지나 수락할 수 없어요."
}

function AppointmentCard({
    appointment,
    role,
    clock,
    disabled,
    onAction,
}: {
    appointment: Appointment
    role: PtRole
    clock: Clock
    disabled: boolean
    onAction: (action: AppointmentAction, target: Appointment) => void
}) {
    const actions = actionsFor(role, appointment, clock)
    const ended = isActive(appointment) && isEnded(appointment, clock)
    const note = ended ? ENDED_MESSAGE : stateNote(appointment, role, actions)
    return (
        <li>
            <Surface className="flex flex-col gap-3">
                <p className="flex flex-wrap items-center gap-2">
                    <span className="text-body font-bold text-ink tabular-nums">{timeLabel(appointment)}</span>
                    <Tag>{STATUS_LABEL[appointment.status]}</Tag>
                </p>
                {note && <p className="text-body-sm text-ink-2">{note}</p>}
                {actions.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                        {actions.map((action) => (
                            <Button
                                key={action}
                                variant={action === "accept" ? "primary" : action === "reschedule" ? "secondary" : "danger-ghost"}
                                disabled={disabled}
                                aria-label={`${timeLabel(appointment)} ${ACTION_LABEL[action]}`}
                                onClick={() => onAction(action, appointment)}
                            >
                                {ACTION_LABEL[action]}
                            </Button>
                        ))}
                    </div>
                )}
            </Surface>
        </li>
    )
}

/** The calendar is the only date picker, so the form and the grid cannot disagree about the day. */
function SlotForm({
    draft,
    date,
    clock,
    disabled,
    onChange,
    onSubmit,
    onClose,
}: {
    draft: Draft
    date: string
    clock: Clock
    disabled: boolean
    onChange: (patch: Partial<Pick<Draft, "startTime" | "endTime">>) => void
    onSubmit: () => void
    onClose: () => void
}) {
    const form = useRef<HTMLFormElement>(null)
    const { target, startTime, endTime } = draft
    const problem = slotProblem({ date, startTime, endTime }, clock, target ?? undefined)
    const title = target ? "시간 변경" : "새 일정 제안"

    useEffect(() => {
        form.current?.focus()
    }, [])

    return (
        <form
            ref={form}
            tabIndex={-1}
            aria-label={title}
            className="flex flex-col gap-3 rounded-panel border border-brand bg-tint p-4 outline-none"
            onSubmit={(event) => {
                event.preventDefault()
                onSubmit()
            }}
        >
            <p className="text-body font-bold text-ink">{title}</p>
            {target && <p className="text-body-sm text-ink">지금 일정: {slotLabel(target)}</p>}
            <p className="text-body-sm text-ink">{target ? "새 날짜" : "날짜"}: {dateLabel(date)}. 다른 날은 달력에서 골라 주세요.</p>
            {/* Side by side, a phone narrower than 360px cuts the minutes off. */}
            <div className="grid gap-2 min-[360px]:grid-cols-2">
                <TextField label="시작" type="time" value={startTime} onChange={(event) => onChange({ startTime: event.target.value })} />
                <TextField label="종료" type="time" value={endTime} onChange={(event) => onChange({ endTime: event.target.value })} />
            </div>
            <p role="status" className="min-h-5 text-body-sm text-ink">
                {problem && PROBLEM_TEXT[problem]}
            </p>
            <div className="grid grid-cols-2 gap-2">
                <Button type="button" onClick={onClose}>
                    닫기
                </Button>
                <Button type="submit" variant="primary" disabled={disabled || problem !== null}>
                    제안 내용 확인
                </Button>
            </div>
        </form>
    )
}
