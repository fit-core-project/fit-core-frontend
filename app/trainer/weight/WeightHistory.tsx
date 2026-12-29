"use client"

import { useCallback, useEffect, useId, useState } from "react"
import { Button, EmptyState, Notice, Section, Skeleton, Surface, Tag } from "@/components/ui"
import { RefreshButton } from "../shared"
import { ProgressChart } from "./ProgressChart"
import { useLiveRead } from "./useLiveRead"
import weightApi, { type Feedback, type Prescription } from "./weightApi"
import {
    DECISION_LABEL,
    describeFeedback,
    describePrescription,
    exerciseNames,
    FEEDBACK_LIMIT,
    kstDayLabel,
    newestFirst,
    progressChange,
    progressOf,
    weightErrorText,
} from "./weightModel"

const PAGE = 5

/** What the member recorded, next to what is prescribed now. Mounted only while the member's prescriptions are readable. */
export function WeightHistory({
    accountId,
    linkId,
    prescriptions,
    catalog,
    today,
    onDenied,
}: {
    accountId: string
    linkId: string
    prescriptions: readonly Prescription[]
    catalog: ReadonlyMap<string, string>
    today: string
    onDenied: () => void
}) {
    const load = useCallback(() => weightApi.memberFeedback(accountId, linkId), [accountId, linkId])
    const { status, data, error, reload } = useLiveRead(load)

    // Sharing may have ended a moment ago, so what else is on screen has to be asked for again.
    useEffect(() => {
        if (status === "denied") onDenied()
    }, [status, onDenied])

    return (
        <Section title="처방과 실제 기록" action={<RefreshButton resource={{ loading: status === "loading", reload }} label="실제 기록" />}>
            {status === "loading" ? (
                <Skeleton className="h-40 rounded-panel" />
            ) : status === "ready" ? (
                data.length === 0 ? (
                    <EmptyState title="아직 남긴 기록이 없어요" body="회원이 무게 추천을 쓰고 결과를 남기면 여기에 보여요." />
                ) : (
                    <History rows={data} prescriptions={prescriptions} catalog={catalog} today={today} />
                )
            ) : (
                <Notice tone="danger" title="실제 기록을 볼 수 없어요">
                    <p>{status === "denied" ? "회원이 공유를 껐거나, 아직 열리지 않은 기능일 수 있어요. 처방은 그대로예요." : weightErrorText(error)}</p>
                    <Button className="mt-2" onClick={reload}>
                        다시 불러오기
                    </Button>
                </Notice>
            )}
        </Section>
    )
}

function History({
    rows,
    prescriptions,
    catalog,
    today,
}: {
    rows: readonly Feedback[]
    prescriptions: readonly Prescription[]
    catalog: ReadonlyMap<string, string>
    today: string
}) {
    const selectId = useId()
    const [picked, setPicked] = useState<string | null>(null)
    const [shown, setShown] = useState(PAGE)
    const sorted = newestFirst(rows)
    const ids = [...new Set(sorted.map((row) => row.exerciseId))]
    const names = exerciseNames(ids, catalog)
    // A select only knows text, and one exercise may have no id.
    const keyOf = (id: string | null) => String(ids.indexOf(id))
    const exerciseId = ids.find((id) => keyOf(id) === picked) ?? ids[0]
    const name = names.get(exerciseId) ?? ""
    const own = sorted.filter((row) => row.exerciseId === exerciseId)
    const prescription = prescriptions.find((item) => item.exerciseId === exerciseId)

    return (
        <Surface className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
                <label htmlFor={selectId} className="text-body-sm font-bold text-ink">
                    운동
                </label>
                <select
                    id={selectId}
                    value={keyOf(exerciseId)}
                    onChange={(event) => {
                        setPicked(event.target.value)
                        setShown(PAGE)
                    }}
                    className="min-h-13 w-full min-w-0 rounded-control border border-rail bg-ground px-4 text-body text-ink hover:border-ink-3"
                >
                    {ids.map((id) => (
                        <option key={keyOf(id)} value={keyOf(id)}>
                            {names.get(id)}
                        </option>
                    ))}
                </select>
            </div>

            <CurrentPrescription item={prescription ?? null} today={today} />
            <ProgressSummary rows={own} name={name} />

            <div>
                <h3 className="text-body font-bold text-ink">세트별 결과</h3>
                <ul className="mt-1 flex flex-col divide-y divide-hairline">
                    {own.slice(0, shown).map((row) => (
                        <FeedbackRow key={row.recommendationId} row={row} today={today} />
                    ))}
                </ul>
                {own.length > shown && (
                    <Button block className="mt-2" onClick={() => setShown((count) => count + PAGE * 2)}>
                        이전 결과 더 보기
                    </Button>
                )}
            </div>
            <p className="text-caption text-ink-2 tabular-nums">
                {rows.length >= FEEDBACK_LIMIT
                    ? `모든 운동을 합쳐 최근 ${rows.length}건까지만 보여요. 더 오래된 기록은 빠져 있어요.`
                    : `회원이 남긴 결과 ${rows.length}건 가운데 이 운동은 ${own.length}건이에요.`}{" "}
                추천은 앱이 계산한 무게라서 트레이너 처방과 다를 수 있어요.
            </p>
        </Surface>
    )
}

function CurrentPrescription({ item, today }: { item: Prescription | null; today: string }) {
    const view = item && describePrescription(item, today)
    return (
        <div className="rounded-control bg-surface p-3">
            <p className="text-caption text-ink-2">지금 처방</p>
            {view ? (
                <>
                    <p className="text-body font-bold text-ink tabular-nums">{view.main}</p>
                    {view.details.length > 0 && <p className="text-body-sm text-ink-2 tabular-nums">{view.details.join(" · ")}</p>}
                    <p className="mt-1 text-caption text-ink-2">아래에는 이 처방을 정하기 전 기록도 섞여 있을 수 있어요.</p>
                </>
            ) : (
                <p className="text-body-sm text-ink">이 운동에는 처방이 없어요.</p>
            )}
        </div>
    )
}

export function ProgressSummary({ rows, name }: { rows: readonly Feedback[]; name: string }) {
    const { decisions, failed, formIssue, pain, points, leftOut } = progressOf(rows)
    const change = progressChange(points)
    const last = points.at(-1)
    return (
        <div className="flex flex-col gap-3">
            <dl className="grid grid-cols-3 gap-2 text-center">
                {(["ACCEPTED", "MODIFIED", "REJECTED"] as const).map((decision) => (
                    <div key={decision} className="flex flex-col rounded-control bg-surface px-1 py-2">
                        <dt className="text-caption text-ink-2">{DECISION_LABEL[decision]}</dt>
                        <dd className="text-body font-bold text-ink tabular-nums">{decisions[decision]}건</dd>
                    </div>
                ))}
            </dl>
            {failed + formIssue + pain > 0 && (
                <p className="text-body-sm text-ink tabular-nums">
                    {[failed && `실패 ${failed}건`, formIssue && `자세 무너짐 ${formIssue}건`, pain && `통증 ${pain}건`].filter(Boolean).join(" · ")}
                </p>
            )}
            <div>
                <h3 className="text-body font-bold text-ink">날짜별 가장 무거운 본세트</h3>
                {last && change !== null ? (
                    <>
                        <p className="mb-2 text-body-sm text-ink-2 tabular-nums">
                            최근 {last.weightKg}kg · 첫 기록과 {change === "차이 없음" ? "같아요" : `비교해 ${change}`}
                        </p>
                        <ProgressChart points={points} label={`${name} 날짜별 가장 무거운 본세트`} />
                    </>
                ) : (
                    <p className="text-body-sm text-ink-2 tabular-nums">
                        {last ? `${last.weightKg}kg 하루 기록이 있어요. 이틀 이상 기록하면 변화를 볼 수 있어요.` : "무게를 적은 본세트 기록이 아직 없어요."}
                    </p>
                )}
                {leftOut > 0 && <p className="mt-1 text-caption text-ink-2 tabular-nums">워밍업, 드롭, 보조, 강제 반복 {leftOut}건은 뺐어요.</p>}
            </div>
        </div>
    )
}

export function FeedbackRow({ row, today }: { row: Feedback; today: string }) {
    const { weights, difference, details, flags, notes } = describeFeedback(row)
    return (
        <li className="py-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Tag>{DECISION_LABEL[row.decision]}</Tag>
                {flags.map((flag) => (
                    <Tag key={flag}>{flag}</Tag>
                ))}
                <span className="ml-auto text-caption text-ink-2 tabular-nums">{row.recordedAt === null ? "날짜 없음" : kstDayLabel(row.recordedAt, today)}</span>
            </div>
            <p className="mt-1.5 text-body font-bold text-ink tabular-nums">
                {weights}
                {difference && <span className="ml-2 text-body-sm font-medium text-ink-2">{difference}</span>}
            </p>
            {details.length > 0 && <p className="text-body-sm text-ink-2 tabular-nums">{details.join(" · ")}</p>}
            {notes.map((note) => (
                <p key={note} className="mt-0.5 text-body-sm break-words text-ink">
                    {note}
                </p>
            ))}
        </li>
    )
}
