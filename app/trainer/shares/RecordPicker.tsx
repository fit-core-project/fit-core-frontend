"use client"

import { useEffect, useState } from "react"
import { Layers } from "lucide-react"
import { Button, Notice, Skeleton, Surface, TextField, ToggleChip } from "@/components/ui"
import dietApiClient from "@/lib/api/diet/dietApiClient"
import routineApiClient from "@/lib/api/routine/routineApiClient"
import workoutApiClient from "@/lib/api/workout/workoutApiClient"
import { getKstToday, toYmd } from "@/utils/date"
import { mealLabel } from "@/utils/displayLabels"
import { weekUntil, type BundleRequest } from "./shareBundle"
import type { ShareItemType } from "./sharesApi"
import { dayText, ITEM_LABEL } from "./shareText"

type OwnRecord = { id: string; title: string; meta: string }
type RecordPage = { records: OwnRecord[]; last: boolean }

const PAGE_SIZE = 10
const TYPES: ShareItemType[] = ["WORKOUT", "ROUTINE", "DIET"]

/** The member's own records from the existing APIs. Titles here are for the member only and are never shared. */
async function loadRecords(type: ShareItemType, page: number, date: string): Promise<RecordPage> {
    if (type === "DIET") {
        const day = await dietApiClient.getSummary(date)
        return {
            last: true,
            records: day.items.map((item) => ({
                id: item.id,
                title: item.foodName,
                meta: `${mealLabel(item.mealType)} · ${item.kcal}kcal`,
            })),
        }
    }
    if (type === "ROUTINE") {
        const found = await routineApiClient.getMyFinals(page, PAGE_SIZE)
        return {
            last: found.last,
            records: found.content.map((item) => ({
                id: item.routineFinalId,
                title: item.finalRoutinePayload?.summaryTitle || "저장한 루틴",
                meta: `운동 ${item.finalRoutinePayload?.routineBlocks?.length ?? 0}개`,
            })),
        }
    }
    const found = await workoutApiClient.getRecent(page, PAGE_SIZE)
    return {
        last: found.last,
        records: found.content.map((item) => ({
            id: item.id,
            title: dayText(toYmd(item.workoutDate)) ?? "운동 기록",
            meta: `${item.sets.length}세트`,
        })),
    }
}

type RecordPickerProps = {
    /** `${itemType}:${itemId}` of everything already shared on this link. */
    shared: ReadonlySet<string>
    pendingId: string | null
    onPick: (itemType: ShareItemType, itemId: string) => void
    onPickBundle: (request: BundleRequest) => void
}

/** "12월 22일~12월 28일 식단": one confirmation for a week of meals. */
function WeekButton({ date, onPickBundle }: { date: string; onPickBundle: RecordPickerProps["onPickBundle"] }) {
    const week = weekUntil(date)
    const title = `${dayText(week.from)}~${dayText(week.to)} 식단`
    return (
        <Button icon={<Layers className="size-4" aria-hidden />} onClick={() => onPickBundle({ itemType: "DIET", title, ...week })}>
            {title} 한 번에 확인
        </Button>
    )
}

export default function RecordPicker({ shared, pendingId, onPick, onPickBundle }: RecordPickerProps) {
    const [type, setType] = useState<ShareItemType>("WORKOUT")
    const [date, setDate] = useState(getKstToday)

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="기록 종류">
                {TYPES.map((item) => (
                    <ToggleChip key={item} pressed={type === item} onClick={() => setType(item)}>
                        {ITEM_LABEL[item]}
                    </ToggleChip>
                ))}
            </div>
            {type === "DIET" && (
                <TextField
                    label="식단 날짜"
                    type="date"
                    value={date}
                    max={getKstToday()}
                    onChange={(event) => event.target.value && setDate(event.target.value)}
                />
            )}
            {type === "DIET" && <WeekButton date={date} onPickBundle={onPickBundle} />}
            <RecordList
                key={type === "DIET" ? `DIET:${date}` : type}
                type={type}
                date={date}
                shared={shared}
                pendingId={pendingId}
                onPick={onPick}
                onPickBundle={onPickBundle}
            />
        </div>
    )
}

function RecordList({ type, date, shared, pendingId, onPick, onPickBundle }: RecordPickerProps & { type: ShareItemType; date: string }) {
    const [records, setRecords] = useState<OwnRecord[]>([])
    const [page, setPage] = useState(0)
    const [last, setLast] = useState(true)
    const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        let cancelled = false
        loadRecords(type, page, date)
            .then((found) => {
                if (cancelled) return
                setRecords((current) => (page === 0 ? found.records : [...current, ...found.records]))
                setLast(found.last)
                setStatus("ready")
            })
            .catch(() => {
                if (!cancelled) setStatus("error")
            })
        return () => {
            cancelled = true
        }
    }, [type, page, date, attempt])

    const open = records.filter((record) => !shared.has(`${type}:${record.id}`))
    const bundleTitle = type === "DIET" ? `${dayText(date)} 식단` : `최근 ${ITEM_LABEL[type]}`

    return (
        <div className="flex flex-col gap-2" aria-busy={status === "loading" || undefined}>
            {status === "ready" && open.length > 1 && (
                <Button
                    icon={<Layers className="size-4" aria-hidden />}
                    onClick={() => onPickBundle({ itemType: type, title: `${bundleTitle} ${open.length}개`, itemIds: open.map((record) => record.id) })}
                >
                    {bundleTitle} {open.length}개 한 번에 확인
                </Button>
            )}
            <ul className="flex flex-col gap-2">
                {records.map((record) => {
                    const isShared = shared.has(`${type}:${record.id}`)
                    return (
                        <li key={record.id}>
                            <Surface className="flex items-center gap-3">
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-body font-bold text-ink">{record.title}</span>
                                    <span className="block text-body-sm text-ink-2 tabular-nums">{record.meta}</span>
                                </span>
                                <Button
                                    disabled={isShared || pendingId !== null}
                                    loading={pendingId === record.id}
                                    aria-label={isShared ? `${record.title} 공유 중` : `${record.title} 미리보기`}
                                    onClick={() => onPick(type, record.id)}
                                >
                                    {isShared ? "공유 중" : "미리보기"}
                                </Button>
                            </Surface>
                        </li>
                    )
                })}
            </ul>
            {status === "loading" && <Skeleton className="h-20 rounded-panel" />}
            {status === "error" && (
                <Notice tone="danger" title="기록을 불러오지 못했어요">
                    <Button
                        className="mt-2"
                        onClick={() => {
                            setStatus("loading")
                            setAttempt((n) => n + 1)
                        }}
                    >
                        다시 불러오기
                    </Button>
                </Notice>
            )}
            {status === "ready" && records.length === 0 && (
                <Surface tone="sunken">
                    <p className="text-body-sm text-ink-2">
                        {type === "DIET" ? "이 날짜에 식단 기록이 없어요. 날짜를 바꿔 보세요." : `아직 ${ITEM_LABEL[type]}이 없어요.`}
                    </p>
                </Surface>
            )}
            {status === "ready" && !last && (
                <Button
                    onClick={() => {
                        setStatus("loading")
                        setPage((n) => n + 1)
                    }}
                >
                    이전 기록 더 보기
                </Button>
            )}
        </div>
    )
}
