"use client"

import { useState, type ComponentProps } from "react"
import { OutcomeNotice, type Outcome } from "@/app/trainer/members/useMembershipAction"
import { ConfirmSheet, RefreshButton, ResourceView } from "@/app/trainer/shared"
import { Button, Surface, TextField, ToggleChip } from "@/components/ui"
import { labelOf } from "../pt"
import { useAttempt } from "../pt/RecordForms"
import { isUnanswered, useServerState, useSingleFlight } from "../pt/resource"
import { isExerciseId } from "./allow"
import type { Constraint, SharedFeedback, WeightApi } from "./api"
import {
    checkConstraint,
    type ConstraintDraft,
    constraintFailure,
    constraintLine,
    draftOf,
    exerciseLabel,
    feedbackLines,
    keptLine,
} from "./model"
import { Tick } from "./Tick"

/** What linked members share about their weights, and the trainer's limits for them. */
export function TrainerWeight({ api, id }: { api: WeightApi; id: string }) {
    const members = useServerState(id, api.links)
    const [picked, setPicked] = useState<string | null>(null)
    /** The link whose records were asked for. They are about a person, so they are not read by choosing alone. */
    const [shown, setShown] = useState<string | null>(null)
    const { data } = members
    const member = data?.length === 1 ? data[0] : data?.find(({ linkId }) => linkId === picked)

    return (
        <>
            <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                    <h3 className="text-body font-bold text-ink">중량을 볼 회원</h3>
                    <RefreshButton resource={members} label="중량을 볼 회원" />
                </div>
                <ResourceView resource={members} errorTitle="연결된 회원을 불러오지 못했어요">
                    {(links) =>
                        links.length === 0 ? (
                            <p className="text-body-sm text-ink-2">연결된 회원이 없어요. 연결 탭에서 회원을 승인해 주세요.</p>
                        ) : (
                            <div className="flex flex-wrap gap-2" role="group" aria-label="중량을 볼 회원">
                                {links.map((link) => (
                                    <ToggleChip key={link.linkId} pressed={link.linkId === member?.linkId} onClick={() => setPicked(link.linkId)}>
                                        {labelOf(link, links)}
                                    </ToggleChip>
                                ))}
                            </div>
                        )
                    }
                </ResourceView>
                {member && shown !== member.linkId && (
                    <Surface className="flex flex-col gap-3">
                        <p className="text-body-sm text-ink">{member.partnerAlias}님이 중량 결과 공유를 켰을 때만 볼 수 있어요.</p>
                        <Button block onClick={() => setShown(member.linkId)}>
                            공유된 중량 결과 보기
                        </Button>
                    </Surface>
                )}
            </div>
            {member && shown === member.linkId && (
                // Nothing of one member may stay on screen, or be sent, under another one.
                <MemberLimits key={member.linkId} api={api} linkId={member.linkId} partner={member.partnerAlias} />
            )}
        </>
    )
}

function MemberLimits({ api, linkId, partner }: { api: WeightApi; linkId: string; partner: string }) {
    const shared = useServerState(linkId, api.memberWeight)
    const { busy, run } = useSingleFlight()
    const [editing, setEditing] = useState<string | null>(null)
    const [removing, setRemoving] = useState<string | null>(null)
    const [number, setNumber] = useState("")
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const locked = busy || shared.loading

    /** Every outcome reads the server again. Only a clear refusal keeps the form, because nothing was changed. */
    const change = (request: () => Promise<unknown>, done: string) =>
        void run(async () => {
            setOutcome(null)
            let settled: Outcome = { tone: "info", text: done }
            let refused = false
            try {
                await request()
            } catch (cause) {
                refused = !isUnanswered(cause)
                settled = { tone: "danger", text: constraintFailure(cause) }
            }
            setRemoving(null)
            if (!refused) setEditing(null)
            setOutcome(settled)
            shared.reload()
        })

    const edit = (exerciseId: string) => {
        setOutcome(null)
        setEditing(exerciseId)
    }

    return (
        <div className="flex min-w-0 flex-col gap-6">
            <ConfirmSheet
                open={removing !== null}
                title="이 제한을 해제할까요?"
                description={removing ? `${partner} · ${exerciseLabel(removing)}` : ""}
                confirmLabel="제한 해제하기"
                danger
                busy={busy}
                onConfirm={() => removing && change(() => api.withdrawConstraint(linkId, removing), "제한을 해제했어요.")}
                onClose={() => !busy && setRemoving(null)}
            >
                <p className="text-body-sm text-ink">다음 추천부터 이 제한을 쓰지 않아요.</p>
            </ConfirmSheet>
            <OutcomeNotice outcome={outcome} />
            <div className="flex items-center justify-between gap-2">
                <h3 className="min-w-0 text-body font-bold break-words text-ink">{partner}님의 중량</h3>
                <RefreshButton resource={shared} label="공유된 중량 결과" />
            </div>
            <ResourceView resource={shared} errorTitle="공유된 중량 결과를 볼 수 없어요. 회원이 공유를 켰는지 확인해 주세요.">
                {({ feedback, constraints }) => {
                    const existing = constraints.find(({ exerciseId }) => exerciseId === editing) ?? null
                    return (
                        <>
                            <div className="flex flex-col gap-3">
                                <h4 className="text-body-sm font-bold text-ink">지금 걸린 제한</h4>
                                {constraints.length === 0 && <p className="text-body-sm text-ink-2">걸어 둔 제한이 없어요.</p>}
                                <ul className="flex flex-col gap-2">
                                    {constraints.map((limits) => {
                                        const name = exerciseLabel(limits.exerciseId)
                                        const usable = isExerciseId(limits.exerciseId)
                                        return (
                                            <li key={limits.exerciseId}>
                                                <Surface className="flex flex-wrap items-center gap-2">
                                                    <p className="min-w-0 flex-1 basis-40">
                                                        <span className="block text-body font-bold break-words text-ink">{name}</span>
                                                        <span className="block text-body-sm break-words text-ink-2 tabular-nums">{constraintLine(limits)}</span>
                                                    </p>
                                                    <Button disabled={locked || !usable} aria-label={`${name} 제한 고치기`} onClick={() => edit(limits.exerciseId)}>
                                                        고치기
                                                    </Button>
                                                    <Button
                                                        variant="danger-ghost"
                                                        disabled={locked || !usable}
                                                        aria-label={`${name} 제한 해제`}
                                                        onClick={() => {
                                                            setEditing(null)
                                                            setRemoving(limits.exerciseId)
                                                        }}
                                                    >
                                                        해제
                                                    </Button>
                                                </Surface>
                                            </li>
                                        )
                                    })}
                                </ul>
                                {editing === null ? (
                                    <>
                                        <TextField
                                            label="운동 번호"
                                            hint="운동 이름은 공유되지 않아요. 아래 결과에 있는 번호를 쓰세요."
                                            autoComplete="off"
                                            value={number}
                                            onChange={(event) => setNumber(event.target.value)}
                                        />
                                        <Button block disabled={locked || !isExerciseId(number.trim())} onClick={() => edit(number.trim())}>
                                            이 운동에 제한 정하기
                                        </Button>
                                    </>
                                ) : (
                                    <ConstraintForm
                                        key={editing}
                                        exerciseId={editing}
                                        existing={existing}
                                        busy={busy}
                                        locked={locked}
                                        onSave={(limits) => change(() => api.setConstraint(linkId, limits), `${exerciseLabel(limits.exerciseId)} 제한을 저장했어요.`)}
                                        onCancel={() => setEditing(null)}
                                    />
                                )}
                            </div>
                            <FeedbackList feedback={feedback} locked={locked} onEdit={edit} />
                        </>
                    )
                }}
            </ResourceView>
        </div>
    )
}

function FeedbackList({ feedback, locked, onEdit }: { feedback: SharedFeedback[]; locked: boolean; onEdit: (exerciseId: string) => void }) {
    return (
        <div className="flex flex-col gap-3">
            <h4 className="text-body-sm font-bold text-ink">회원이 공유한 추천 결과</h4>
            {feedback.length === 0 && <p className="text-body-sm text-ink-2">아직 저장한 결과가 없어요.</p>}
            <ul className="flex flex-col gap-2">
                {feedback.map((item) => {
                    const name = exerciseLabel(item.exerciseId)
                    return (
                        <li key={item.recommendationId}>
                            <Surface className="flex flex-wrap items-center gap-2">
                                <div className="min-w-0 flex-1 basis-40">
                                    <p className="text-body font-bold break-words text-ink">{[name, item.day].filter(Boolean).join(" · ")}</p>
                                    {feedbackLines(item).map((line) => (
                                        <p key={line} className="text-body-sm break-words text-ink-2 tabular-nums">
                                            {line}
                                        </p>
                                    ))}
                                </div>
                                <Button
                                    disabled={locked || !isExerciseId(item.exerciseId)}
                                    aria-label={`${[name, item.day].filter(Boolean).join(" ")} 결과로 제한 정하기`}
                                    onClick={() => onEdit(item.exerciseId)}
                                >
                                    제한 정하기
                                </Button>
                            </Surface>
                        </li>
                    )
                })}
            </ul>
        </div>
    )
}

interface ConstraintFormProps {
    exerciseId: string
    existing: Constraint | null
    busy: boolean
    locked: boolean
    onSave: (limits: Constraint) => void
    onCancel: () => void
}

/** Starts from the limits that hold now, because saving replaces all of them. */
function ConstraintForm({ exerciseId, existing, busy, locked, onSave, onCancel }: ConstraintFormProps) {
    const [draft, setDraft] = useState<ConstraintDraft>(() => draftOf(existing))
    const { shown, submit } = useAttempt(checkConstraint(exerciseId, existing, draft), !locked, onSave)
    const kept = keptLine(existing)
    const field = (key: Exclude<keyof ConstraintDraft, "fixed">): ComponentProps<"input"> & { error?: string; optional: true } => ({
        value: draft[key],
        error: shown[key],
        onChange: (event) => setDraft({ ...draft, [key]: event.target.value }),
        autoComplete: "off",
        optional: true,
    })
    return (
        <Surface>
            <form onSubmit={submit} noValidate aria-label={`${exerciseLabel(exerciseId)} 제한`}>
                <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
                    <p className="text-body font-bold break-words text-ink">{exerciseLabel(exerciseId)}</p>
                    <div className="grid grid-cols-2 gap-2">
                        <TextField label="지정 중량" suffix="kg" inputMode="decimal" {...field("weightKg")} />
                        <TextField label="최대 중량" suffix="kg" inputMode="decimal" {...field("maxWeightKg")} />
                    </div>
                    <Tick
                        label="지정 중량으로 고정해요"
                        checked={draft.fixed}
                        disabled={busy}
                        onChange={(fixed) => setDraft({ ...draft, fixed })}
                    />
                    <div className="grid grid-cols-3 gap-2">
                        <TextField label="최소 횟수" inputMode="numeric" {...field("minReps")} />
                        <TextField label="최대 횟수" inputMode="numeric" {...field("maxReps")} />
                        <TextField label="목표 RIR" inputMode="numeric" {...field("targetRir")} />
                    </div>
                    {kept && <p className="text-body-sm break-words text-ink-2">그대로 두는 설정: {kept}</p>}
                    <div className="grid grid-cols-2 gap-2">
                        <Button onClick={onCancel}>그만두기</Button>
                        <Button type="submit" variant="primary" disabled={locked} loading={busy}>
                            제한 저장
                        </Button>
                    </div>
                </fieldset>
            </form>
        </Surface>
    )
}
