"use client"

import { useEffect, useState, type FormEvent } from "react"
import {
    actionsFor,
    type Clock,
    hourLater,
    isActive,
    isEnded,
    kstClock,
    lastDayOf,
    slotProblem,
    STATUS_LABEL,
} from "@/app/pt-calendar/calendar"
import type { Appointment, Decision, PtRole, Slot } from "@/app/pt-calendar/contract"
import { classifyPtError, isOutcomeUnknown, type PtErrorKind, writeErrorMessage } from "@/app/pt-calendar/errors"
import type { LessonOutcome, Summary } from "@/app/pt-sessions/ptSessionContract"
import type { Intent } from "@/app/pt-sessions/ptSessionStore"
import {
    type ConfirmCopy,
    describeWrite,
    lessonCount,
    MAX_QUANTITY,
    parseQuantity,
    refusedMessage,
    sessionAlerts,
    unsettledMessage,
} from "@/app/pt-sessions/ptSessionText"
import { newRequestId } from "@/app/coaching/coachingLogic"
import { OutcomeNotice, type Outcome } from "@/app/trainer/members/useMembershipAction"
import { ConfirmSheet, RefreshButton, ResourceView } from "@/app/trainer/shared"
import { Button, Notice, Section, Surface, Tag, TextField } from "@/components/ui"
import type { LessonWrite, PtApi } from "./api"
import {
    BOOKED,
    type Booking,
    BOOKING_UNKNOWN,
    bookingCopy,
    lessonCopy,
    lessonDone,
    PROBLEM,
    slotText,
    soonSlot,
} from "./lessonText"
import { useServerState, useSingleFlight } from "./resource"

const TICK_MS = 5_000

const ACTION_LABEL: Record<Decision, string> = { accept: "수락", decline: "거절", cancel: "일정 취소" }

/** What is asked in the sheet. A lesson write is complete before it is asked, so confirming cannot change it. */
type Command = { copy: ConfirmCopy } & ({ booking: Booking } | { write: LessonWrite })

interface Settled {
    outcome: Outcome
    failed?: PtErrorKind
}

function toWrite(intent: Exclude<Intent, { kind: "REVERSAL" }>, version: number): LessonWrite {
    const common = { version, requestId: newRequestId() }
    if (intent.kind === "GRANT") return { kind: "GRANT", body: { ...common, quantity: intent.quantity } }
    const { id, version: appointmentVersion } = intent.appointment
    return { kind: "OUTCOME", appointmentId: id, body: { ...common, appointmentVersion, outcome: intent.outcome } }
}

/** Proposals, answers and the lesson count of one link. Mount with a key per link. */
export function Lessons({ api, linkId, role, partner }: { api: PtApi; linkId: string; role: PtRole; partner: string }) {
    const plan = useServerState(linkId, api.appointments)
    const summary = useServerState(linkId, api.summary)
    const { busy, run } = useSingleFlight()
    const [clock, setClock] = useState(() => kstClock())
    const [asked, setAsked] = useState<Command | null>(null)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    /** Sent, but the answer was lost. Until it is settled no other lesson write may start, or it could count twice. */
    const [unresolved, setUnresolved] = useState<LessonWrite | null>(null)

    const trainer = role === "TRAINER"
    const { data: planned, reload: reloadPlan } = plan
    const { reload: reloadSummary } = summary

    // Time alone takes actions away and makes a confirmed lesson ready to settle.
    useEffect(() => {
        const timer = setInterval(() => {
            const now = kstClock()
            if (now.date === clock.date && now.time === clock.time) return
            setClock(now)
            const justEnded = (item: Appointment) =>
                item.status === "CONFIRMED" && isEnded(item, now) && !isEnded(item, clock)
            if (planned?.some(justEnded)) reloadSummary()
        }, TICK_MS)
        return () => clearInterval(timer)
    }, [clock, planned, reloadSummary])

    const book = async (booking: Booking): Promise<Settled> => {
        try {
            const saved = await ("slot" in booking
                ? api.propose(linkId, booking.slot)
                : api.decide(linkId, booking.target, booking.kind))
            return { outcome: { tone: "info", text: `${slotText(saved)} · ${BOOKED[saved.status]}` } }
        } catch (cause) {
            const failed = classifyPtError(cause)
            const text = isOutcomeUnknown(failed) ? BOOKING_UNKNOWN : writeErrorMessage(booking.kind, failed)
            return { outcome: { tone: "danger", text }, failed }
        }
    }

    const record = async (write: LessonWrite): Promise<Settled> => {
        const replay = write === unresolved
        try {
            const next = await api.write(linkId, write)
            summary.mutate(() => next)
            setUnresolved(null)
            return { outcome: { tone: "info", text: lessonDone(write, next) } }
        } catch (cause) {
            const failed = classifyPtError(cause)
            // Being turned away while checking says nothing about the first attempt.
            const unknown = isOutcomeUnknown(failed) || (replay && (failed === "busy" || failed === "rateLimited"))
            setUnresolved(unknown ? write : null)
            const text = unknown ? unsettledMessage(failed) : refusedMessage(failed, replay)
            return { outcome: { tone: "danger", text }, failed }
        }
    }

    const send = (request: () => Promise<Settled>) =>
        run(async () => {
            setOutcome(null)
            const settled = await request()
            setAsked(null)
            setOutcome(settled.outcome)
            if (settled.failed === "rateLimited") return
            // A reload also drops a read that started before this write and would bring the old state back.
            reloadPlan()
            reloadSummary()
        })

    const confirm = () => {
        if (asked) void send(() => ("booking" in asked ? book(asked.booking) : record(asked.write)))
    }

    const ask = (command: Command) => {
        setOutcome(null)
        setAsked(command)
    }
    const askBooking = (booking: Booking) => ask({ booking, copy: bookingCopy(booking, partner) })
    const askLesson = (intent: Exclude<Intent, { kind: "REVERSAL" }>, current: Summary) =>
        ask({ write: toWrite(intent, current.version), copy: lessonCopy(intent, current) })

    const bookingLocked = busy || plan.loading
    const lessonLocked = busy || summary.loading || unresolved !== null

    const count = (
        <Section title="PT 횟수" action={<RefreshButton resource={summary} label="PT 횟수" />}>
            <ResourceView resource={summary} errorTitle="수업 횟수를 불러오지 못했어요">
                {(current) => (
                    <div className="flex min-w-0 flex-col gap-4">
                        <Figures summary={current} />
                        <Unsettled
                            summary={current}
                            onSettle={
                                trainer
                                    ? (appointment, result) =>
                                          askLesson({ kind: "OUTCOME", appointment, outcome: result }, current)
                                    : undefined
                            }
                            locked={lessonLocked}
                        />
                        {trainer && (
                            // A new version means the number typed before was used or is outdated.
                            <GrantForm
                                key={current.version}
                                extending={current.registered !== null}
                                locked={lessonLocked}
                                onGrant={(quantity) => askLesson({ kind: "GRANT", quantity }, current)}
                            />
                        )}
                    </div>
                )}
            </ResourceView>
        </Section>
    )

    const schedule = (
        <Section title="PT 일정" action={<RefreshButton resource={plan} label="PT 일정" />}>
            {trainer && (
                <ProposalForm
                    clock={clock}
                    locked={bookingLocked}
                    onPropose={(slot) => askBooking({ kind: "propose", slot })}
                />
            )}
            <ResourceView resource={plan} errorTitle="일정을 불러오지 못했어요">
                {(items) => (
                    <Appointments
                        items={items}
                        role={role}
                        clock={clock}
                        locked={bookingLocked}
                        onDecide={(kind, target) => askBooking({ kind, target })}
                    />
                )}
            </ResourceView>
        </Section>
    )

    return (
        <>
            <ConfirmSheet
                open={asked !== null}
                title={asked?.copy.title ?? ""}
                description={asked?.copy.description ?? ""}
                confirmLabel={asked?.copy.confirmLabel ?? ""}
                danger={asked?.copy.danger}
                busy={busy}
                onConfirm={confirm}
                onClose={() => !busy && setAsked(null)}
            >
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
                    {asked?.copy.notes.map((note) => (
                        <li key={note}>{note}</li>
                    ))}
                </ul>
            </ConfirmSheet>
            <OutcomeNotice outcome={outcome} />
            {unresolved && (
                <Notice title={`확인할 요청: ${describeWrite(unresolved)}`}>
                    <p>같은 요청을 다시 보내 결과를 확인해요. 두 번 처리되지 않아요.</p>
                    <Button className="mt-2" loading={busy} onClick={() => void send(() => record(unresolved))}>
                        같은 요청으로 결과 확인
                    </Button>
                </Notice>
            )}
            {/* What each role has to do comes first: the trainer registers and settles, the member answers. */}
            {trainer ? count : schedule}
            {trainer ? schedule : count}
        </>
    )
}

function Figures({ summary }: { summary: Summary }) {
    const alerts = sessionAlerts(summary)
    return (
        <>
            {alerts.length > 0 && (
                <ul aria-label="확인할 내용" className="flex flex-wrap gap-2">
                    {alerts.map((alert) => (
                        <li key={alert} className="rounded-lg bg-tint px-2 py-1 text-body-sm font-bold text-ink tabular-nums">
                            {alert}
                        </li>
                    ))}
                </ul>
            )}
            <Surface>
                <dl className="grid grid-cols-3 gap-x-2 gap-y-4">
                    <div className="col-span-3">
                        <dt className="text-body-sm text-ink-2">잔여</dt>
                        <dd className="text-headline font-bold text-ink tabular-nums">{lessonCount(summary.remaining)}</dd>
                    </div>
                    {[
                        ["등록", summary.registered] as const,
                        ["완료", summary.completed] as const,
                        ["차감", summary.deducted] as const,
                    ].map(([label, value]) => (
                        <div key={label} className="min-w-0">
                            <dt className="text-caption text-ink-2">{label}</dt>
                            <dd className="text-body font-bold text-ink tabular-nums">{lessonCount(value)}</dd>
                        </div>
                    ))}
                </dl>
            </Surface>
        </>
    )
}

/** Ended, confirmed and not settled yet, as the server says. Without `onSettle` it is read only. */
function Unsettled({
    summary: { unprocessed, unprocessedCount },
    locked,
    onSettle,
}: {
    summary: Summary
    locked: boolean
    onSettle?: (appointment: Appointment, outcome: LessonOutcome) => void
}) {
    if (unprocessedCount === 0) return null
    return (
        <Surface tone="sunken" className="flex flex-col gap-3">
            <h3 className="text-body font-bold text-ink">
                {onSettle ? "끝난 수업의 결과를 기록해 주세요" : "트레이너가 결과를 기록할 수업"}
            </h3>
            <ul className="flex flex-col divide-y divide-hairline">
                {unprocessed.map((appointment) => {
                    const label = slotText(appointment)
                    return (
                        <li key={appointment.id} className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0">
                            <span className="min-w-0 flex-1 basis-44 text-body-sm font-bold text-ink tabular-nums">
                                {label}
                            </span>
                            {onSettle && (
                                <span className="flex gap-2">
                                    <Button
                                        disabled={locked}
                                        aria-label={`${label} 불참으로 기록`}
                                        onClick={() => onSettle(appointment, "NO_SHOW")}
                                    >
                                        불참
                                    </Button>
                                    <Button
                                        variant="primary"
                                        disabled={locked}
                                        aria-label={`${label} 완료로 기록`}
                                        onClick={() => onSettle(appointment, "COMPLETED")}
                                    >
                                        완료
                                    </Button>
                                </span>
                            )}
                        </li>
                    )
                })}
            </ul>
            {unprocessedCount > unprocessed.length && (
                <p className="text-caption text-ink-2">
                    전체 {unprocessedCount}건 중 최근 {unprocessed.length}건이에요. 처리하면 이전 수업이 이어서 보여요.
                </p>
            )}
        </Surface>
    )
}

function GrantForm({
    extending,
    locked,
    onGrant,
}: {
    extending: boolean
    locked: boolean
    onGrant: (quantity: number) => void
}) {
    const [text, setText] = useState("")
    const quantity = parseQuantity(text)
    const submit = (event: FormEvent) => {
        event.preventDefault()
        if (quantity !== null && !locked) onGrant(quantity)
    }
    return (
        <Surface>
            <form className="flex flex-col gap-3" onSubmit={submit}>
                <TextField
                    label={extending ? "연장할 횟수" : "등록할 횟수"}
                    hint="완료할 때 차감되는지 보려면 수업이 끝나기 전에 먼저 등록해 주세요."
                    error={
                        text.trim() !== "" && quantity === null
                            ? `1부터 ${MAX_QUANTITY}까지 숫자로 입력해 주세요.`
                            : undefined
                    }
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={5}
                />
                <Button type="submit" disabled={locked || quantity === null}>
                    {extending ? "횟수 연장" : "횟수 등록"}
                </Button>
            </form>
        </Surface>
    )
}

function ProposalForm({ clock, locked, onPropose }: { clock: Clock; locked: boolean; onPropose: (slot: Slot) => void }) {
    const [slot, setSlot] = useState<Slot>({ date: clock.date, startTime: "", endTime: "" })
    const problem = slotProblem(slot, clock)
    const edit = (patch: Partial<Slot>) => setSlot((current) => ({ ...current, ...patch }))
    const submit = (event: FormEvent) => {
        event.preventDefault()
        if (problem === null && !locked) onPropose(slot)
    }
    return (
        <Surface>
            <form className="flex flex-col gap-3" onSubmit={submit}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-body font-bold text-ink">수업 시간 제안</h3>
                    <Button onClick={() => setSlot(soonSlot())}>5분 뒤 1분 수업 넣기</Button>
                </div>
                <p className="text-caption text-ink-2">
                    끝난 수업만 완료할 수 있어요. 바로 확인하려면 짧은 수업을 넣고 시작 전에 회원으로 수락해 주세요.
                </p>
                <TextField
                    label="날짜"
                    type="date"
                    min={clock.date}
                    max={lastDayOf(clock.date)}
                    value={slot.date}
                    onChange={(event) => event.target.value && edit({ date: event.target.value })}
                />
                <div className="grid grid-cols-2 gap-2">
                    <TextField
                        label="시작"
                        type="time"
                        value={slot.startTime}
                        onChange={({ target: { value } }) =>
                            edit(slot.endTime ? { startTime: value } : { startTime: value, endTime: hourLater(value) })
                        }
                    />
                    <TextField
                        label="종료"
                        type="time"
                        value={slot.endTime}
                        onChange={(event) => edit({ endTime: event.target.value })}
                    />
                </div>
                <p role="status" className="min-h-5 text-body-sm text-ink">
                    {problem && PROBLEM[problem]}
                </p>
                <Button type="submit" variant="primary" block disabled={locked || problem !== null}>
                    제안 내용 확인
                </Button>
            </form>
        </Surface>
    )
}

function note(item: Appointment, role: PtRole, ended: boolean, actions: Decision[]): string | null {
    if (!isActive(item)) return null
    if (ended) return item.status === "CONFIRMED" ? "끝난 수업이에요. 결과는 PT 횟수에서 확인해요." : "수락하지 않고 지난 제안이에요."
    if (item.status === "CONFIRMED") return null
    if (role === "TRAINER") return "회원의 답을 기다리고 있어요."
    return actions.includes("accept") ? "시작 시각 전에 수락해야 확정돼요." : "시작 시각이 지나 수락할 수 없어요."
}

function Appointments({
    items,
    role,
    clock,
    locked,
    onDecide,
}: {
    items: Appointment[]
    role: PtRole
    clock: Clock
    locked: boolean
    onDecide: (kind: Decision, target: Appointment) => void
}) {
    if (items.length === 0) {
        return (
            <Surface tone="sunken">
                <p className="text-body-sm text-ink-2">
                    {role === "TRAINER"
                        ? "오늘부터 6주 안에 잡힌 일정이 없어요."
                        : "아직 제안이 없어요. 트레이너로 바꿔 시간을 제안한 뒤 다시 와 주세요."}
                </p>
            </Surface>
        )
    }
    const sorted = [...items].sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime))
    return (
        <ul className="flex flex-col gap-3">
            {sorted.map((item) => {
                const label = slotText(item)
                const actions = actionsFor(role, item, clock).filter((action) => action !== "reschedule")
                const line = note(item, role, isEnded(item, clock), actions)
                return (
                    <li key={item.id}>
                        <Surface className="flex flex-col gap-3">
                            <p className="flex flex-wrap items-center gap-2">
                                <span className="text-body-sm font-bold text-ink tabular-nums">{label}</span>
                                <Tag>{STATUS_LABEL[item.status]}</Tag>
                            </p>
                            {line && <p className="text-body-sm text-ink-2">{line}</p>}
                            {actions.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                    {actions.map((action) => (
                                        <Button
                                            key={action}
                                            variant={action === "accept" ? "primary" : "danger-ghost"}
                                            disabled={locked}
                                            aria-label={`${label} ${ACTION_LABEL[action]}`}
                                            onClick={() => onDecide(action, item)}
                                        >
                                            {ACTION_LABEL[action]}
                                        </Button>
                                    ))}
                                </div>
                            )}
                        </Surface>
                    </li>
                )
            })}
        </ul>
    )
}
