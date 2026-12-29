"use client"

import { useId, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { isPtSessionsAvailable } from "@/app/pt-sessions/ptSessionApi"
import type { DeskLesson, DeskOverview } from "@/app/trainer/desk/deskApi"
import { deskErrorMessage, groupCount, labelsOf, lessonsOn, lessonStatus } from "@/app/trainer/desk/deskModel"
import { useDesk } from "@/app/trainer/desk/useDesk"
import { searchable } from "@/app/trainer/members/membersModel"
import { RefreshButton } from "@/app/trainer/shared"
import { Button, cx, Notice, Section, Skeleton, TextField } from "@/components/ui"
import { addDays, dateLabel, kstClock, mondayOf, timeLabel, WEEKDAYS } from "./calendar"
import { LessonResults } from "./LessonResults"

const shortDate = (date: string): string => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`

/**
 * One week of all members: names, times and states, and nothing else about anybody. `onPick` opens that member's own
 * calendar, where lessons are moved and cancelled.
 *
 * `covered` hides it and keeps it mounted, because a lesson result may still wait for its answer.
 */
export function ScheduleBoard({
    accountId,
    covered,
    revision,
    onPick,
    onChanged,
}: {
    accountId: string
    covered: boolean
    /** Changes when a lesson was changed elsewhere on the page. The week is then read again. */
    revision: number
    onPick: (linkId: string) => void
    onChanged: () => void
}) {
    const [monday, setMonday] = useState(() => mondayOf(kstClock().date))
    const [query, setQuery] = useState("")
    const desk = useDesk(accountId, monday, addDays(monday, 6), revision)
    const { data, error } = desk
    const thisWeek = mondayOf(kstClock().date)
    const labels = useMemo(() => labelsOf(data?.members ?? []), [data])

    // An older server, or lessons switched off: the calendar of each member below says what there is to say.
    if (error === "unsupported" || (data && !data.ptEnabled)) return null

    return (
        <div hidden={covered} className={covered ? undefined : "page-stack"}>
            {isPtSessionsAvailable() && (
                <LessonResults
                    group={data?.missingOutcomes ?? null}
                    labels={labels}
                    onChanged={() => {
                        desk.reload()
                        onChanged()
                    }}
                />
            )}
            <Section title="전체 일정" action={<RefreshButton resource={desk} label="전체 일정" />}>
                <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" aria-label="이전 주" className="size-11 px-0" onClick={() => setMonday(addDays(monday, -7))}>
                        <ChevronLeft className="size-5" aria-hidden />
                    </Button>
                    <p aria-live="polite" className="min-w-28 text-center text-body font-bold text-ink tabular-nums">
                        {shortDate(monday)} ~ {shortDate(addDays(monday, 6))}
                    </p>
                    <Button variant="secondary" aria-label="다음 주" className="size-11 px-0" onClick={() => setMonday(addDays(monday, 7))}>
                        <ChevronRight className="size-5" aria-hidden />
                    </Button>
                    {monday !== thisWeek && (
                        <Button variant="ghost" onClick={() => setMonday(thisWeek)}>
                            이번 주
                        </Button>
                    )}
                    {data && (
                        <p className="ml-auto text-body-sm text-ink-2 tabular-nums">
                            수락 대기 {groupCount(data.pendingProposals)} · 결과 미입력 {groupCount(data.missingOutcomes)}
                        </p>
                    )}
                </div>
                {error ? (
                    <Notice tone="danger" title="전체 일정을 불러오지 못했어요">
                        <p>{deskErrorMessage(error)}</p>
                        <Button className="mt-2" onClick={desk.reload}>
                            전체 일정 다시 불러오기
                        </Button>
                    </Notice>
                ) : data ? (
                    <Week data={data} monday={monday} labels={labels} query={query} onQuery={setQuery} onPick={onPick} />
                ) : (
                    <Skeleton className="h-60 w-full" />
                )}
            </Section>
        </div>
    )
}

function Week({
    data,
    monday,
    labels,
    query,
    onQuery,
    onPick,
}: {
    data: DeskOverview
    monday: string
    labels: ReadonlyMap<string, string>
    query: string
    onQuery: (query: string) => void
    onPick: (linkId: string) => void
}) {
    const needle = searchable(query)
    const matching = data.lessons.filter(({ linkId }) => searchable(labels.get(linkId) ?? "").includes(needle))
    const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index))
    return (
        <>
            {data.members.length > 5 && (
                <div className="sm:max-w-md">
                    <TextField
                        type="search"
                        label="일정에서 회원 찾기"
                        value={query}
                        onChange={(event) => onQuery(event.target.value)}
                        maxLength={100}
                        autoComplete="off"
                        enterKeyHint="search"
                    />
                </div>
            )}
            <p role="status" className="text-body-sm text-ink-2 tabular-nums">
                {matching.length === 0 ? (needle ? "이 주에는 찾는 회원의 수업이 없어요." : "이 주에는 잡힌 수업이 없어요.") : `수업 ${matching.length}건`}
            </p>
            {/* On a phone a list of the days that have lessons, on a wide screen the whole week side by side. */}
            <ol aria-label="요일별 수업" className="flex flex-col gap-4 lg:grid lg:grid-cols-7 lg:gap-2">
                {days.map((date, index) => {
                    const lessons = lessonsOn(matching, date)
                    const today = date === data.today
                    return (
                        <li key={date} className={cx("min-w-0 flex-col gap-2", lessons.length === 0 && !today ? "hidden lg:flex" : "flex")}>
                            <h3
                                aria-label={`${dateLabel(date)}${today ? ", 오늘" : ""}`}
                                className={cx("flex items-baseline gap-1.5 border-b pb-1.5 text-body-sm font-bold text-ink tabular-nums", today ? "border-brand" : "border-hairline")}
                            >
                                {WEEKDAYS[index]} {shortDate(date)}
                                {today && <span className="text-caption text-brand">오늘</span>}
                            </h3>
                            {lessons.length === 0 ? (
                                <p className="text-caption text-ink-2">수업 없음</p>
                            ) : (
                                <ul className="flex flex-col gap-1.5">
                                    {lessons.map((lesson) => (
                                        <LessonCard key={lesson.id} lesson={lesson} name={labels.get(lesson.linkId) ?? "회원"} onPick={onPick} />
                                    ))}
                                </ul>
                            )}
                        </li>
                    )
                })}
            </ol>
        </>
    )
}

function LessonCard({ lesson, name, onPick }: { lesson: DeskLesson; name: string; onPick: (linkId: string) => void }) {
    const id = useId()
    const state = lessonStatus(lesson)
    return (
        <li>
            <button
                type="button"
                id={id}
                aria-label={`${name}, ${dateLabel(lesson.date)} ${timeLabel(lesson)}, ${state}, 회원 일정 열기`}
                onClick={() => onPick(lesson.linkId)}
                className={cx(
                    "flex min-h-14 w-full min-w-0 items-center gap-x-3 rounded-control border px-3 py-2 text-left tabular-nums hover:border-brand lg:flex-col lg:items-start lg:gap-0.5",
                    state === "확정" ? "border-transparent bg-tint" : "border-dashed border-rail bg-ground",
                )}
            >
                <span className="shrink-0 text-body-sm font-bold text-ink">{timeLabel(lesson)}</span>
                <span className="min-w-0 flex-1 text-body-sm break-words text-ink lg:flex-none">{name}</span>
                <span className="shrink-0 text-caption text-ink-2">{state}</span>
            </button>
        </li>
    )
}
