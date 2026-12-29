"use client"

import { withLoadUnit } from "@/utils/loadUnit"
import { useEffect, useRef, useState, type ComponentProps, type FormEvent } from "react"
import { OutcomeNotice, type Outcome } from "@/app/trainer/members/useMembershipAction"
import { ResourceView } from "@/app/trainer/shared"
import { dayText } from "@/app/trainer/shares/shareText"
import { Button, Notice, Surface, Tag, TextField, ToggleChip } from "@/components/ui"
import type { CatalogExercise } from "../pt/parse"
import { ExerciseSearch, useAttempt } from "../pt/RecordForms"
import { isUnanswered, useServerState, useSingleFlight } from "../pt/resource"
import type { Advice, Feedback, Readiness, WeightApi } from "./api"
import {
    adviceFailure,
    checkFeedback,
    choices,
    CONFIDENCE_LABEL,
    DECISION_LABEL,
    feedbackFailure,
    type FeedbackDraft,
    newFeedback,
    readReps,
    READINESS_LABEL,
    REPS_PROBLEM,
    setLine,
    sharingFailure,
} from "./model"
import { Tick } from "./Tick"

/** Recommendations for the member, and whether the trainer may see what became of them. */
export function MemberWeight({ api, id }: { api: WeightApi; id: string }) {
    return (
        <>
            <Recommendation api={api} />
            <Sharing api={api} id={id} />
        </>
    )
}

interface Wanted {
    exercise: CatalogExercise | null
    reps: string
    readiness: Readiness | null
    pain: boolean
}

/** Either the question or its answer is on screen, so an answer never stands next to conditions it is not about. */
function Recommendation({ api }: { api: WeightApi }) {
    const { busy, run } = useSingleFlight()
    const [wanted, setWanted] = useState<Wanted>({ exercise: null, reps: "", readiness: null, pain: false })
    const [advice, setAdvice] = useState<Advice | null>(null)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const { exercise, readiness, pain } = wanted
    const targetReps = readReps(wanted.reps)
    const change = (patch: Partial<Wanted>) => setWanted((now) => ({ ...now, ...patch }))

    const ask = (event: FormEvent) => {
        event.preventDefault()
        if (!exercise || targetReps === undefined) return
        void run(async () => {
            setOutcome(null)
            try {
                setAdvice(await api.recommend({ exerciseId: exercise.id, exerciseName: exercise.name, targetReps, readiness, pain }))
            } catch (cause) {
                setOutcome({ tone: "danger", text: adviceFailure(cause) })
            }
        })
    }

    if (advice && exercise) {
        return <AdviceCard key={advice.recommendationId} api={api} advice={advice} name={exercise.name} onAgain={() => setAdvice(null)} />
    }
    return (
        <Surface>
            <form onSubmit={ask} noValidate aria-label="중량 추천 조건">
                <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
                    <OutcomeNotice outcome={outcome} />
                    {exercise ? (
                        <div className="flex items-center gap-3">
                            <p className="min-w-0 flex-1">
                                <span className="block text-body-sm font-bold text-ink">추천받을 운동</span>
                                <span className="block text-body break-words text-ink">{exercise.name}</span>
                            </p>
                            <Button onClick={() => change({ exercise: null })}>다른 운동 고르기</Button>
                        </div>
                    ) : (
                        <ExerciseSearch api={api} onPick={(picked) => change({ exercise: picked })} />
                    )}
                    <TextField
                        label="목표 횟수"
                        optional
                        suffix="회"
                        inputMode="numeric"
                        autoComplete="off"
                        value={wanted.reps}
                        error={targetReps === undefined ? REPS_PROBLEM : undefined}
                        onChange={(event) => change({ reps: event.target.value })}
                    />
                    <div className="flex flex-col gap-2">
                        <p className="text-body-sm font-bold text-ink">
                            지금 컨디션 <span className="font-normal text-ink-2">(선택)</span>
                        </p>
                        <div className="flex flex-wrap gap-2" role="group" aria-label="중량 추천에 쓸 컨디션">
                            {(["LOW", "NORMAL", "HIGH"] as const).map((level) => (
                                <ToggleChip
                                    key={level}
                                    pressed={readiness === level}
                                    onClick={() => change({ readiness: readiness === level ? null : level })}
                                >
                                    {READINESS_LABEL[level]}
                                </ToggleChip>
                            ))}
                        </div>
                    </div>
                    <Tick label="이 운동을 할 때 통증이 있어요" checked={pain} disabled={busy} onChange={(ticked) => change({ pain: ticked })} />
                    <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={!exercise || targetReps === undefined}>
                        추천 중량 받기
                    </Button>
                    <p className="text-caption text-ink-2">받은 중량은 저절로 적용되지 않아요. AI 횟수도 쓰지 않아요.</p>
                </fieldset>
            </form>
        </Surface>
    )
}

function AdviceCard({ api, advice, name, onAgain }: { api: WeightApi; advice: Advice; name: string; onAgain: () => void }) {
    const { busy, run } = useSingleFlight()
    const heading = useRef<HTMLHeadingElement>(null)
    const [draft, setDraft] = useState<FeedbackDraft | null>(null)
    /** The server has a decision, or may have one. From then on only its result can be changed. */
    const [sent, setSent] = useState(false)
    const [outcome, setOutcome] = useState<Outcome | null>(null)

    // The button that led here is gone.
    useEffect(() => heading.current?.focus(), [])

    const save = (feedback: Feedback) =>
        void run(async () => {
            setOutcome(null)
            try {
                await api.sendFeedback(feedback)
                setSent(true)
                const open = feedback.decision !== "REJECTED" && feedback.actualReps === null
                setOutcome({ tone: "info", text: open ? "선택을 저장했어요. 운동한 뒤 결과를 적어 다시 저장할 수 있어요." : "저장했어요." })
            } catch (cause) {
                if (isUnanswered(cause)) setSent(true)
                setOutcome({ tone: "danger", text: feedbackFailure(cause) })
            }
        })

    const { weightKg, blocked, reasons, recent } = advice
    return (
        <Surface className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
                <h3 ref={heading} tabIndex={-1} className="text-body font-bold break-words text-ink outline-none">
                    {name} 추천 중량
                </h3>
                {weightKg !== null && <p className="text-title font-bold text-ink tabular-nums">{withLoadUnit(`${weightKg}kg`, advice.unit)}</p>}
                {weightKg === null && (
                    <Notice tone={blocked ? "danger" : "info"} title={blocked ? "지금은 이 운동의 중량을 추천하지 않아요" : "추천할 중량을 정하지 못했어요"}>
                        {blocked ? "아래 이유를 확인해 주세요." : "아래 이유를 보고 중량을 직접 정할 수 있어요."}
                    </Notice>
                )}
                <p className="flex flex-wrap gap-2">
                    <Tag>{CONFIDENCE_LABEL[advice.confidence]}</Tag>
                    {advice.exploration && <Tag>기록이 적어 찾아가는 단계</Tag>}
                </p>
            </div>
            <div className="text-body-sm text-ink">
                <h4 className="font-bold">추천 이유</h4>
                {reasons.length === 0 ? (
                    <p className="mt-1 text-ink-2">서버가 이유를 보내지 않았어요.</p>
                ) : (
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                        {reasons.map((reason, index) => (
                            <li key={index}>{reason}</li>
                        ))}
                    </ul>
                )}
            </div>
            {recent.length > 0 && (
                <div className="text-body-sm text-ink">
                    <h4 className="font-bold">참고한 최근 기록</h4>
                    <ul className="mt-1 space-y-1 tabular-nums">
                        {recent.map((set, index) => (
                            <li key={index}>
                                {dayText(set.date)} · {setLine(set)}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            <div className="flex flex-col gap-2">
                <h4 className="text-body-sm font-bold text-ink">어떻게 할까요?</h4>
                <div className="flex flex-wrap gap-2" role="group" aria-label="추천에 대한 선택">
                    {choices(advice).map((decision) => (
                        <ToggleChip
                            key={decision}
                            pressed={draft?.decision === decision}
                            disabled={busy || sent}
                            onClick={() => setDraft(newFeedback(decision))}
                        >
                            {DECISION_LABEL[decision]}
                        </ToggleChip>
                    ))}
                </div>
            </div>
            {draft && <FeedbackForm key={draft.decision} advice={advice} draft={draft} busy={busy} sent={sent} onChange={setDraft} onSave={save} />}
            <OutcomeNotice outcome={outcome} />
            <Button variant="ghost" block disabled={busy} onClick={onAgain}>
                조건 바꿔 다시 추천받기
            </Button>
        </Surface>
    )
}

interface FeedbackFormProps {
    advice: Advice
    draft: FeedbackDraft
    busy: boolean
    sent: boolean
    onChange: (draft: FeedbackDraft) => void
    onSave: (feedback: Feedback) => void
}

function FeedbackForm({ advice, draft, busy, sent, onChange, onSave }: FeedbackFormProps) {
    const { shown, submit } = useAttempt(checkFeedback(advice, draft), !busy, onSave)
    const field = (key: "weightKg" | "reps" | "rir" | "reason"): ComponentProps<"input"> & { error?: string } => ({
        value: draft[key],
        error: shown[key],
        onChange: (event) => onChange({ ...draft, [key]: event.target.value }),
        autoComplete: "off",
    })
    const tick = (key: "failed" | "formIssue" | "pain") => ({
        checked: draft[key],
        disabled: busy,
        onChange: (checked: boolean) => onChange({ ...draft, [key]: checked }),
    })
    return (
        <form onSubmit={submit} noValidate aria-label="선택과 결과">
            <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
                {draft.decision === "MODIFIED" && <TextField label="바꾼 중량" suffix="kg" inputMode="decimal" {...field("weightKg")} />}
                {draft.decision !== "REJECTED" && (
                    <>
                        <div className="grid grid-cols-2 gap-2">
                            <TextField label="실제 횟수" optional suffix="회" inputMode="numeric" {...field("reps")} />
                            <TextField label="남은 여유 횟수" optional suffix="회" inputMode="numeric" {...field("rir")} />
                        </div>
                        <div className="flex flex-wrap gap-x-5">
                            <Tick label="실패했어요" {...tick("failed")} />
                            <Tick label="자세가 무너졌어요" {...tick("formIssue")} />
                            <Tick label="통증이 있었어요" {...tick("pain")} />
                        </div>
                    </>
                )}
                <TextField label="이유" optional maxLength={200} {...field("reason")} />
                <Button type="submit" variant="primary" block loading={busy}>
                    {sent ? "결과 다시 저장" : "선택 저장"}
                </Button>
            </fieldset>
        </form>
    )
}

/** Off until the member agrees. Turning it off stays possible even when its state could not be loaded. */
function Sharing({ api, id }: { api: WeightApi; id: string }) {
    const sharing = useServerState(id, api.sharing)
    const { busy, run } = useSingleFlight()
    const [agreed, setAgreed] = useState(false)
    const [outcome, setOutcome] = useState<Outcome | null>(null)

    const change = (enabled: boolean) =>
        void run(async () => {
            setOutcome(null)
            let settled: Outcome
            try {
                await api.setSharing(enabled)
                sharing.mutate(() => enabled)
                settled = {
                    tone: "info",
                    text: enabled ? "공유를 켰어요. 트레이너가 볼 수 있어요." : "공유를 껐어요. 트레이너가 더는 볼 수 없어요.",
                }
            } catch (cause) {
                settled = { tone: "danger", text: sharingFailure(enabled, cause) }
            }
            setAgreed(false)
            setOutcome(settled)
            sharing.reload()
        })

    const maybeOn = sharing.data ?? !sharing.loading
    return (
        <div className="flex flex-col gap-3">
            <h3 className="text-body font-bold text-ink">트레이너와 중량 결과 공유</h3>
            <OutcomeNotice outcome={outcome} />
            <ResourceView resource={sharing} errorTitle="공유 상태를 확인하지 못했어요">
                {(enabled) =>
                    enabled ? (
                        <p className="text-body-sm text-ink">지금 공유하고 있어요. 트레이너가 추천 결과를 보고 중량 제한을 정할 수 있어요.</p>
                    ) : (
                        <Surface className="flex flex-col gap-3">
                            <p className="text-body-sm text-ink">지금은 공유하지 않아요. 켜면 연결된 트레이너가 이렇게 할 수 있어요.</p>
                            <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink">
                                <li>추천 중량과 내 선택, 이유를 봐요.</li>
                                <li>실제 중량과 횟수, 실패·자세·통증 표시를 봐요.</li>
                                <li>운동별로 중량을 지정하거나 최대 중량을 정해요.</li>
                            </ul>
                            <p className="text-body-sm text-ink-2">먼저 PT 탭에서 트레이너에게 운동 기록을 공유해야 켤 수 있어요. 연결을 끊었다가 다시 이으면 새로 켜야 해요.</p>
                            <Tick label="위 내용을 확인했고 공유에 동의해요. (선택)" checked={agreed} disabled={busy} onChange={setAgreed} />
                            <Button variant="primary" block disabled={!agreed || sharing.loading} loading={busy} onClick={() => change(true)}>
                                중량 결과 공유 켜기
                            </Button>
                        </Surface>
                    )
                }
            </ResourceView>
            {maybeOn && (
                <Button variant="danger-ghost" loading={busy} onClick={() => change(false)}>
                    중량 결과 공유 끄기
                </Button>
            )}
        </div>
    )
}
