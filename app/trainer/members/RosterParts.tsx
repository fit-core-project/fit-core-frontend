"use client"

import type { ReactNode } from "react"
import { ButtonLink, Button, Notice, Tag, TextField } from "@/components/ui"
import { cx } from "@/components/ui/cx"
import { trainerErrorMessage } from "../errors"
import type { CareMember } from "./careApi"
import { attentionLabels, CARE_FILTER_LABEL, type CareFilter, careHref, NOTHING_SHARED, ptText, recordText } from "./rosterModel"
import type { CareResource } from "./useCareRoster"

/** Counts that are also the filter. Pressing the active one again leads back to everybody. */
export function CareTiles({
    counts,
    selected,
    onSelect,
}: {
    /** In the order they are shown. null: not known. */
    counts: readonly (readonly [CareFilter, number | null])[]
    selected: CareFilter
    onSelect: (filter: CareFilter) => void
}) {
    return (
        <div role="group" aria-label="회원 상태 요약" className={cx("grid gap-2", counts.length === 4 ? "grid-cols-4" : "grid-cols-3")}>
            {counts.map(([filter, count]) => {
                const pressed = filter === selected
                return (
                    <button
                        key={filter}
                        type="button"
                        aria-pressed={pressed}
                        disabled={count === null}
                        onClick={() => onSelect(pressed ? "ALL" : filter)}
                        className={cx(
                            "flex min-h-16 min-w-0 flex-col justify-between gap-1 rounded-control border px-2.5 py-2 text-left transition-[background-color,border-color] duration-150 sm:px-4 sm:py-3",
                            pressed ? "border-brand bg-tint" : "border-transparent bg-surface hover:border-rail",
                        )}
                    >
                        <span className="text-caption leading-tight text-ink-2">{CARE_FILTER_LABEL[filter]}</span>{" "}
                        <span className="text-title-sm font-bold text-ink tabular-nums">{count === null ? "–" : `${count}명`}</span>
                    </button>
                )
            })}
        </div>
    )
}

export function RosterSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    return (
        <div className="sm:max-w-md">
            <TextField
                type="search"
                label="회원 닉네임 검색"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                maxLength={100}
                autoComplete="off"
                enterKeyHint="search"
            />
        </div>
    )
}

/** The list still works without the figures, so this says what is missing and not that everything failed. */
export function CareNotice({ care, children }: { care: CareResource; children?: ReactNode }) {
    if (!care.error) return null
    return (
        <Notice tone="danger" title="회원 요약을 불러오지 못했어요">
            <p>{trainerErrorMessage("load", care.error)}</p>
            <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="secondary" onClick={care.reload}>
                    요약 다시 불러오기
                </Button>
                {children}
            </div>
        </Notice>
    )
}

export const RosterList = ({ children, ...rest }: { children: ReactNode; "aria-label": string }) => (
    <ul className="flex flex-col divide-y divide-hairline rounded-panel border border-hairline bg-ground px-4 sm:px-5" {...rest}>
        {children}
    </ul>
)

/** What the trainer can open for a member. It covers the whole row or card around it, which must be `relative`. */
export function CareLink({
    id,
    linkId,
    name,
    onOpen,
    className,
}: {
    /** Unique on the page. Coming back, focus returns to it. */
    id: string
    linkId: string
    name: string
    onOpen: (id: string) => void
    className?: string
}) {
    return (
        <ButtonLink
            id={id}
            href={careHref(linkId)}
            // One request per member just for being on screen would be for nothing.
            prefetch={false}
            variant="secondary"
            aria-label={`${name}, 기록 보기`}
            onClick={() => onOpen(id)}
            className={cx("shrink-0 whitespace-nowrap after:absolute after:inset-0 after:content-['']", className)}
        >
            기록 보기
        </ButtonLink>
    )
}

/** A line on a phone, a column where there is room. It wraps between its parts and not within a date. */
function Fact({ label, children, className }: { label: string; children: string; className?: string }) {
    return (
        <div className={cx("min-w-0", className)}>
            <dt className="mr-1.5 inline text-caption text-ink-2 @xl:mr-0 @xl:block">{label}</dt>
            <dd className="inline text-ink @xl:block">
                {children.split(" · ").map((part, index) => (
                    <span key={part}>
                        {index > 0 && " · "}
                        <span className="inline-block">{part}</span>
                    </span>
                ))}
            </dd>
        </div>
    )
}

function CareFacts({ member, today }: { member: CareMember; today: string }) {
    const { sharing, lastWorkoutDate, workouts7d, lastDietDate, dietDays7d, pt } = member
    return (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-body-sm tabular-nums @sm:grid-cols-2 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)]">
            {sharing ? (
                <>
                    <Fact label="운동">{recordText(lastWorkoutDate, workouts7d, "회", today)}</Fact>
                    <Fact label="식단">{recordText(lastDietDate, dietDays7d, "일", today)}</Fact>
                </>
            ) : (
                <Fact label="기록" className="@sm:col-span-2">
                    {NOTHING_SHARED}
                </Fact>
            )}
            {pt && (
                <Fact label="PT" className="@sm:col-span-2 @xl:col-span-1">
                    {ptText(pt, today)}
                </Fact>
            )}
        </dl>
    )
}

/**
 * One connected member. The whole row opens their records; anything else, such as ending the link, waits in `manage`.
 * Without `care` the row still leads there, it only has nothing to say yet.
 */
export function CareRow({
    linkId,
    name,
    label = name,
    note,
    care,
    today,
    onOpen,
    manage,
}: {
    linkId: string
    name: string
    /** Tells two members with the same nickname apart for a screen reader. */
    label?: string
    note?: ReactNode
    care?: CareMember
    today?: string
    onOpen: (id: string) => void
    manage?: ReactNode
}) {
    const reasons = care ? attentionLabels(care) : []
    return (
        <li className="@container relative py-3.5">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,2.6fr)_auto] @4xl:gap-x-6 @4xl:gap-y-1">
                <div className={cx("min-w-0", reasons.length === 0 && "@4xl:row-span-2")}>
                    <p className="text-body font-bold break-words text-ink">{name}</p>
                    {note}
                </div>
                <CareLink
                    id={`care-${linkId}`}
                    linkId={linkId}
                    name={label}
                    onOpen={onOpen}
                    className={cx("@4xl:col-start-3 @4xl:row-span-2 @4xl:row-start-1", Boolean(manage) && "mr-18")}
                />
                {reasons.length > 0 && (
                    <ul aria-label="확인할 점" className="col-span-2 flex flex-wrap gap-1.5 @4xl:col-span-1 @4xl:col-start-1">
                        {reasons.map((reason) => (
                            <li key={reason}>
                                <Tag className="bg-tint! text-brand! tabular-nums">{reason}</Tag>
                            </li>
                        ))}
                    </ul>
                )}
                {care && today && (
                    <div className="col-span-2 @4xl:col-span-1 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1">
                        <CareFacts member={care} today={today} />
                    </div>
                )}
            </div>
            {manage && (
                <details>
                    <summary
                        aria-label={`${label}, 더보기`}
                        className="absolute top-3.5 right-0 z-10 flex min-h-11 list-none items-center rounded-control px-3 text-body-sm font-bold text-ink hover:bg-surface [&::-webkit-details-marker]:hidden"
                    >
                        더보기
                    </summary>
                    <div className="relative z-10 mt-3 flex flex-wrap items-center gap-2 rounded-control bg-surface p-3">{manage}</div>
                </details>
            )}
        </li>
    )
}
