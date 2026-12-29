"use client"

import { useRef, useState, type FormEvent } from "react"
import { newRequestId } from "@/app/coaching/coachingLogic"
import deskApi, { SERIES_DAYS, type SeriesDate, type SeriesDay, type SeriesPlan } from "@/app/trainer/desk/deskApi"
import {
    classifyDeskError,
    conflictLabel,
    DAY_LABEL,
    deskErrorMessage,
    isUnknown,
    keepsRequest,
    SERIES_MAX_LESSONS,
    SERIES_MAX_WEEKS,
} from "@/app/trainer/desk/deskModel"
import { Button, cx, Notice, Surface, Tag, TextField, ToggleChip } from "@/components/ui"
import { addDays, dateLabel, hourLater, kstClock, mondayOf } from "./calendar"
import { isTime } from "./contract"

const MAX_DAYS_AHEAD = 180

type Form = Pick<SeriesPlan, "startDate" | "daysOfWeek" | "startTime" | "endTime"> & { weeks: string }

/** The weekday of a date, as the server names it. */
const dayOf = (date: string): SeriesDay => SERIES_DAYS[(Date.parse(date) - Date.parse(mondayOf(date))) / 86_400_000]

/** Why the plan cannot be asked about yet. */
export function planProblem({ startDate, daysOfWeek, startTime, endTime, weeks }: Form, today: string): string | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return "시작 날짜를 골라 주세요."
    if (startDate < today) return "시작 날짜는 오늘부터 고를 수 있어요."
    if (!/^\d{1,2}$/.test(weeks) || Number(weeks) < 1 || Number(weeks) > SERIES_MAX_WEEKS) return `기간은 1주부터 ${SERIES_MAX_WEEKS}주까지 넣을 수 있어요.`
    if (startDate > addDays(today, MAX_DAYS_AHEAD)) return `시작 날짜는 ${MAX_DAYS_AHEAD}일 뒤까지 고를 수 있어요.`
    if (daysOfWeek.length === 0) return "요일을 하나 이상 골라 주세요."
    if (Number(weeks) * daysOfWeek.length > SERIES_MAX_LESSONS) return `한 번에 ${SERIES_MAX_LESSONS}회까지 잡을 수 있어요. 기간이나 요일을 줄여 주세요.`
    if (!isTime(startTime) || !isTime(endTime)) return "시작과 종료 시각을 넣어 주세요."
    return startTime < endTime ? null : "종료 시각은 같은 날의 시작 시각보다 늦어야 해요."
}

/**
 * Weekly lessons for one member. The server says which dates are taken before anything is booked, the trainer decides what to
 * leave out, and then all of it is proposed or none. Each lesson is an ordinary proposal that the member answers.
 */
export function SeriesBooking({ accountId, linkId, name, onBooked }: { accountId: string; linkId: string; name: string; onBooked: () => void }) {
    const today = kstClock().date
    const [open, setOpen] = useState(false)
    const [form, setForm] = useState<Form>({ startDate: today, weeks: "4", daysOfWeek: [dayOf(today)], startTime: "", endTime: "" })
    /** The dates of exactly the plan they were asked for. Any change of the form drops them. */
    const [preview, setPreview] = useState<{ plan: SeriesPlan; dates: SeriesDate[] } | null>(null)
    const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
    const [busy, setBusy] = useState(false)
    /** `busy` is known one render later, too late for the second press of a double tap. */
    const running = useRef(false)
    const [message, setMessage] = useState<{ tone: "info" | "danger"; text: string } | null>(null)
    /** A booking whose answer was lost. Only the very same one may be sent then: another could book the dates twice. */
    const [unanswered, setUnanswered] = useState(false)
    const request = useRef<{ id: string; plan: SeriesPlan } | null>(null)

    const problem = planProblem(form, today)
    const change = (patch: Partial<Form>) => {
        setForm((current) => ({ ...current, ...patch }))
        setPreview(null)
        setMessage(null)
    }
    const chosen = preview?.dates.filter(({ date }) => !skipped.has(date)) ?? []
    const blocked = chosen.filter(({ conflict }) => conflict !== null)

    const check = async (plan: SeriesPlan, note: typeof message = null) => {
        running.current = true
        setBusy(true)
        setMessage(note)
        try {
            const dates = await deskApi.previewSeries(accountId, linkId, newRequestId(), plan)
            setPreview({ plan, dates })
            setSkipped((current) => new Set(dates.filter(({ date }) => current.has(date)).map(({ date }) => date)))
        } catch (cause) {
            setPreview(null)
            const kind = classifyDeskError(cause)
            // Asking changes nothing, so a lost answer here is only a failed look.
            setMessage({ tone: "danger", text: isUnknown(kind) ? "날짜를 확인하지 못했어요. 다시 눌러 주세요." : deskErrorMessage(kind) })
        }
        running.current = false
        setBusy(false)
    }

    const submit = (event: FormEvent) => {
        event.preventDefault()
        if (running.current || unanswered || problem) return
        const { startDate, daysOfWeek, startTime, endTime, weeks } = form
        setSkipped(new Set())
        // Without skipDates: the answer has to show every date before one can be left out.
        void check({ startDate, weeks: Number(weeks), daysOfWeek: SERIES_DAYS.filter((day) => daysOfWeek.includes(day)), startTime, endTime, skipDates: [] })
    }

    const book = async () => {
        if (!preview || running.current) return
        request.current = unanswered && request.current ? request.current : { id: newRequestId(), plan: { ...preview.plan, skipDates: [...skipped].sort() } }
        running.current = true
        setBusy(true)
        setMessage(null)
        try {
            const booked = await deskApi.bookSeries(accountId, linkId, request.current.id, request.current.plan)
            request.current = null
            setUnanswered(false)
            setPreview(null)
            setMessage({ tone: "info", text: `${name}에게 수업 ${booked.length}회를 제안했어요. 회원이 하나씩 수락해야 확정돼요.` })
            onBooked()
        } catch (cause) {
            const kind = classifyDeskError(cause)
            // After a lost answer, only a clear refusal ends the wait: a busy server may be busy with that very booking.
            const waiting = isUnknown(kind) || (unanswered && keepsRequest(kind))
            setUnanswered(waiting)
            if (!waiting) request.current = null
            const text = waiting ? "응답을 받지 못했어요. 이미 제안됐을 수 있으니 같은 요청으로 결과를 확인해 주세요. 두 번 잡히지 않아요." : deskErrorMessage(kind)
            if (kind === "taken") {
                await check(preview.plan, { tone: "danger", text })
                return
            }
            setMessage({ tone: "danger", text })
        }
        running.current = false
        setBusy(false)
    }

    if (!open) {
        return (
            <Button variant="secondary" className="self-start" onClick={() => setOpen(true)}>
                반복 수업 잡기
            </Button>
        )
    }
    const locked = busy || unanswered
    return (
        <Surface className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
                <h3 className="text-body font-bold text-ink">반복 수업 잡기</h3>
                <Button variant="ghost" className="-mr-2" disabled={locked} onClick={() => setOpen(false)}>
                    접기
                </Button>
            </div>
            <form className="flex flex-col gap-4" onSubmit={submit}>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <TextField
                        type="date"
                        label="시작 날짜"
                        value={form.startDate}
                        min={today}
                        disabled={locked}
                        onChange={(event) => change({ startDate: event.target.value })}
                    />
                    <TextField label="기간" suffix="주" inputMode="numeric" maxLength={2} autoComplete="off" value={form.weeks} disabled={locked} onChange={(event) => change({ weeks: event.target.value })} />
                    <TextField
                        type="time"
                        label="시작 시각"
                        value={form.startTime}
                        disabled={locked}
                        onChange={(event) => change({ startTime: event.target.value, endTime: form.endTime || hourLater(event.target.value) })}
                    />
                    <TextField type="time" label="종료 시각" value={form.endTime} disabled={locked} onChange={(event) => change({ endTime: event.target.value })} />
                </div>
                <div role="group" aria-label="반복할 요일" className="grid grid-cols-7 gap-1.5 sm:max-w-md">
                    {SERIES_DAYS.map((day) => (
                        <ToggleChip
                            key={day}
                            pressed={form.daysOfWeek.includes(day)}
                            disabled={locked}
                            aria-label={`${DAY_LABEL[day]}요일`}
                            className="px-0"
                            onClick={() => change({ daysOfWeek: form.daysOfWeek.includes(day) ? form.daysOfWeek.filter((item) => item !== day) : [...form.daysOfWeek, day] })}
                        >
                            {DAY_LABEL[day]}
                        </ToggleChip>
                    ))}
                </div>
                {problem && <p className="text-caption text-ink-2">{problem}</p>}
                {!preview && (
                    <Button type="submit" variant="primary" size="lg" loading={busy} disabled={problem !== null || locked}>
                        날짜 확인하기
                    </Button>
                )}
            </form>
            {message && <Notice tone={message.tone}>{message.text}</Notice>}
            {preview && (
                <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p role="status" className="text-body-sm font-bold text-ink tabular-nums">
                            {chosen.length}회 제안{blocked.length > 0 && ` · 잡을 수 없는 날 ${blocked.length}일`}
                        </p>
                        {blocked.length > 0 && (
                            <Button variant="secondary" disabled={locked} onClick={() => setSkipped(new Set([...skipped, ...blocked.map(({ date }) => date)]))}>
                                잡을 수 없는 날 빼기
                            </Button>
                        )}
                    </div>
                    <ul aria-label="반복 수업 날짜" className="flex flex-col divide-y divide-hairline rounded-control border border-hairline px-3 sm:grid sm:grid-cols-2 sm:gap-x-6">
                        {preview.dates.map((item) => {
                            const skip = skipped.has(item.date)
                            const reason = conflictLabel(item)
                            return (
                                <li key={item.date}>
                                    <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink tabular-nums">
                                        <input
                                            type="checkbox"
                                            className="size-5 shrink-0 accent-[var(--color-brand)]"
                                            checked={!skip}
                                            disabled={locked}
                                            onChange={() => {
                                                const next = new Set(skipped)
                                                if (skip) next.delete(item.date)
                                                else next.add(item.date)
                                                setSkipped(next)
                                            }}
                                        />
                                        <span className={cx("flex-1", skip && "text-ink-2 line-through")}>{dateLabel(item.date)}</span>
                                        {reason && <Tag tone="danger">{reason}</Tag>}
                                    </label>
                                </li>
                            )
                        })}
                    </ul>
                    <Button
                        variant="primary"
                        size="lg"
                        loading={busy}
                        disabled={!unanswered && (blocked.length > 0 || chosen.length === 0)}
                        onClick={() => void book()}
                    >
                        {unanswered ? "같은 요청으로 결과 확인" : `${name}에게 ${chosen.length}회 제안하기`}
                    </Button>
                    <p className="text-caption text-ink-2">하나라도 겹치면 아무것도 잡지 않아요. 회원이 수업마다 수락해야 확정돼요.</p>
                </div>
            )}
        </Surface>
    )
}
