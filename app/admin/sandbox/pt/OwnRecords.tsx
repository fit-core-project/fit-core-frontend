"use client"

import { useMemo, useState } from "react"
import { kstClock } from "@/app/pt-calendar/calendar"
import { ResourceView } from "@/app/trainer/shared"
import { ITEM_LABEL } from "@/app/trainer/shares/shareText"
import { Button, Surface, TextField, ToggleChip } from "@/components/ui"
import type { PtApi } from "./api"
import type { RecordRef } from "./parse"
import { useServerState } from "./resource"

type Kind = "WORKOUT" | "DIET"

interface PickProps {
    api: PtApi
    /** `${itemType}:${itemId}` of everything already shared on this link. */
    shared: ReadonlySet<string>
    locked: boolean
    /** A new number reads the records again and keeps the chosen kind, day and page. */
    round: number
    onPick: (record: RecordRef) => void
}

/** The member's own workouts and meals. Picking one only opens its preview. */
export function OwnRecords({ round, ...props }: PickProps) {
    const [kind, setKind] = useState<Kind>("WORKOUT")
    const [date, setDate] = useState(() => kstClock().date)
    const [page, setPage] = useState(0)

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="기록 종류">
                {(["WORKOUT", "DIET"] as const).map((item) => (
                    <ToggleChip key={item} pressed={kind === item} onClick={() => setKind(item)}>
                        {ITEM_LABEL[item]}
                    </ToggleChip>
                ))}
            </div>
            {kind === "DIET" && (
                <TextField
                    label="식단 날짜"
                    type="date"
                    value={date}
                    max={kstClock().date}
                    onChange={(event) => event.target.value && setDate(event.target.value)}
                />
            )}
            {kind === "DIET" ? (
                <RecordList {...props} key={`${round}:${date}`} kind="DIET" date={date} page={0} />
            ) : (
                <RecordList {...props} key={`${round}:${page}`} kind="WORKOUT" date={date} page={page} onPage={setPage} />
            )}
        </div>
    )
}

/** One day of meals or one page of workouts. Mount with a key per day and page. */
function RecordList({
    api,
    kind,
    date,
    page,
    shared,
    locked,
    onPick,
    onPage,
}: Omit<PickProps, "round"> & { kind: Kind; date: string; page: number; onPage?: (page: number) => void }) {
    const load = useMemo(
        () => () => (kind === "DIET" ? api.diet(date) : api.workouts(page)),
        [api, kind, date, page],
    )
    const own = useServerState(kind, load)

    return (
        <ResourceView resource={own} errorTitle="내 기록을 불러오지 못했어요">
            {({ records, last }) => (
                <>
                    {records.length === 0 && (
                        <Surface tone="sunken">
                            <p className="text-body-sm text-ink-2">
                                {kind === "DIET"
                                    ? "이 날짜에 식단 기록이 없어요. 날짜를 바꾸거나 이 테스트 회원으로 식단을 먼저 기록해 주세요."
                                    : "운동 기록이 없어요. 이 테스트 회원으로 운동을 먼저 기록해 주세요."}
                            </p>
                        </Surface>
                    )}
                    <ul className="flex flex-col gap-2">
                        {records.map(({ id, title, meta }) => {
                            const isShared = shared.has(`${kind}:${id}`)
                            return (
                                <li key={id}>
                                    <Surface className="flex items-center gap-3">
                                        <span className="min-w-0 flex-1">
                                            <span className="block text-body font-bold break-words text-ink">{title}</span>
                                            <span className="block text-body-sm text-ink-2 tabular-nums">{meta}</span>
                                        </span>
                                        <Button
                                            disabled={isShared || locked}
                                            aria-label={`${title} ${isShared ? "공유 중" : "미리보기"}`}
                                            onClick={() => onPick({ itemType: kind, itemId: id })}
                                        >
                                            {isShared ? "공유 중" : "미리보기"}
                                        </Button>
                                    </Surface>
                                </li>
                            )
                        })}
                    </ul>
                    {onPage && (page > 0 || !last) && (
                        <div className="grid grid-cols-2 gap-2">
                            <Button disabled={page === 0} onClick={() => onPage(page - 1)}>
                                최근 기록
                            </Button>
                            <Button disabled={last} onClick={() => onPage(page + 1)}>
                                이전 기록
                            </Button>
                        </div>
                    )}
                </>
            )}
        </ResourceView>
    )
}
