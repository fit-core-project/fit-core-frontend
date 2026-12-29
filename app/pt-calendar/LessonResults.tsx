"use client"

import { useEffect, useRef, useState } from "react"
import { confirmCopy, describeWrite } from "@/app/pt-sessions/ptSessionText"
import type { LessonOutcome } from "@/app/pt-sessions/ptSessionContract"
import { SummaryGate, usePtSession } from "@/app/pt-sessions/PtSummary"
import type { DeskGroup, DeskLesson } from "@/app/trainer/desk/deskApi"
import { ConfirmSheet } from "@/app/trainer/shared"
import { Button, Notice, Section } from "@/components/ui"
import { dateLabel, timeLabel } from "./calendar"

const SHOWN = 5

type Picked = { lesson: DeskLesson; outcome: LessonOutcome }
type Outcome = { tone: "info" | "danger"; text: string }

/**
 * Lessons of all members that ended without a result. One at a time and each confirmed: nothing is completed in bulk. The
 * writing itself is the lesson store of the member's own panel, so a lost answer is asked about again and never sent twice.
 *
 * Keep it mounted while `group` is unknown (a hidden tab, a failed read): the lesson being settled may hold a request that
 * was not answered yet, and it stays on screen, without a name, until that is known.
 */
export function LessonResults({ group, labels, onChanged }: { group: DeskGroup | null; labels: ReadonlyMap<string, string>; onChanged: () => void }) {
    const [all, setAll] = useState(false)
    const [picked, setPicked] = useState<Picked | null>(null)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const items = group?.items ?? []
    const shown = all ? items : items.slice(0, SHOWN)
    const rows = picked && !shown.some(({ id }) => id === picked.lesson.id) ? [picked.lesson, ...shown] : shown
    if (rows.length === 0 && !outcome) return null

    const finish = (result: Outcome | null) => {
        setPicked(null)
        setOutcome(result)
        if (result) onChanged()
    }

    return (
        <Section title={group && group.count > 0 ? `결과 미입력 ${group.count}건` : "수업 결과"}>
            {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
            {rows.length > 0 && (
                <ul aria-label="결과를 넣을 수업" className="flex flex-col divide-y divide-hairline rounded-panel border border-hairline bg-ground px-4">
                    {rows.map((lesson) => {
                        const name = labels.get(lesson.linkId) ?? "회원"
                        const label = `${name}, ${dateLabel(lesson.date)} ${timeLabel(lesson)}`
                        const active = picked?.lesson.id === lesson.id
                        const pick = (next: LessonOutcome) => {
                            setOutcome(null)
                            setPicked({ lesson, outcome: next })
                        }
                        return (
                            <li key={lesson.id} className="flex flex-col gap-2 py-3">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                    <div className="min-w-0 flex-1 basis-40">
                                        <p className="text-body font-bold break-words text-ink">{name}</p>
                                        <p className="text-body-sm text-ink-2 tabular-nums">
                                            {dateLabel(lesson.date)} {timeLabel(lesson)}
                                        </p>
                                    </div>
                                    <div className="flex gap-2">
                                        <Button disabled={picked !== null} aria-label={`${label} 불참으로 기록`} onClick={() => pick("NO_SHOW")}>
                                            불참
                                        </Button>
                                        <Button variant="primary" disabled={picked !== null} aria-label={`${label} 완료로 기록`} onClick={() => pick("COMPLETED")}>
                                            완료
                                        </Button>
                                    </div>
                                </div>
                                {active && <Settle key={`${lesson.id}:${picked.outcome}`} picked={picked} name={name} onFinish={finish} />}
                            </li>
                        )
                    })}
                </ul>
            )}
            {!all && items.length > SHOWN && (
                <Button variant="ghost" block onClick={() => setAll(true)}>
                    결과 미입력 {items.length}건 모두 보기
                </Button>
            )}
            {all && group && group.count > items.length && (
                <p className="text-caption text-ink-2 tabular-nums">
                    전체 {group.count}건 중 최근 {items.length}건이에요. 처리하면 이전 수업이 이어서 보여요.
                </p>
            )}
        </Section>
    )
}

/** Reads the member's count, asks, and stays until the server has answered. */
function Settle({ picked: { lesson, outcome }, name, onFinish }: { picked: Picked; name: string; onFinish: (outcome: Outcome | null) => void }) {
    const { store, state } = usePtSession(lesson.linkId, "TRAINER")
    const asked = useRef(false)
    const { summary, confirm, busy, unresolved, notice } = state
    const appointment = summary?.unprocessed.find(({ id }) => id === lesson.id)

    useEffect(() => {
        // Leaving the tab closes the question together with the figures it was based on. Coming back asks it again.
        if (!summary) asked.current = false
        if (asked.current || !appointment || busy || unresolved || notice) return
        asked.current = true
        store.ask({ kind: "OUTCOME", appointment, outcome })
    }, [store, summary, appointment, outcome, busy, unresolved, notice])

    // Only once the store has nothing left to ask or to find out.
    const settled = notice !== null && !busy && !unresolved && !confirm
    const latest = useRef(onFinish)
    useEffect(() => {
        latest.current = onFinish
    }, [onFinish])
    useEffect(() => {
        if (settled && notice) latest.current(notice.tone === "info" ? { tone: "info", text: `${name} 님 ${notice.text}` } : notice)
    }, [settled, notice, name])

    const copy = confirm && confirmCopy(confirm)
    return (
        <div className="flex flex-col gap-2">
            <ConfirmSheet
                open={confirm !== null}
                title={copy?.title ?? ""}
                description={copy ? `${name} · ${copy.description}` : ""}
                confirmLabel={copy?.confirmLabel ?? ""}
                danger={copy?.danger}
                busy={busy}
                error={confirm?.error}
                onConfirm={() => void store.confirm()}
                onClose={() => {
                    if (busy) return
                    store.cancel()
                    onFinish(null)
                }}
            >
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
                    {copy?.notes.map((note) => (
                        <li key={note}>{note}</li>
                    ))}
                </ul>
            </ConfirmSheet>
            {unresolved ? (
                <Notice tone="danger" title={`확인할 요청: ${describeWrite(unresolved)}`}>
                    <p>{notice?.text ?? "앞서 보낸 요청의 결과를 아직 확인하지 못했어요."}</p>
                    <p className="mt-1">같은 요청을 다시 보내 결과를 확인해요. 두 번 처리되지 않아요.</p>
                    <Button className="mt-2" loading={busy} onClick={() => void store.resolve()}>
                        같은 요청으로 결과 확인
                    </Button>
                </Notice>
            ) : (
                <>
                    <SummaryGate state={state} reload={store.reload}>
                        {() =>
                            appointment || settled ? null : (
                                <Notice>
                                    <p>이미 결과를 넣었거나, 이 회원의 최근 20건보다 오래된 수업이에요. 최근 수업부터 결과를 넣어 주세요.</p>
                                    <Button className="mt-2" onClick={() => onFinish(null)}>
                                        닫기
                                    </Button>
                                </Notice>
                            )
                        }
                    </SummaryGate>
                    {!busy && !summary && (
                        <Button variant="ghost" className="self-start" onClick={() => onFinish(null)}>
                            결과 넣기 취소
                        </Button>
                    )}
                </>
            )}
        </div>
    )
}
