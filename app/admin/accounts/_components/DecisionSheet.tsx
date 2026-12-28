"use client"

import { useState } from "react"
import { Button, Notice, Sheet } from "@/components/ui"
import { useAccess } from "../_lib/accessSession"
import { isAccessFailure, toTrainerAdminError, type ActionResult, type ReasonCode, type TrainerAdminError } from "../_lib/trainerAdminApi"
import { DECISION, REASON_LABEL, toOptions, writeFailureMessage, type DecisionKind } from "../_lib/trainerAdminModel"
import { CheckboxField, SelectField, type Outcome } from "./parts"

export interface Decision {
    kind: DecisionKind
    /** Who the decision is about, as shown in the list. */
    targetLabel: string
    /** Offer to give the trainer status back. Only for restoring an account whose trainer status is SUSPENDED. */
    offerTrainerRestore?: boolean
    submit: (input: { reasonCode: ReasonCode; restoreTrainer: boolean }) => Promise<ActionResult>
}

type DecisionSheetProps = {
    decision: Decision
    open: boolean
    onClose: () => void
    /** The decision is over, successfully or not, and the data behind the sheet must be loaded again. */
    onSettled: (outcome: Outcome, error?: TrainerAdminError) => void
}

export function DecisionSheet({ decision, open, onClose, onSettled }: DecisionSheetProps) {
    const copy = DECISION[decision.kind]
    const [reasonCode, setReasonCode] = useState<ReasonCode | "">("")
    const [reasonMissing, setReasonMissing] = useState(false)
    const [restoreTrainer, setRestoreTrainer] = useState(false)
    const [pending, setPending] = useState(false)
    const [failure, setFailure] = useState<TrainerAdminError | null>(null)
    const failureText = failure && writeFailureMessage(failure)

    const send = async () => {
        if (!reasonCode) {
            setReasonMissing(true)
            return
        }
        setPending(true)
        setFailure(null)
        try {
            const { changed } = await decision.submit({ reasonCode, restoreTrainer })
            onSettled(
                changed
                    ? { tone: "info", title: copy.done, body: decision.targetLabel }
                    : { tone: "info", title: "이미 처리된 상태예요", body: "바뀐 내용이 없어 이력도 추가되지 않았어요." },
            )
        } catch (cause) {
            const error = toTrainerAdminError(cause)
            // The request was refused as written, so it can be corrected and sent again from here.
            if (error.kind === "invalid" || error.kind === "rate-limited") {
                setFailure(error)
                setPending(false)
                return
            }
            onSettled({ tone: "danger", ...writeFailureMessage(error) }, error)
        }
    }

    return (
        <Sheet
            open={open}
            onClose={() => {
                if (!pending) onClose()
            }}
            title={copy.title}
            description={`대상: ${decision.targetLabel}`}
            footer={
                <div className="flex flex-col gap-2">
                    <Button variant={copy.danger ? "danger" : "primary"} size="lg" block loading={pending} onClick={send}>
                        {pending ? "처리 중" : copy.confirm}
                    </Button>
                    <Button variant="ghost" size="lg" block disabled={pending} onClick={onClose}>
                        닫기
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col gap-5">
                {failureText && (
                    <Notice tone="danger" title={failureText.title}>
                        <p>{failureText.body}</p>
                    </Notice>
                )}
                <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink">
                    {copy.effects.map((effect) => (
                        <li key={effect}>{effect}</li>
                    ))}
                </ul>
                <SelectField
                    label="사유"
                    value={reasonCode}
                    options={toOptions(copy.reasons, REASON_LABEL)}
                    emptyLabel="사유를 선택하세요"
                    hint="사유는 관리 이력에 남아요."
                    error={reasonMissing ? "사유를 선택하세요." : undefined}
                    disabled={pending}
                    onChange={(value) => {
                        setReasonCode(value)
                        setReasonMissing(false)
                    }}
                />
                {decision.offerTrainerRestore && (
                    <CheckboxField
                        label="트레이너 자격도 함께 복구"
                        hint="선택하지 않으면 트레이너 자격은 취소돼요."
                        checked={restoreTrainer}
                        disabled={pending}
                        onChange={setRestoreTrainer}
                    />
                )}
            </div>
        </Sheet>
    )
}

/**
 * Holds the open decision. The sheet stays mounted after closing so <dialog> can hand focus back to the button that
 * opened it, and each `ask` gets a new key so no reason or checkbox carries over to the next account.
 */
export function useDecision(onSettled: (outcome: Outcome) => void) {
    const { lock } = useAccess()
    const [current, setCurrent] = useState<{ id: number; open: boolean; decision: Decision } | null>(null)
    const close = () => setCurrent((previous) => previous && { ...previous, open: false })

    const ask = (decision: Decision) => setCurrent((previous) => ({ id: (previous?.id ?? 0) + 1, open: true, decision }))

    const sheet = current && (
        <DecisionSheet
            key={current.id}
            decision={current.decision}
            open={current.open}
            onClose={close}
            onSettled={(outcome, error) => {
                close()
                if (error && isAccessFailure(error)) lock(error)
                else onSettled(outcome)
            }}
        />
    )
    return { ask, sheet }
}
