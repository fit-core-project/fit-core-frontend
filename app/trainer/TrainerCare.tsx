"use client"

import { useMemo } from "react"
import { kstClock } from "@/app/pt-calendar/calendar"
import { isPtCalendarEnabled, PT_CALENDAR_PATH } from "@/app/pt-calendar/flag"
import { LessonResults } from "@/app/pt-calendar/LessonResults"
import { isPtSessionsAvailable } from "@/app/pt-sessions/ptSessionApi"
import { ButtonLink, EmptyState, Section, Skeleton, Tag } from "@/components/ui"
import { labelsOf } from "./desk/deskModel"
import { useDesk } from "./desk/useDesk"
import type { CareRoster } from "./members/careApi"
import { MEMBERS_PATH } from "./members/membersModel"
import { byPriority, CARE_FILTERS, lessonsToday, matchesCare, matchesName, SLOT_STATUS_LABEL, weekdayLabel } from "./members/rosterModel"
import { CareLink, CareNotice, CareRow, CareTiles, RosterList, RosterSearch } from "./members/RosterParts"
import { useRosterView } from "./members/rosterMemory"
import { useCareRoster } from "./members/useCareRoster"
import { RefreshButton } from "./shared"

/** The start screen is for a look at today. Everybody, and what is done to a link, is on the member list. */
const SHOWN = 10

/** The first thing a trainer sees: today's lessons of all members, then the members who need a look. */
export function TrainerCare({ accountId, onForbidden }: { accountId: string; onForbidden: () => void }) {
    const care = useCareRoster(accountId, onForbidden)
    const { view, change, onOpen } = useRosterView("home", care.data !== null)
    const pt = isPtCalendarEnabled()

    return (
        <div className="page-stack">
            {pt && !care.error && (
                <Section
                    title="오늘 수업"
                    action={
                        <ButtonLink href={PT_CALENDAR_PATH} variant="ghost" className="-mr-2">
                            일정 관리
                        </ButtonLink>
                    }
                >
                    {care.data ? <TodayLessons roster={care.data} onOpen={onOpen} /> : <Skeleton className="h-20 w-full" />}
                </Section>
            )}
            {isPtSessionsAvailable() && <MissingResults accountId={accountId} onChanged={care.reload} />}

            <Section title="회원 살펴보기" action={<RefreshButton resource={care} label="회원 요약" />}>
                <CareNotice care={care}>
                    <ButtonLink href={MEMBERS_PATH} variant="secondary">
                        회원 목록 열기
                    </ButtonLink>
                </CareNotice>
                {care.data ? (
                    <HomeRoster roster={care.data} view={view} change={change} onOpen={onOpen} />
                ) : (
                    care.loading && (
                        <div className="flex flex-col gap-2" aria-busy="true">
                            <span className="sr-only">불러오는 중…</span>
                            <Skeleton className="h-16 w-full" />
                            <Skeleton className="h-40 w-full" />
                        </div>
                    )
                )}
            </Section>
        </div>
    )
}

/**
 * Lessons of any day that still need a result. It asks on its own and says nothing when it cannot: today's lessons and the
 * members do not depend on it, and the calendar shows the error.
 */
function MissingResults({ accountId, onChanged }: { accountId: string; onChanged: () => void }) {
    const today = kstClock().date
    const { data, reload } = useDesk(accountId, today, today)
    const labels = useMemo(() => labelsOf(data?.members ?? []), [data])
    return (
        <LessonResults
            group={data?.ptEnabled ? data.missingOutcomes : null}
            labels={labels}
            onChanged={() => {
                reload()
                onChanged()
            }}
        />
    )
}

export function TodayLessons({ roster, onOpen }: { roster: CareRoster; onOpen: (id: string) => void }) {
    const lessons = lessonsToday(roster)
    const count = (status: "CONFIRMED" | "PENDING") => lessons.filter(({ slot }) => slot.status === status).length
    const day = weekdayLabel(roster.today, roster.today)
    if (lessons.length === 0) {
        return <p className="rounded-control bg-surface px-4 py-3 text-body-sm text-ink-2">{day}에는 확정되거나 수락을 기다리는 수업이 없어요.</p>
    }
    return (
        <>
            <p className="text-body-sm text-ink-2 tabular-nums">
                {day} · 확정 {count("CONFIRMED")}건 · 수락 대기 {count("PENDING")}건
            </p>
            <ol aria-label="오늘 수업" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {lessons.map(({ member, slot }) => (
                    <li
                        key={`${member.linkId} ${slot.startTime} ${slot.endTime} ${slot.status}`}
                        className="relative flex items-center gap-3 rounded-control border border-hairline bg-ground py-3 pr-3 pl-4 hover:border-rail"
                    >
                        <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm font-bold text-ink tabular-nums">
                                {slot.startTime}~{slot.endTime}
                                <Tag className={slot.status === "CONFIRMED" ? "bg-tint! text-brand!" : undefined}>{SLOT_STATUS_LABEL[slot.status]}</Tag>
                            </p>
                            <p className="mt-0.5 truncate text-body text-ink">{member.name}</p>
                        </div>
                        <CareLink id={`lesson-${slot.startTime}-${member.linkId}`} linkId={member.linkId} name={`${slot.startTime} ${member.name}`} onOpen={onOpen} />
                    </li>
                ))}
            </ol>
        </>
    )
}

type View = Pick<ReturnType<typeof useRosterView>, "view" | "change" | "onOpen">

function HomeRoster({ roster, view, change, onOpen }: View & { roster: CareRoster }) {
    const { members, today } = roster
    if (members.length === 0) {
        return (
            <EmptyState
                title="연결된 회원이 없어요"
                body="초대 링크를 보내 회원이 연결되면 여기에서 바로 살펴볼 수 있어요."
                action={
                    <ButtonLink href={MEMBERS_PATH} variant="primary">
                        회원 초대하기
                    </ButtonLink>
                }
            />
        )
    }
    const filters = CARE_FILTERS.filter((filter) => filter !== "TODAY" || isPtCalendarEnabled())
    const care = filters.includes(view.care) ? view.care : "ALL"
    const matching = members.filter((member) => matchesCare(member, care) && matchesName(member.name, view.query)).sort(byPriority)
    // A search or a filter is a question, so its answer is complete.
    const shown = care === "ALL" && view.query.trim() === "" ? matching.slice(0, SHOWN) : matching
    return (
        <>
            <CareTiles
                counts={filters.map((filter) => [filter, members.filter((member) => matchesCare(member, filter)).length] as const)}
                selected={care}
                onSelect={(next) => change({ care: next })}
            />
            <RosterSearch value={view.query} onChange={(query) => change({ query })} />
            <p role="status" className="text-caption text-ink-2 tabular-nums">
                {shown.length < matching.length ? `${matching.length}명 중 ${shown.length}명` : `${matching.length}명`} · 확인할 점이 있는 회원부터 보여요
            </p>
            {shown.length === 0 ? (
                <EmptyState title="조건에 맞는 회원이 없어요" body="검색어를 바꾸거나 위에서 활성 회원을 눌러 보세요." />
            ) : (
                <RosterList aria-label="활성 회원">
                    {shown.map((member) => (
                        <CareRow key={member.linkId} linkId={member.linkId} name={member.name} care={member} today={today} onOpen={onOpen} />
                    ))}
                </RosterList>
            )}
            {shown.length < matching.length && (
                <ButtonLink href={MEMBERS_PATH} variant="secondary" block>
                    활성 회원 {matching.length}명 모두 보기
                </ButtonLink>
            )}
        </>
    )
}
