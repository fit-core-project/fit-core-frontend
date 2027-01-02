"use client"

import { type ReactNode, useCallback, useEffect, useMemo } from "react"
import { isPtCalendarEnabled, PT_CALENDAR_PATH } from "@/app/pt-calendar/flag"
import { Button, ButtonLink, EmptyState, Notice, Section, Skeleton, Surface, Tag, ToggleChip } from "@/components/ui"
import { trainerErrorMessage } from "../../errors"
import { HELP_PATH, isHelpEnabled } from "../../help/helpRoutes"
import { type NavEntry, ScreenHeader } from "../../ScreenHeader"
import { useLiveRead } from "../../weight/useLiveRead"
import { weightErrorText, WEIGHT_PATH } from "../../weight/weightModel"
import { MEMBERS_PATH } from "../membersModel"
import { BodyTrend, DataTable, TrendBars } from "./CareCharts"
import { readCare } from "./careApi"
import { type Care, CARE_DAYS, type CareMember, type CareSlot } from "./careContract"
import { attentionTexts, type CareView, dayLabel, kcalText, minutesText, proteinText, recentParts, slotLabel, totalsOf, trendOf, careHref, withLink } from "./careModel"
import { DayRecords } from "./DayRecords"
import { keepPlace, useKeptPlace } from "./keptPlace"

/** As often as an open shared record is checked elsewhere. Nothing tells an open page that sharing ended. */
export const RECHECK_MS = 15_000

/** Carry only the opaque link, date, range and selected filter into a return trip. */
const withView = (path: string, view: CareView) => {
    const query = careHref(view).split("?")[1]
    return query ? `${path}?${query}` : path
}

const SHARES_PATH = "/trainer/shares"

type Props = {
    accountId: string
    linkId: string
    view: CareView
    onView: (change: Partial<CareView>) => void
    onForbidden: () => void
}

/** Mount with a key per link: nothing of one member may show under another's name. */
export function MemberCare({ accountId, linkId, view, onView, onForbidden }: Props) {
    const { days } = view
    const load = useCallback(() => readCare(accountId, linkId, days), [accountId, linkId, days])
    const live = useLiveRead(load, RECHECK_MS)
    const { status, error, data: care } = live
    useKeptPlace(linkId, status === "ready")

    // What a member does not share comes back empty, so a refusal is about the trainer's own role.
    const forbidden = error === "forbidden"
    useEffect(() => {
        if (forbidden) onForbidden()
    }, [forbidden, onForbidden])

    if (error === "notFound" || error === "badRequest") {
        return (
            <Untitled linkId={linkId}>
                <EmptyState
                    title="지금은 이 회원을 볼 수 없어요"
                    body="연결이 끝났거나 주소가 바뀌었을 수 있어요."
                    action={
                        <div className="flex flex-wrap justify-center gap-2">
                            <Button onClick={live.reload}>다시 확인</Button>
                            <ButtonLink href={MEMBERS_PATH} variant="primary">
                                회원 목록 보기
                            </ButtonLink>
                        </div>
                    }
                />
            </Untitled>
        )
    }
    if (error && !forbidden) {
        return (
            <Untitled linkId={linkId}>
                <Notice tone="danger" title="회원 기록을 불러오지 못했어요">
                    <p>{error === "conflict" ? weightErrorText(error) : trainerErrorMessage("load", error)}</p>
                    <Button className="mt-2" onClick={live.reload}>
                        다시 불러오기
                    </Button>
                </Notice>
            </Untitled>
        )
    }
    if (!care) {
        return (
            <Untitled linkId={linkId}>
                <div className="flex flex-col gap-3" aria-busy="true">
                    <span className="sr-only">회원 기록을 불러오는 중…</span>
                    <Skeleton className="h-28 rounded-panel" />
                    <Skeleton className="h-16 rounded-panel" />
                    <Skeleton className="h-72 rounded-panel" />
                </div>
            </Untitled>
        )
    }

    const { member } = care
    const waiting = care.days !== days
    return (
        <div className="page-stack">
            <MemberHeader member={member} today={care.today} view={view} />
            {member.sharing && (
                <nav className="flex items-center gap-1 border-y border-hairline lg:hidden" aria-label="회원 기록 바로가기">
                    {(["workout", "diet"] as const).map((show) => (
                        <button
                            key={show}
                            type="button"
                            className="min-h-11 flex-1 rounded-lg text-body-sm font-semibold text-brand hover:bg-tint"
                            onClick={() => {
                                onView({ show, date: null })
                                document.getElementById("care-days")?.scrollIntoView?.({ block: "start" })
                            }}
                        >
                            {show === "workout" ? "최근 운동" : "최근 식단"}
                        </button>
                    ))}
                    <button
                        type="button"
                        className="min-h-11 flex-1 rounded-lg text-body-sm font-semibold text-brand hover:bg-tint"
                        onClick={() => document.getElementById("care-summary")?.scrollIntoView?.({ block: "start" })}
                    >
                        요약과 추세
                    </button>
                </nav>
            )}
            {isPtCalendarEnabled() && <PtStatus member={member} today={care.today} view={view} />}
            <div id="care-days" className="flex scroll-mt-20 flex-wrap items-center gap-2">
                <div role="group" aria-label="기간" className="flex gap-2">
                    {CARE_DAYS.map((option) => (
                        <ToggleChip key={option} pressed={option === days} onClick={() => onView({ days: option })}>
                            {option}일
                        </ToggleChip>
                    ))}
                </div>
                <p role="status" className="text-body-sm text-ink-2">
                    {waiting ? `최근 ${days}일 기록을 불러오는 중…` : ""}
                </p>
            </div>
            <div className="page-grid" aria-busy={waiting || undefined}>
                <DayRecords care={care} view={view} onView={onView} />
                <div id="care-summary" className="page-stack scroll-mt-20">
                    {member.sharing && <PeriodSummary care={care} />}
                    <Targets care={care} />
                    <Body care={care} />
                </div>
            </div>
        </div>
    )
}

/** Back to the same member in the list. */
const toList = (linkId: string | null): NavEntry => ({ href: linkId === null ? MEMBERS_PATH : withLink(MEMBERS_PATH, linkId), label: "회원 목록" })

/** While there is nobody to name. */
export function Untitled({ linkId, children }: { linkId: string | null; children: ReactNode }) {
    return (
        <>
            <ScreenHeader title="회원 기록" back={toList(linkId)} />
            {children}
        </>
    )
}

function MemberHeader({ member, today, view }: { member: CareMember; today: string; view: CareView }) {
    const { linkId, name } = member
    const attention = attentionTexts(member, isPtCalendarEnabled())
    const recent = recentParts(member, today)
    const tools = [
        { path: WEIGHT_PATH, label: "무게 처방" },
        { path: SHARES_PATH, label: "기록 공유" },
        ...(isHelpEnabled() ? [{ path: HELP_PATH, label: "코치 AI 비서" }] : []),
    ]
    return (
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
            <div className="flex min-w-0 flex-col gap-1.5">
                <ScreenHeader title={name} back={toList(linkId)} className="" />
                {recent.length > 0 && <p className="text-body-sm text-ink-2 tabular-nums">최근 7일 공유 · {recent.join(" · ")}</p>}
                {attention.length > 0 && (
                    <ul aria-label="확인할 내용" className="mt-1 flex flex-wrap gap-2">
                        {attention.map((text) => (
                            <li key={text}>
                                <Tag className="bg-tint font-bold text-ink tabular-nums">{text}</Tag>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
            <nav aria-label={`${name} 회원의 다른 화면`} className="flex flex-wrap gap-2">
                {tools.map(({ path, label }) => (
                    <ButtonLink key={path} href={withView(path, view)} prefetch={false} onClick={() => keepPlace(linkId)}>
                        {label}
                    </ButtonLink>
                ))}
            </nav>
        </div>
    )
}

const SLOT_LABEL: Record<CareSlot["status"], string> = { CONFIRMED: "확정", PENDING: "수락 대기" }

/** Confirmed and waiting lessons never share a line: one of them may still be declined. */
function PtStatus({ member: { linkId, pt }, today, view }: { member: CareMember; today: string; view: CareView }) {
    const { remaining, completed, nextConfirmed, nextPending, pendingCount } = pt
    const figures: [label: string, value: string, detail?: string][] = [
        ["잔여", remaining === null ? "미등록" : `${remaining}회`],
        ["완료", completed === null ? "기록 없음" : `${completed}회`],
        ["다음 확정", nextConfirmed ? slotLabel(nextConfirmed, today) : "없음"],
        ["수락 대기", pendingCount > 0 ? `${pendingCount}건` : nextPending ? "있음" : "없음", nextPending ? slotLabel(nextPending, today) : undefined],
    ]
    return (
        <Section
            title="PT 수업"
            action={
                <ButtonLink href={withView(PT_CALENDAR_PATH, view)} prefetch={false} variant="ghost" className="-mr-2" onClick={() => keepPlace(linkId)}>
                    PT 캘린더 열기
                </ButtonLink>
            }
        >
            <Surface className="flex flex-col gap-4">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-[repeat(4,auto)] sm:justify-start sm:gap-x-12">
                    {figures.map(([label, value, detail]) => (
                        <div key={label} className="min-w-0">
                            <dt className="text-caption text-ink-2">{label}</dt>
                            <dd className="mt-0.5 text-body font-bold text-ink tabular-nums">
                                {value}
                                {detail && <span className="block text-body-sm font-medium">{detail}</span>}
                            </dd>
                        </div>
                    ))}
                </dl>
                {pt.today.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline pt-4 text-body-sm text-ink">
                        <h3 className="font-bold">오늘 수업</h3>
                        <ul className="flex flex-wrap gap-x-4 gap-y-2">
                            {pt.today.map((slot) => (
                                <li key={`${slot.date}${slot.startTime}${slot.status}`} className="flex items-center gap-2 tabular-nums">
                                    {slot.startTime}~{slot.endTime} <Tag>{SLOT_LABEL[slot.status]}</Tag>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </Surface>
        </Section>
    )
}

function Figures({ items }: { items: [label: string, value: string][] }) {
    return (
        <dl className="grid grid-cols-3 gap-3">
            {items.map(([label, value]) => (
                <div key={label} className="min-w-0">
                    <dt className="text-caption text-ink-2">{label}</dt>
                    <dd className="mt-0.5 text-body font-bold text-ink tabular-nums">{value}</dd>
                </div>
            ))}
        </dl>
    )
}

function PeriodSummary({ care }: { care: Care }) {
    const { days, today } = care
    const { totals, trend } = useMemo(() => ({ totals: totalsOf(care), trend: trendOf(care) }), [care])
    if (totals.workoutDays === 0 && totals.dietDays === 0) return null
    return (
        <Section title={`최근 ${days}일 요약`}>
            <Surface className="flex flex-col gap-5">
                {totals.workoutDays > 0 && (
                    <>
                        <Figures
                            items={[
                                ["공유된 운동", `${totals.workoutDays}일`],
                                ["세트", `${totals.sets}세트`],
                                ["운동 시간", totals.minutes === null ? "미기록" : minutesText(totals.minutes)],
                            ]}
                        />
                        <TrendBars trend={trend} metric="sets" today={today} />
                        <p className="text-caption text-ink-2">
                            워밍업으로 표시된 세트는 뺐어요.{totals.minutes !== null && totals.untimed > 0 && ` 시간이 없는 운동 ${totals.untimed}건은 시간 합계에 없어요.`}
                        </p>
                    </>
                )}
                {totals.workoutDays > 0 && totals.dietDays > 0 && <hr className="border-hairline" />}
                {totals.dietDays > 0 && (
                    <>
                        <Figures
                            items={[
                                ["공유된 식단", `${totals.dietDays}일`],
                                ["하루 평균 열량", totals.kcal === null ? "미기록" : kcalText(totals.kcal)],
                                ["하루 평균 단백질", totals.proteinG === null ? "미기록" : `${Number(totals.proteinG.toFixed(1))}g`],
                            ]}
                        />
                        <TrendBars trend={trend} metric="kcal" today={today} />
                        <TrendBars trend={trend} metric="proteinG" today={today} />
                        <p className="text-caption text-ink-2">회원이 공유한 음식만, 공유된 날끼리 평균 낸 값이에요. 실제로 먹은 양과 다를 수 있어요.</p>
                    </>
                )}
                <DataTable
                    caption={`최근 ${days}일 공유 기록`}
                    columns={["날짜", "세트", "열량", "단백질"]}
                    rows={trend
                        .filter(({ sets, kcal, proteinG }) => sets !== null || kcal !== null || proteinG !== null)
                        .reverse()
                        .map(({ date, sets, kcal, proteinG }) => ({
                            key: date,
                            cells: [
                                dayLabel(date, today),
                                sets === null ? "-" : `${sets}`,
                                kcal === null ? "-" : kcalText(kcal),
                                proteinG === null ? "-" : `${Number(proteinG.toFixed(1))}g`,
                            ],
                        }))}
                />
            </Surface>
        </Section>
    )
}

/** Set beside the shared totals, never against them: those are not everything the member ate. */
function Targets({ care: { member, targets } }: { care: Care }) {
    const set = targets && (targets.kcal !== null || targets.proteinG !== null) ? targets : null
    return (
        <Section title="식단 목표">
            {set ? (
                <Surface>
                    <p className="text-body font-bold text-ink tabular-nums">
                        {[set.kcal === null ? null : `하루 ${kcalText(set.kcal)}`, set.proteinG === null ? null : proteinText(set.proteinG)]
                            .filter(Boolean)
                            .join(" · ")}
                    </p>
                </Surface>
            ) : (
                <p className="text-body-sm text-ink-2">
                    {member.targetsAllowed ? "지금 볼 수 있는 목표가 없어요." : "회원이 목표 보기를 따로 허용하면 여기에 보여요."}
                </p>
            )}
        </Section>
    )
}

function Body({ care: { member, body, days, today } }: { care: Care }) {
    return (
        <Section title="신체 변화">
            {body.length > 0 ? (
                <Surface>
                    <BodyTrend body={body} today={today} />
                </Surface>
            ) : (
                <p className="text-body-sm text-ink-2">
                    {member.bodyAllowed ? `최근 ${days}일에 볼 수 있는 신체 기록이 없어요.` : "회원이 신체 기록 보기를 따로 허용하면 여기에 보여요."}
                </p>
            )}
        </Section>
    )
}
