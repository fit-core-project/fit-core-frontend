"use client"

import { useEffect, useState } from "react"
import dietApiClient from "@/lib/api/diet/dietApiClient"
import type { DietLogResponse } from "@/types/project"
import { addDays, koreanDay } from "@/utils/date"
import { mealsOf } from "@/utils/dietRepeat"
import { mealLabel } from "@/utils/displayLabels"
import { Button, EmptyState, Notice, Sheet, Skeleton, ToggleChip } from "@/components/ui"

const LOOK_BACK_DAYS = 14
const DAYS_SHOWN = 6

type Load<T> = { status: "loading" } | { status: "error" } | { status: "ready"; data: T }

const dayLabel = (day: string, today: string) => (day === today ? "오늘" : day === addDays(today, -1) ? "어제" : koreanDay(day))

/** Picks foods from an earlier day. Nothing is saved here: they go to the review list first. */
export default function RepeatMealSheet({ today, onClose, onPick }: { today: string; onClose: () => void; onPick: (logs: DietLogResponse[]) => void }) {
    const [days, setDays] = useState<Load<string[]>>({ status: "loading" })
    const [day, setDay] = useState<string | null>(null)
    const [records, setRecords] = useState<Load<DietLogResponse[]>>({ status: "loading" })
    const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        let alive = true
        dietApiClient
            .getDailySummary(addDays(today, -LOOK_BACK_DAYS), today)
            .then((rows) => {
                if (!alive) return
                const recent = (rows ?? []).filter((row) => row.count > 0).map((row) => row.date).sort().reverse().slice(0, DAYS_SHOWN)
                setDays({ status: "ready", data: recent })
                // Repeating a meal mostly means yesterday's; today's is only the first choice when it is the only one.
                setDay((prev) => prev ?? recent.find((date) => date !== today) ?? recent[0] ?? null)
            })
            .catch(() => alive && setDays({ status: "error" }))
        return () => {
            alive = false
        }
    }, [today, attempt])

    useEffect(() => {
        if (!day) return
        let alive = true
        dietApiClient
            .getSummary(day)
            .then((summary) => {
                if (!Array.isArray(summary?.items)) throw new Error("[Runtime Guard] diet summary has no items")
                if (alive) setRecords({ status: "ready", data: summary.items })
            })
            .catch(() => alive && setRecords({ status: "error" }))
        return () => {
            alive = false
        }
    }, [day, attempt])

    const retry = () => {
        setDays((prev) => (prev.status === "error" ? { status: "loading" } : prev))
        setRecords({ status: "loading" })
        setAttempt((n) => n + 1)
    }

    const chooseDay = (next: string) => {
        if (next === day) return
        setDay(next)
        setPicked(new Set())
        setRecords({ status: "loading" })
    }

    const toggle = (ids: string[], on: boolean) =>
        setPicked((prev) => {
            const next = new Set(prev)
            for (const id of ids) {
                if (on) next.add(id)
                else next.delete(id)
            }
            return next
        })

    const chosen = records.status === "ready" ? records.data.filter((log) => picked.has(log.id)) : []

    return (
        <Sheet
            open
            onClose={onClose}
            title="지난 식단에서 고르기"
            description="고른 음식은 저장 전 확인 목록에 담겨요. 양과 날짜는 거기서 고칠 수 있어요."
            footer={
                <Button variant="primary" size="lg" block disabled={chosen.length === 0} onClick={() => onPick(chosen)}>
                    {chosen.length > 0 ? `${chosen.length}개 담기` : "음식을 골라 주세요"}
                </Button>
            }
        >
            {days.status === "error" || (day && records.status === "error") ? (
                <Notice tone="danger" title="지난 식단을 불러오지 못했어요">
                    <p>연결을 확인하고 다시 불러와 주세요.</p>
                    <Button className="mt-3" onClick={retry}>
                        다시 불러오기
                    </Button>
                </Notice>
            ) : days.status === "loading" ? (
                <Loading />
            ) : days.data.length === 0 ? (
                <EmptyState className="py-6" title="최근 2주 식단 기록이 없어요" body="먹은 음식을 한 번 저장하면 다음부터 여기서 골라 담을 수 있어요." />
            ) : (
                <div className="flex flex-col gap-5">
                    <div role="group" aria-label="날짜" className="grid grid-cols-3 gap-2">
                        {days.data.map((date) => (
                            <ToggleChip key={date} pressed={date === day} onClick={() => chooseDay(date)}>
                                {dayLabel(date, today)}
                            </ToggleChip>
                        ))}
                    </div>
                    {records.status !== "ready" ? (
                        <Loading />
                    ) : records.data.length === 0 ? (
                        <p className="text-body-sm text-ink-2">이 날짜의 기록이 지워졌어요. 다른 날짜를 골라 주세요.</p>
                    ) : (
                        mealsOf(records.data).map(({ mealType, logs }) => {
                            const ids = logs.map((log) => log.id)
                            const all = ids.every((id) => picked.has(id))
                            const name = mealType ? mealLabel(mealType) : "끼니 없음"
                            return (
                                <section key={name} aria-label={name}>
                                    <div className="flex items-center justify-between gap-3">
                                        <h3 className="text-body-sm font-bold text-ink">{name}</h3>
                                        <Button variant="ghost" className="-mr-3" aria-label={`${name} ${all ? "모두 빼기" : "모두 고르기"}`} onClick={() => toggle(ids, !all)}>
                                            {all ? "모두 빼기" : "모두 고르기"}
                                        </Button>
                                    </div>
                                    <ul className="divide-y divide-hairline border-y border-hairline">
                                        {logs.map((log) => (
                                            <li key={log.id}>
                                                <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                                                    <input
                                                        type="checkbox"
                                                        className="size-5 shrink-0 accent-brand"
                                                        checked={picked.has(log.id)}
                                                        onChange={(event) => toggle([log.id], event.target.checked)}
                                                    />
                                                    <span className="min-w-0 flex-1">
                                                        <span className="block break-words text-body text-ink">{log.foodName}</span>
                                                        {(log.amountRaw || log.amountG != null) && (
                                                            <span className="block text-caption tabular-nums text-ink-2">{log.amountRaw || `${log.amountG}g`}</span>
                                                        )}
                                                    </span>
                                                    <span className="shrink-0 text-body-sm font-bold tabular-nums text-ink">
                                                        {log.kcal.toLocaleString()}
                                                        <span className="ml-0.5 text-caption font-normal text-ink-2">kcal</span>
                                                    </span>
                                                </label>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )
                        })
                    )}
                </div>
            )}
        </Sheet>
    )
}

function Loading() {
    return (
        <div className="flex flex-col gap-3" aria-busy="true">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-28 w-full" />
        </div>
    )
}
