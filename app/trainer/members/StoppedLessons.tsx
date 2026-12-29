"use client"

import { useRef, useState } from "react"
import { newRequestId } from "@/app/coaching/coachingLogic"
import { dateLabel, timeLabel } from "@/app/pt-calendar/calendar"
import { classifyPtError, isOutcomeUnknown, loadErrorMessage } from "@/app/pt-calendar/errors"
import { isPtSessionsAvailable } from "@/app/pt-sessions/ptSessionApi"
import type { LessonOutcome } from "@/app/pt-sessions/ptSessionContract"
import { Button, Notice, Section } from "@/components/ui"
import { ConfirmSheet } from "../shared"
import type { AccountResource } from "../useAccountResource"
import settlementApi, { type Settlement, type SettlementWrite, type StoppedLesson } from "./settlementApi"
import { type Outcome, OutcomeNotice } from "./useMembershipAction"

type Picked = { settlement: Settlement; lesson: StoppedLesson; write: SettlementWrite }

const STATE_LABEL: Record<Settlement["state"], string> = { PAUSED: "비활성", ENDED: "연결 끝남" }

const RECORDED_AS: Record<LessonOutcome, string> = { COMPLETED: "완료로", NO_SHOW: "불참으로" }

function effect(outcome: LessonOutcome, remaining: number | null): string {
    if (outcome === "NO_SHOW") return "남은 횟수는 차감하지 않아요."
    return remaining === null ? "등록된 횟수가 없어 차감 없이 기록만 남아요." : `남은 ${remaining}회에서 1회 차감해요.`
}

/**
 * Lessons that took place before a member was paused or left, and still have no result. Nothing is shown while there are
 * none, and an older server without this says nothing either. `names` is the member list: what it does not name stays unnamed.
 * The page owns `settlements` (settlementApi.listOpen), because ending a link there adds to them.
 */
export function StoppedLessons({
    accountId,
    settlements,
    names,
}: {
    accountId: string
    settlements: AccountResource<Settlement[]>
    names: ReadonlyMap<string, string>
}) {
    const [picked, setPicked] = useState<Picked | null>(null)
    const [busy, setBusy] = useState(false)
    const running = useRef(false)
    const [error, setError] = useState<string | null>(null)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const nameOf = (settlement: Settlement) => names.get(settlement.applicationId) ?? "연결이 끝난 회원"

    const close = () => {
        if (busy) return
        setPicked(null)
        setError(null)
        // It may have been recorded although its answer was lost.
        if (error) settlements.reload()
    }

    const confirm = async () => {
        if (!picked || running.current) return
        running.current = true
        setBusy(true)
        setError(null)
        try {
            const updated = await settlementApi.record(accountId, picked.write)
            settlements.mutate((rows) => rows.map((row) => (row.linkId === updated.linkId ? updated : row)).filter(({ unprocessedCount }) => unprocessedCount > 0))
            setOutcome({ tone: "info", text: `${nameOf(picked.settlement)}, ${dateLabel(picked.lesson.date)} 수업을 ${RECORDED_AS[picked.write.body.outcome]} 기록했어요.` })
            setPicked(null)
        } catch (cause) {
            const kind = classifyPtError(cause)
            if (isOutcomeUnknown(kind) || kind === "busy" || kind === "rateLimited") {
                // The question stays open with the same request, so pressing again finds out and never records twice.
                setError(isOutcomeUnknown(kind) ? "응답을 확인하지 못했어요. 다시 눌러도 두 번 기록되지 않아요." : loadErrorMessage(kind))
            } else {
                setPicked(null)
                setOutcome({
                    tone: "danger",
                    text: kind === "conflict" || kind === "notFound" ? "그 사이 상태가 바뀌어 기록하지 않았어요. 아래 목록을 다시 확인해 주세요." : loadErrorMessage(kind),
                })
                settlements.reload()
            }
        }
        running.current = false
        setBusy(false)
    }

    const pick = (settlement: Settlement, lesson: StoppedLesson, result: LessonOutcome) => {
        setOutcome(null)
        setPicked({
            settlement,
            lesson,
            write: {
                linkId: settlement.linkId,
                appointmentId: lesson.id,
                body: { version: settlement.version, requestId: newRequestId(), appointmentVersion: lesson.version, outcome: result },
            },
        })
    }

    const rows = settlements.data ?? []
    const total = rows.reduce((sum, { unprocessedCount }) => sum + unprocessedCount, 0)
    if (!isPtSessionsAvailable()) return null
    if (settlements.error && settlements.error !== "notFound" && settlements.data === null) {
        return (
            <Notice>
                <p>연결이 끝난 회원의 남은 수업 결과를 확인하지 못했어요.</p>
                <Button className="mt-2" onClick={settlements.reload}>
                    다시 확인
                </Button>
            </Notice>
        )
    }
    if (rows.length === 0 && !outcome) return null

    return (
        <Section title={total > 0 ? `끝난 연결의 결과 미입력 ${total}건` : "끝난 연결의 수업 결과"}>
            <ConfirmSheet
                open={picked !== null}
                title={picked?.write.body.outcome === "NO_SHOW" ? "회원 불참으로 기록할까요?" : "수업을 완료로 기록할까요?"}
                description={picked ? `${nameOf(picked.settlement)} · ${dateLabel(picked.lesson.date)} ${timeLabel(picked.lesson)}` : ""}
                confirmLabel={picked?.write.body.outcome === "NO_SHOW" ? "불참으로 기록하기" : "완료로 기록하기"}
                danger={picked?.write.body.outcome === "NO_SHOW"}
                busy={busy}
                error={error}
                onConfirm={() => void confirm()}
                onClose={close}
            >
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
                    <li>{picked ? effect(picked.write.body.outcome, picked.settlement.remaining) : ""}</li>
                    <li>끝난 연결의 결과는 나중에 고칠 수 없어요.</li>
                </ul>
            </ConfirmSheet>
            <OutcomeNotice outcome={outcome} />
            {rows.length > 0 && <p className="text-body-sm text-ink-2">연결이 끝나거나 비활성이 되기 전에 마친 수업이에요. 결과는 한 번만 넣을 수 있어요.</p>}
            {rows.map((settlement) => {
                const { linkId, state, remaining, unprocessed, unprocessedCount } = settlement
                const name = nameOf(settlement)
                return (
                    <div key={linkId} className="rounded-panel border border-hairline bg-ground px-4">
                        <h3 className="border-b border-hairline py-3 text-body font-bold break-words text-ink">
                            {name}
                            <span className="ml-2 text-body-sm font-medium text-ink-2 tabular-nums">
                                {STATE_LABEL[state]} · 남은 횟수 {remaining === null ? "미등록" : `${remaining}회`}
                            </span>
                        </h3>
                        <ul aria-label={`${name}, 결과를 넣을 수업`} className="flex flex-col divide-y divide-hairline">
                            {unprocessed.map((lesson) => {
                                const label = `${name}, ${dateLabel(lesson.date)} ${timeLabel(lesson)}`
                                return (
                                    <li key={lesson.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                                        <p className="min-w-0 flex-1 basis-40 text-body-sm text-ink tabular-nums">
                                            {dateLabel(lesson.date)} {timeLabel(lesson)}
                                        </p>
                                        <div className="flex gap-2">
                                            <Button disabled={busy} aria-label={`${label} 불참으로 기록`} onClick={() => pick(settlement, lesson, "NO_SHOW")}>
                                                불참
                                            </Button>
                                            {/* Nothing can be registered on a stopped link, so without sessions left only a no-show works. */}
                                            <Button
                                                variant="primary"
                                                disabled={busy || remaining === 0}
                                                aria-label={`${label} 완료로 기록`}
                                                onClick={() => pick(settlement, lesson, "COMPLETED")}
                                            >
                                                완료
                                            </Button>
                                        </div>
                                    </li>
                                )
                            })}
                        </ul>
                        {(remaining === 0 || unprocessedCount > unprocessed.length) && (
                            <p className="border-t border-hairline py-3 text-caption text-ink-2 tabular-nums">
                                {remaining === 0 && "남은 횟수가 없어 완료로는 기록할 수 없어요. "}
                                {unprocessedCount > unprocessed.length && `전체 ${unprocessedCount}건 중 최근 ${unprocessed.length}건이에요. 처리하면 이전 수업이 이어서 보여요.`}
                            </p>
                        )}
                    </div>
                )
            })}
        </Section>
    )
}
