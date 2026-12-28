"use client"

import { useEffect, useRef, type KeyboardEvent, type Ref } from "react"
import { appointmentsOn, countOf, dateLabel, moveByKey, WEEKDAYS, windowDates } from "./calendar"
import type { Appointment } from "./contract"

const HELP_ID = "pt-calendar-keys"

/** What a screen reader hears for one day. While the list is unknown it must not sound like a free day. */
function dayName(date: string, today: string, onDay: Appointment[] | null): string {
    const parts = [dateLabel(date)]
    if (date === today) parts.push("오늘")
    if (onDay === null) return [...parts, "일정 확인 전"].join(", ")
    const confirmed = countOf(onDay, "CONFIRMED")
    const pending = countOf(onDay, "PENDING")
    if (confirmed > 0) parts.push(`확정 ${confirmed}건`)
    if (pending > 0) parts.push(`수락 대기 ${pending}건`)
    if (confirmed + pending === 0) parts.push("일정 없음")
    return parts.join(", ")
}

/** Six Monday-first weeks. One day is in the tab order, the arrow keys move from there. */
export function DateGrid({
    windowStart,
    today,
    selected,
    appointments,
    onSelect,
}: {
    windowStart: string
    today: string
    selected: string
    /** Null while they are not known. */
    appointments: Appointment[] | null
    onSelect: (date: string) => void
}) {
    const selectedDay = useRef<HTMLButtonElement>(null)
    const movedByKey = useRef(false)

    // Turning the page replaces every button, so focus follows the selected day instead of falling to the page.
    useEffect(() => {
        if (!movedByKey.current) return
        movedByKey.current = false
        selectedDay.current?.focus()
    }, [selected])

    const onKeyDown = (event: KeyboardEvent) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return
        const next = moveByKey(selected, event.key)
        if (next === null) return
        event.preventDefault()
        if (next === selected) return
        movedByKey.current = true
        onSelect(next)
    }

    const days = windowDates(windowStart)
    return (
        <>
            <p id={HELP_ID} className="sr-only">
                화살표 키로 날짜를 옮기고, Page Up과 Page Down으로 6주씩 넘겨요.
            </p>
            <table
                role="grid"
                aria-label={`${dateLabel(days[0])}부터 ${dateLabel(days[days.length - 1])}까지 PT 일정`}
                aria-describedby={HELP_ID}
                aria-busy={appointments === null}
                className="w-full table-fixed"
                onKeyDown={onKeyDown}
            >
                <thead>
                    <tr>
                        {WEEKDAYS.map((day) => (
                            <th key={day} scope="col" abbr={`${day}요일`} className="py-1 text-center text-caption font-medium text-ink-2">
                                {day}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {Array.from({ length: days.length / 7 }, (_, week) => days.slice(week * 7, week * 7 + 7)).map((week) => (
                        <tr key={week[0]}>
                            {week.map((date) => (
                                <td key={date} role="gridcell" className="p-0.5">
                                    <DayButton
                                        ref={date === selected ? selectedDay : undefined}
                                        date={date}
                                        first={date === days[0]}
                                        today={today}
                                        selected={date === selected}
                                        onDay={appointments && appointmentsOn(appointments, date)}
                                        onSelect={onSelect}
                                    />
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </>
    )
}

function DayButton({
    ref,
    date,
    first,
    today,
    selected,
    onDay,
    onSelect,
}: {
    ref?: Ref<HTMLButtonElement>
    date: string
    first: boolean
    today: string
    selected: boolean
    onDay: Appointment[] | null
    onSelect: (date: string) => void
}) {
    const [, month, day] = date.split("-").map(Number)
    const confirmed = countOf(onDay ?? [], "CONFIRMED")
    const pending = countOf(onDay ?? [], "PENDING")
    return (
        <button
            ref={ref}
            type="button"
            data-date={date}
            tabIndex={selected ? 0 : -1}
            aria-pressed={selected}
            aria-current={date === today ? "date" : undefined}
            aria-label={dayName(date, today, onDay)}
            onClick={() => onSelect(date)}
            className={`flex min-h-14 w-full flex-col items-center gap-1 rounded-control border py-1.5 text-body-sm tabular-nums hover:bg-surface ${
                selected ? "border-brand bg-tint font-bold" : "border-transparent"
            } ${date < today ? "text-ink-2" : "text-ink"}`}
        >
            <span aria-hidden className={date === today ? "font-bold underline underline-offset-4" : undefined}>
                {first || day === 1 ? `${month}/${day}` : day}
            </span>
            {/* Filled and hollow, so the two states do not depend on colour. */}
            <span aria-hidden className="flex min-h-2 items-center gap-1">
                {confirmed > 0 && <ConfirmedMark />}
                {pending > 0 && <PendingMark />}
            </span>
        </button>
    )
}

export const ConfirmedMark = () => <span aria-hidden className="inline-block size-2 rounded-full bg-brand" />
export const PendingMark = () => <span aria-hidden className="inline-block size-2 rounded-full border-2 border-brand" />
