"use client"

import { useState } from "react"
import { Button, Notice, Sheet } from "@/components/ui"
import { useAccess } from "../_lib/accessSession"
import {
    isAccessFailure,
    toTrainerAdminError,
    type AccountSummary,
    type ActionResult,
    type ReasonCode,
    type TrainerAdminError,
} from "../_lib/trainerAdminApi"
import {
    ACKNOWLEDGEMENT,
    DECISION,
    REASON_LABEL,
    ROLE_LABEL,
    TARGET_ROLE,
    decisionEffects,
    decisionFailureMessage,
    decisionOutcome,
    endingLinksText,
    isRoleAction,
    labelOf,
    toOptions,
    type DecisionKind,
    type TrainerRestore,
} from "../_lib/trainerAdminModel"
import { CheckboxField, SelectField, type Outcome } from "./parts"

export interface DecisionInput {
    /** Null only for a role change, which takes no reason. */
    reasonCode: ReasonCode | null
    restoreTrainer: boolean
}

export interface Decision {
    kind: DecisionKind
    /** Who the decision is about, as shown in the list. */
    targetLabel: string
    /** The target's role before the decision. */
    currentRole: AccountSummary["role"]
    /** Only for a restore: whether the trainer role comes back, and who decides that. */
    trainerRestore?: TrainerRestore
    /** Open connections that a suspension or role change ends. Null when they could not be counted. */
    endingLinks?: number | null
    submit: (input: DecisionInput) => Promise<ActionResult>
}

type DecisionSheetProps = {
    decision: Decision
    open: boolean
    onClose: () => void
    /** The decision is over, successfully or not, and the data behind the sheet must be loaded again. */
    onSettled: (outcome: Outcome, error?: TrainerAdminError) => void
}

/**
 * One press sends one request, and a role change or suspension only after its confirmation is ticked. An unclear answer
 * ends the decision, so it is never sent again from here.
 */
export function DecisionSheet({ decision, open, onClose, onSettled }: DecisionSheetProps) {
    const { kind } = decision
    const copy = DECISION[kind]
    const needsReason = copy.reasons.length > 0
    const [reasonCode, setReasonCode] = useState<ReasonCode | "">("")
    const [reasonMissing, setReasonMissing] = useState(false)
    const [acknowledged, setAcknowledged] = useState(false)
    const [acknowledgementMissing, setAcknowledgementMissing] = useState(false)
    const [restoreTrainer, setRestoreTrainer] = useState(decision.trainerRestore === "always")
    const [pending, setPending] = useState(false)
    const [failure, setFailure] = useState<TrainerAdminError | null>(null)
    const failureText = failure && decisionFailureMessage(kind, failure)

    const send = async () => {
        if (needsReason && !reasonCode) {
            setReasonMissing(true)
            return
        }
        if (kind !== "restore" && !acknowledged) {
            setAcknowledgementMissing(true)
            return
        }
        setPending(true)
        setFailure(null)
        try {
            const { changed } = await decision.submit({ reasonCode: reasonCode || null, restoreTrainer })
            onSettled({ tone: "info", ...decisionOutcome(kind, changed, decision.targetLabel) })
        } catch (cause) {
            const error = toTrainerAdminError(cause)
            // Refused as written, so it can be sent again from here. A role change has no input to correct.
            if (error.kind === "rate-limited" || (error.kind === "invalid" && needsReason)) {
                setFailure(error)
                setPending(false)
                return
            }
            onSettled({ tone: "danger", ...decisionFailureMessage(kind, error) }, error)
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
                {isRoleAction(kind) && (
                    <p className="rounded-control bg-surface px-4 py-3 text-body font-bold text-ink">
                        역할 변경: {labelOf(ROLE_LABEL, decision.currentRole)} → {ROLE_LABEL[TARGET_ROLE[kind]]}
                    </p>
                )}
                {kind === "grantAdmin" && (
                    <Notice tone="danger" title="관리자는 다른 사람의 계정을 정지할 수 있어요">
                        <p>믿을 수 있는 운영자에게만 주세요. 대상 계정이 맞는지 이메일까지 확인하세요.</p>
                    </Notice>
                )}
                <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink">
                    {decisionEffects(kind, decision.currentRole).map((effect) => (
                        <li key={effect}>{effect}</li>
                    ))}
                </ul>
                {decision.endingLinks !== undefined && <p className="text-body-sm font-bold text-ink">{endingLinksText(decision.endingLinks)}</p>}
                {needsReason && (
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
                )}
                {kind !== "restore" && (
                    <CheckboxField
                        label={ACKNOWLEDGEMENT[kind]}
                        error={
                            acknowledgementMissing
                                ? `확인한 뒤 선택해야 ${kind === "suspend" ? "계정을 정지할" : "역할을 바꿀"} 수 있어요.`
                                : undefined
                        }
                        checked={acknowledged}
                        disabled={pending}
                        onChange={(checked) => {
                            setAcknowledged(checked)
                            setAcknowledgementMissing(false)
                        }}
                    />
                )}
                {decision.trainerRestore === "always" && (
                    <p className="text-body-sm text-ink">트레이너 역할을 유지한 채 복구돼요. 일반 회원으로 바꾸는 것은 소유자만 할 수 있어요.</p>
                )}
                {decision.trainerRestore === "choice" && (
                    <CheckboxField
                        label="트레이너 자격도 함께 복구"
                        hint="선택하지 않으면 일반 회원으로 복구돼요."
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
