"use client"

import { useMemo } from "react"
import { kstClock } from "@/app/pt-calendar/calendar"
import { OutcomeNotice } from "@/app/trainer/members/useMembershipAction"
import { ResourceView } from "@/app/trainer/shared"
import { dayText, ITEM_LABEL } from "@/app/trainer/shares/shareText"
import { Button, Surface, TextField, ToggleChip } from "@/components/ui"
import type { PtApi } from "./api"
import type { RecordPage, RecordRef } from "./parse"
import { KIND_LABEL, placeOf, type RecordBook, type RecordView, type UnsureRecord } from "./recordBook"
import { MealForm, WorkoutForm } from "./RecordForms"
import { useServerState } from "./resource"

interface PickProps {
    api: PtApi
    /** `${itemType}:${itemId}` of everything already shared on this link. */
    shared: ReadonlySet<string>
    locked: boolean
    onPick: (record: RecordRef) => void
}

/** The member's own workouts and meals: written by hand here, and picked for a preview. Neither shares anything. */
export function OwnRecords({ book, onSaving, ...props }: PickProps & { book: RecordBook; onSaving: () => void }) {
    const { view, unsure, writing, saving } = book
    const { kind, date } = view
    const form = { locked: props.locked, saving }
    const beforeSaving =
        <B,>(save: (body: B) => Promise<void>) =>
        (body: B) => {
            onSaving()
            void save(body)
        }

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="기록 종류">
                {(["WORKOUT", "DIET"] as const).map((item) => (
                    <ToggleChip key={item} pressed={kind === item} onClick={() => book.show({ kind: item })}>
                        {ITEM_LABEL[item]}
                    </ToggleChip>
                ))}
            </div>
            {unsure ? (
                <Unsure record={unsure} view={view} onShow={book.show} />
            ) : (
                <>
                    <Button block aria-expanded={writing} disabled={saving} onClick={book.toggleWriting}>
                        {KIND_LABEL[kind]} 직접 기록하기
                    </Button>
                    {writing &&
                        (kind === "DIET" ? (
                            <MealForm
                                {...form}
                                draft={book.meal}
                                onChange={book.setMeal}
                                onSave={beforeSaving(book.saveMeal)}
                            />
                        ) : (
                            <WorkoutForm
                                {...form}
                                api={props.api}
                                draft={book.workout}
                                onChange={book.setWorkout}
                                onSave={beforeSaving(book.saveWorkout)}
                            />
                        ))}
                    <OutcomeNotice outcome={book.outcome} />
                </>
            )}
            {kind === "DIET" && (
                <TextField
                    label="식단 날짜"
                    type="date"
                    value={date}
                    max={kstClock().date}
                    onChange={(event) => event.target.value && book.show({ date: event.target.value })}
                />
            )}
            <RecordList
                {...props}
                key={`${kind}:${book.round}:${kind === "DIET" ? date : view.page}`}
                view={view}
                onPage={(page) => book.show({ page })}
                unsure={unsure}
                onSettle={book.settle}
            />
        </div>
    )
}

/** A meal is only in the list of its own day. A workout is somewhere in the one list of all days. */
const isWhereItBelongs = (record: UnsureRecord, { kind, date }: RecordView) =>
    record.kind === kind && (kind === "WORKOUT" || record.date === date)

function Unsure({
    record,
    view,
    onShow,
}: {
    record: UnsureRecord
    view: RecordView
    onShow: (view: Partial<RecordView>) => void
}) {
    return (
        <>
            <OutcomeNotice outcome={record.notice} />
            {!isWhereItBelongs(record, view) && (
                <Button block onClick={() => onShow(placeOf(record))}>
                    확인할 목록 보기
                </Button>
            )}
        </>
    )
}

/** Shown only next to a list that was read after the uncertain save, so the answer is about what the server has now. */
export function Question({
    record,
    page: { records, last },
    onSettle,
}: {
    record: UnsureRecord
    page: RecordPage
    onSettle: (found: boolean) => void
}) {
    // Workouts come newest first. Until an older day shows up, the record can still be on the next page.
    const complete = last || (records.at(-1)?.date ?? "") < record.date
    return (
        <Surface tone="sunken" className="flex flex-col gap-3">
            <p className="text-body-sm text-ink">
                {complete
                    ? `방금 저장하려던 ‘${record.name}’ 기록이 목록에 있나요? 같은 기록이 전에도 있었다면 개수를 확인해 주세요.`
                    : `${dayText(record.date)} 기록이 더 있을 수 있어요. 아래 ‘이전 기록’도 확인해 주세요.`}
            </p>
            <div className="grid grid-cols-2 gap-2">
                <Button onClick={() => onSettle(true)}>목록에 있어요</Button>
                <Button disabled={!complete} onClick={() => onSettle(false)}>
                    목록에 없어요
                </Button>
            </div>
        </Surface>
    )
}

/** One day of meals or one page of workouts. Mount with a key per kind, reload, day and page. */
function RecordList({
    api,
    view,
    shared,
    locked,
    onPick,
    onPage,
    unsure,
    onSettle,
}: PickProps & {
    view: RecordView
    onPage: (page: number) => void
    unsure: UnsureRecord | null
    onSettle: (found: boolean) => void
}) {
    const { kind, date, page } = view
    const load = useMemo(
        () => () => (kind === "DIET" ? api.diet(date) : api.workouts(page)),
        [api, kind, date, page],
    )
    const own = useServerState(kind, load)

    return (
        <ResourceView resource={own} errorTitle="내 기록을 불러오지 못했어요">
            {(found) => (
                <>
                    {unsure && isWhereItBelongs(unsure, view) && (
                        <Question record={unsure} page={found} onSettle={onSettle} />
                    )}
                    {found.records.length === 0 && (
                        <Surface tone="sunken">
                            <p className="text-body-sm text-ink-2">
                                {kind === "DIET"
                                    ? "이 날짜에 식단 기록이 없어요. 날짜를 바꾸거나 ‘식단 직접 기록하기’로 먼저 저장해 주세요."
                                    : "운동 기록이 없어요. ‘운동 직접 기록하기’로 먼저 저장해 주세요."}
                            </p>
                        </Surface>
                    )}
                    <ul className="flex flex-col gap-2">
                        {found.records.map(({ id, title, meta }) => {
                            const isShared = shared.has(`${kind}:${id}`)
                            const twin = found.records.some((other) => other.id !== id && other.title === title)
                            return (
                                <li key={id}>
                                    <Surface className="flex items-center gap-3">
                                        <span className="min-w-0 flex-1">
                                            <span className="block text-body font-bold break-words text-ink">{title}</span>
                                            <span className="block text-body-sm break-words text-ink-2 tabular-nums">{meta}</span>
                                        </span>
                                        <Button
                                            disabled={isShared || locked}
                                            aria-label={`${twin ? `${title} ${meta}` : title} ${isShared ? "공유 중" : "미리보기"}`}
                                            onClick={() => onPick({ itemType: kind, itemId: id })}
                                        >
                                            {isShared ? "공유 중" : "미리보기"}
                                        </Button>
                                    </Surface>
                                </li>
                            )
                        })}
                    </ul>
                    {kind === "WORKOUT" && (page > 0 || !found.last) && (
                        <div className="grid grid-cols-2 gap-2">
                            <Button disabled={page === 0} onClick={() => onPage(page - 1)}>
                                최근 기록
                            </Button>
                            <Button disabled={found.last} onClick={() => onPage(page + 1)}>
                                이전 기록
                            </Button>
                        </div>
                    )}
                </>
            )}
        </ResourceView>
    )
}
