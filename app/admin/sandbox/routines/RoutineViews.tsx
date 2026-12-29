"use client"

import { useCallback, useEffect, useRef, type ReactNode } from "react"
import { ChevronRight } from "lucide-react"
import { formatKstDate } from "@/app/trainer/format"
import { ResourceView } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { LineBadge, Notice, Route, Sheet, Surface, Tag } from "@/components/ui"
import type { RoutineBlock, RoutineDraft } from "@/types/routine"
import { fallbackReasonLabel, routineOriginLabel } from "@/utils/displayLabels"
import { lineForRoutine, type RouteLine } from "@/utils/routeLine"
import { loadSavedOne, type SavedRoutine, type Session } from "./routinesApi"
import { describeBlock } from "./routinesModel"

const lineOf = (blocks: RoutineBlock[]): RouteLine => lineForRoutine(null, blocks.flatMap((block) => block.primaryMuscles ?? []))

function Warnings({ warnings }: { warnings: string[] }) {
    if (warnings.length === 0) return null
    return (
        <Notice tone="danger" title="운동할 때 주의하세요">
            <ul>
                {warnings.map((warning, index) => (
                    <li key={index}>{warning}</li>
                ))}
            </ul>
        </Notice>
    )
}

function Blocks({ blocks }: { blocks: RoutineBlock[] }) {
    return (
        <Route
            line={lineOf(blocks)}
            label="운동 순서"
            stations={blocks.map((block, index) => ({
                key: String(index),
                title: block.exerciseName,
                meta: describeBlock(block).map((line) => (
                    <span key={line} className="block">
                        {line}
                    </span>
                )),
                content: typeof block.exerciseRationale === "string" && block.exerciseRationale !== "" && (
                    <p className="text-body-sm text-ink-2">{block.exerciseRationale}</p>
                ),
            }))}
        />
    )
}

/** Takes focus when it arrives, because it appears below the button that asked for it. Mount one per draft. */
export function DraftCard({ draft, children }: { draft: RoutineDraft; children: ReactNode }) {
    const heading = useRef<HTMLHeadingElement>(null)
    useEffect(() => heading.current?.focus(), [])

    return (
        <Surface className="flex flex-col gap-4">
            <div>
                <div className="flex flex-wrap items-center gap-1.5">
                    <LineBadge line={lineOf(draft.routineBlocks)} />
                    <Tag>{routineOriginLabel({ isFallback: draft.isFallback })}</Tag>
                    {draft.totalEstimatedTime > 0 && <Tag className="tabular-nums">{draft.totalEstimatedTime}분</Tag>}
                </div>
                <h2 ref={heading} tabIndex={-1} className="mt-2 text-title-sm font-bold text-ink outline-none">
                    {draft.summaryTitle}
                </h2>
            </div>
            {draft.isFallback && (
                <Notice title={fallbackReasonLabel(draft.statusReasonCode) ?? "기본 규칙으로 만든 루틴이에요"}>AI가 아니라 서버의 기본 규칙으로 만들었어요.</Notice>
            )}
            <Warnings warnings={draft.warnings} />
            {draft.rationaleSummary.length > 0 && (
                <ul className="flex flex-col gap-1.5 text-body-sm text-ink-2">
                    {draft.rationaleSummary.map((line, index) => (
                        <li key={index}>{line}</li>
                    ))}
                </ul>
            )}
            <Blocks blocks={draft.routineBlocks} />
            {children}
        </Surface>
    )
}

const dateLabel = (workoutDate: string | null): string => (workoutDate ? formatKstDate(`${workoutDate}T00:00:00+09:00`) : "날짜 없음")

export function SavedList({ items, onOpen }: { items: SavedRoutine[]; onOpen: (finalId: string) => void }) {
    return (
        <ul className="divide-y divide-hairline border-y border-hairline">
            {items.map((item) => (
                <li key={item.finalId}>
                    <button
                        type="button"
                        onClick={() => onOpen(item.finalId)}
                        className="flex min-h-14 w-full items-center justify-between gap-3 py-3 text-left hover:bg-surface"
                    >
                        <span className="min-w-0">
                            <span className="block text-body font-bold text-ink [overflow-wrap:anywhere]">{item.title}</span>
                            <span className="block text-body-sm tabular-nums text-ink-2">
                                {dateLabel(item.workoutDate)} · 운동 {item.blocks.length}개
                            </span>
                        </span>
                        <ChevronRight className="size-5 text-ink-3" aria-hidden />
                    </button>
                </li>
            ))}
        </ul>
    )
}

/** What the server has now, read again on every opening instead of taken from the list or the draft. Mount one per routine. */
export function SavedSheet({ session, finalId, onClose }: { session: Session; finalId: string; onClose: () => void }) {
    const load = useCallback(() => loadSavedOne(session, finalId), [session, finalId])
    const saved = useAccountResource(session.id, load)

    return (
        <Sheet open onClose={onClose} title="저장한 루틴" description="열 때마다 서버에서 새로 불러와요.">
            <ResourceView resource={saved} errorTitle="저장한 루틴을 불러오지 못했어요">
                {(routine) => (
                    <div className="flex flex-col gap-4">
                        <div>
                            <p className="text-title-sm font-bold text-ink">{routine.title}</p>
                            <p className="text-body-sm tabular-nums text-ink-2">
                                {[dateLabel(routine.workoutDate), `운동 ${routine.blocks.length}개`, routine.minutes && `${routine.minutes}분`]
                                    .filter(Boolean)
                                    .join(" · ")}
                            </p>
                        </div>
                        {routine.fallback && <Tag className="self-start">{routineOriginLabel({ isFallback: true })}</Tag>}
                        <Warnings warnings={routine.warnings} />
                        <Blocks blocks={routine.blocks} />
                    </div>
                )}
            </ResourceView>
        </Sheet>
    )
}
