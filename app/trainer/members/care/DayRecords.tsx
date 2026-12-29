"use client"

import { useEffect, useRef } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button, ButtonLink, cx, EmptyState, Section, Surface, Tag, ToggleChip } from "@/components/ui"
import type { Care, CareDietDay, CareExercise, CareSet, CareWorkout } from "./careContract"
import {
    byMeal,
    type CareDay,
    type CareView,
    commentHref,
    compare,
    dayLabel,
    dayParts,
    daysOf,
    kcalText,
    kindLabel,
    mealName,
    minutesText,
    missedDayText,
    proteinText,
    setText,
    type Show,
    SHOW_LABEL,
    SHOWS,
    unitLabel,
} from "./careModel"
import { keepPlace } from "./keptPlace"

/** Pick a day, read everything shared on it. No dialog, so two days are one press apart. */
export function DayRecords({ care, view, onView }: { care: Care; view: CareView; onView: (change: Partial<CareView>) => void }) {
    const { today, member } = care
    const days = daysOf(care, view.show)
    const found = days.findIndex(({ date }) => date === view.date)
    const index = Math.max(found, 0)
    const day = days.at(index)
    const missed = found === -1 ? missedDayText(view, care) : null

    /** The same day, or the closest earlier one that has this kind of record. */
    const showOnly = (show: Show) =>
        onView({ show, date: view.date && day ? (daysOf(care, show).find(({ date }) => date <= day.date)?.date ?? null) : view.date })

    return (
        <Section
            title="날짜별 기록"
            action={
                <div role="group" aria-label="기록 종류" className="flex gap-2">
                    {SHOWS.map((show) => (
                        <ToggleChip key={show} pressed={show === view.show} onClick={() => showOnly(show)}>
                            {SHOW_LABEL[show]}
                        </ToggleChip>
                    ))}
                </div>
            }
        >
            {!day ? (
                <NothingShared care={care} view={view} />
            ) : (
                <>
                    <DayStrip days={days} selected={day.date} today={today} onPick={(date) => onView({ date })} />
                    {missed && (
                        <p role="status" className="text-body-sm text-ink-2">
                            {missed}
                        </p>
                    )}
                    <Surface className="flex flex-col gap-6">
                        <div className="flex items-center justify-between gap-2">
                            <h3 aria-live="polite" className="min-w-0 text-title-sm font-bold text-ink tabular-nums">
                                {dayLabel(day.date, today)}
                            </h3>
                            <div className="-mr-2 flex shrink-0">
                                <Button
                                    variant="ghost"
                                    aria-label="이전 기록 날짜"
                                    disabled={index === days.length - 1}
                                    onClick={() => onView({ date: days[index + 1].date })}
                                    icon={<ChevronLeft className="size-5" aria-hidden />}
                                />
                                <Button
                                    variant="ghost"
                                    aria-label="다음 기록 날짜"
                                    disabled={index === 0}
                                    onClick={() => onView({ date: days[index - 1].date })}
                                    icon={<ChevronRight className="size-5" aria-hidden />}
                                />
                            </div>
                        </div>
                        {day.workouts.map((workout) => (
                            <WorkoutDetail key={workout.shareId} workout={workout} linkId={member.linkId} today={today} />
                        ))}
                        {day.diet && <DietDetail diet={day.diet} linkId={member.linkId} />}
                    </Surface>
                </>
            )}
        </Section>
    )
}

/** Says what can be seen now. Whether the member keeps other records is not the trainer's to learn here. */
function NothingShared({ care: { days, member, today }, view: { show } }: { care: Care; view: CareView }) {
    if (!member.sharing) {
        return <EmptyState title="지금 볼 수 있는 기록이 없어요" body="회원이 직접 고르고 승인한 기록만 여기에 보여요." />
    }
    const last = [show === "diet" ? null : member.lastWorkoutDate, show === "workout" ? null : member.lastDietDate]
        .filter((date): date is string => date !== null)
        .sort()
        .at(-1)
    return (
        <EmptyState
            title={`최근 ${days}일에 공유된 ${show === "all" ? "기록" : SHOW_LABEL[show]}이 없어요`}
            body={last ? `마지막으로 공유된 날은 ${dayLabel(last, today)}이에요.` : "기간을 바꾸거나 회원이 공유한 뒤 다시 확인해 주세요."}
        />
    )
}

/** Oldest on the left, like the charts and the arrows. `days` itself stays newest first. */
function DayStrip({ days, selected, today, onPick }: { days: CareDay[]; selected: string; today: string; onPick: (date: string) => void }) {
    const strip = useRef<HTMLDivElement>(null)
    const current = useRef<HTMLButtonElement>(null)

    // Only sideways: scrollIntoView could move the page as well.
    useEffect(() => {
        const [box, item] = [strip.current, current.current]
        if (!box || !item) return
        const left = item.offsetLeft - box.offsetLeft
        if (left < box.scrollLeft || left + item.offsetWidth > box.scrollLeft + box.clientWidth) {
            box.scrollLeft = left - (box.clientWidth - item.offsetWidth) / 2
        }
        // The number of days, not the list: that one is new after every check and would undo scrolling by hand.
    }, [selected, days.length])

    return (
        <div ref={strip} role="group" aria-label="기록이 있는 날짜" className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1">
            {[...days].reverse().map((day) => {
                const pressed = day.date === selected
                const parts = dayParts(day)
                const label = dayLabel(day.date, today)
                return (
                    <button
                        key={day.date}
                        ref={pressed ? current : undefined}
                        type="button"
                        aria-pressed={pressed}
                        aria-label={[label, ...parts].join(", ")}
                        onClick={() => onPick(day.date)}
                        className={cx(
                            "flex min-h-16 shrink-0 flex-col items-start justify-center rounded-control border px-3 py-2 text-left transition-[background-color,border-color,color] duration-150",
                            pressed ? "border-transparent bg-brand text-white" : "border-hairline bg-ground text-ink hover:border-brand"
                        )}
                    >
                        <span className="text-body-sm font-bold whitespace-nowrap tabular-nums">
                            {label}
                            {day.date === today && " 오늘"}
                        </span>
                        <span className={cx("text-caption whitespace-nowrap tabular-nums", !pressed && "text-ink-2")}>{parts.join(" · ")}</span>
                    </button>
                )
            })}
        </div>
    )
}

/** Prefetched, unlike the other links here: otherwise the coaching menu would lead back to the first thread that was opened. */
function CommentLink({ linkId, shareId, about }: { linkId: string; shareId: string; about: string }) {
    const href = commentHref(linkId, shareId)
    return (
        href && (
            <ButtonLink href={href} variant="ghost" className="-mr-3 shrink-0" aria-label={`${about}, 코멘트 남기기`} onClick={() => keepPlace(linkId)}>
                코멘트
            </ButtonLink>
        )
    )
}

function WorkoutDetail({ workout, linkId, today }: { workout: CareWorkout; linkId: string; today: string }) {
    const { durationMinutes, exercises, shareId } = workout
    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3">
                <div>
                    <h4 className="text-body font-bold text-ink">운동</h4>
                    <p className="text-body-sm text-ink-2 tabular-nums">
                        {durationMinutes === null ? "시간 미기록" : minutesText(durationMinutes)} · {exercises.length}종목
                    </p>
                </div>
                <CommentLink linkId={linkId} shareId={shareId} about={`${dayLabel(workout.date, today)} 운동`} />
            </div>
            <ul className="flex flex-col gap-3">
                {exercises.map((exercise, index) => (
                    <li key={index}>
                        <ExerciseDetail exercise={exercise} today={today} />
                    </li>
                ))}
            </ul>
        </div>
    )
}

function ExerciseDetail({ exercise, today }: { exercise: CareExercise; today: string }) {
    const { name, unit, sets, previousDate, previousSets } = exercise
    const { top, change, held } = compare(exercise)
    const counted = unitLabel(unit)
    return (
        <div className="flex flex-col gap-3 rounded-control bg-surface p-4">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h5 className="min-w-0 text-body font-bold break-words text-ink">{name}</h5>
                {counted && <Tag className="bg-ground">{counted}</Tag>}
            </div>
            {(top || change) && (
                <p className="flex flex-wrap gap-x-3 text-body-sm text-ink tabular-nums">
                    {top && <span>{top}</span>}
                    {change && <strong className="font-bold">지난번과 비교해 {change}</strong>}
                </p>
            )}
            <div className={cx("grid gap-4", previousSets.length > 0 && "grid-cols-2")}>
                <SetList title="이번" sets={sets} strong />
                {previousSets.length > 0 && <SetList title={previousDate ? dayLabel(previousDate, today) : "지난 기록"} sets={previousSets} />}
            </div>
            {held && <p className="text-caption text-ink-2">{held}</p>}
        </div>
    )
}

function SetList({ title, sets, strong }: { title: string; sets: CareSet[]; strong?: boolean }) {
    return (
        <div className="min-w-0">
            <p className="text-caption font-medium text-ink-2 tabular-nums">{title}</p>
            {sets.length === 0 ? (
                <p className="mt-1 text-body-sm text-ink-2">세트 기록이 없어요</p>
            ) : (
                <ol className="mt-1 flex flex-col gap-1.5 text-body-sm tabular-nums">
                    {sets.map((set, index) => (
                        <li key={index} className="flex flex-wrap gap-x-2">
                            <span className="text-ink-2">{kindLabel(set)}</span>
                            <span className={strong ? "font-bold text-ink" : "text-ink"}>{setText(set)}</span>
                        </li>
                    ))}
                </ol>
            )}
        </div>
    )
}

function DietDetail({ diet, linkId }: { diet: CareDietDay; linkId: string }) {
    return (
        <div className="flex flex-col gap-3">
            <div>
                <h4 className="text-body font-bold text-ink">식단</h4>
                <p className="text-body-sm text-ink tabular-nums">
                    공유된 {diet.items.length}건 합계 <strong className="font-bold">{kcalText(diet.kcal)}</strong> · {proteinText(diet.proteinG)}
                </p>
            </div>
            <ul className="flex flex-col divide-y divide-hairline">
                {byMeal(diet.items).map((food, index) => (
                    <li key={`${food.shareId}:${index}`} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                        <span className="w-14 shrink-0 text-body-sm font-medium text-ink-2">{mealName(food)}</span>
                        <span className="min-w-0 flex-1">
                            <span className="block text-body font-bold break-words text-ink">{food.name}</span>
                            <span className="block text-body-sm text-ink-2 tabular-nums">
                                {kcalText(food.kcal)} · {proteinText(food.proteinG)}
                            </span>
                        </span>
                        <CommentLink linkId={linkId} shareId={food.shareId} about={`${mealName(food)} ${food.name}`} />
                    </li>
                ))}
            </ul>
        </div>
    )
}
