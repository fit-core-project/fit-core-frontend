"use client"

import { useCallback, useState, type FormEvent } from "react"
import { newRequestId } from "@/app/coaching/coachingLogic"
import { Button, Notice, Section, Sheet, Surface, Tag, TextField, ToggleChip } from "@/components/ui"
import { useAccess, useFocusTarget, useRemote, type Remote } from "../_lib/accessSession"
import { adjustCreditsAs, creditAdminApi } from "../_lib/consoleClient"
import {
    CREDIT_KIND_LABEL,
    DEFAULT_CREDITS,
    creditDoneMessage,
    creditKinds,
    creditLabel,
    creditNotice,
    creditReasonError,
    creditRefusedMessage,
    creditRepeatMessage,
    creditTotal,
    formatCount,
    readCreditAmount,
} from "../_lib/consoleModel"
import { REASON_MAX, canRepeat, type CreditBalance, type CreditEntry, type CreditKind, type CreditRequest } from "../_lib/creditAdminApi"
import { isAccessFailure, toTrainerAdminError } from "../_lib/trainerAdminApi"
import { formatDateTime, labelOf, type Actor, type Message } from "../_lib/trainerAdminModel"
import { Facts, OutcomeNotice, PagedList, RemoteSection, type Outcome } from "./parts"

function useCredits(trainerId: string) {
    return useRemote(useCallback((signal: AbortSignal) => creditAdminApi.getBalance(trainerId, signal), [trainerId]))
}

/** One trainer's credits in the trainer list. Only for the owner: nobody else gets an answer. */
export function CreditTag({ trainerId }: { trainerId: string }) {
    const { remote } = useCredits(trainerId)
    return <CreditTagView remote={remote} />
}

export function CreditTagView({ remote }: { remote: Remote<CreditBalance | null> }) {
    if (remote.phase === "loading") return <Tag>크레딧 확인 중</Tag>
    if (remote.phase === "failed" || !remote.data) return <Tag>크레딧 확인 안 됨</Tag>
    return <Tag tone={creditNotice(remote.data) ? "danger" : "neutral"}>{creditLabel(remote.data)}</Tag>
}

type CreditSectionProps = {
    /** The login that opened this screen. Credits change only while requests still run as it. */
    actor: Actor
    trainerId: string
    trainerName: string
}

/** AI credits of one trainer. Another admin learns that they exist, and nothing is asked for them. */
export default function CreditSection(props: CreditSectionProps) {
    if (props.actor.owner) return <OwnerCredits {...props} />
    return (
        <Section title="AI 크레딧">
            <p className="text-body-sm text-ink-2">크레딧은 소유자만 보고 지급할 수 있어요.</p>
        </Section>
    )
}

/**
 * The amount starts at 0 and nothing is suggested. A change is typed, confirmed and sent once. Without a clear answer the
 * form stays closed until the owner sends the same request again, which the server applies only once, or gives it up.
 */
function OwnerCredits({ actor, trainerId, trainerName }: CreditSectionProps) {
    const { lock } = useAccess()
    const { remote, reload } = useCredits(trainerId)
    const [chosen, setChosen] = useState<CreditKind>("GRANT")
    const [amount, setAmount] = useState(DEFAULT_CREDITS)
    const [reason, setReason] = useState("")
    const [confirming, setConfirming] = useState<{ request: CreditRequest; available: number } | null>(null)
    const [sheetOpen, setSheetOpen] = useState(false)
    const [sending, setSending] = useState(false)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [unresolved, setUnresolved] = useState<{ request: CreditRequest; message: Message } | null>(null)
    const [historyOpen, setHistoryOpen] = useState(false)
    /** Every answer may have added an entry, so the open history is loaded again. */
    const [answers, setAnswers] = useState(0)
    const [outcomeRef, focusOutcome] = useFocusTarget<HTMLDivElement>()

    const review = (kind: CreditKind, value: number, available: number) => {
        setOutcome(null)
        setConfirming({ request: { kind, requestId: newRequestId(), amount: value, reason: reason.trim() }, available })
        setSheetOpen(true)
    }

    const send = async (request: CreditRequest) => {
        setSending(true)
        setOutcome(null)
        try {
            const result = await adjustCreditsAs(actor, trainerId, request)
            setUnresolved(null)
            setOutcome({ tone: "info", ...creditDoneMessage(request, result) })
            setReason("")
        } catch (cause) {
            const error = toTrainerAdminError(cause)
            if (isAccessFailure(error)) {
                lock(error)
                return
            }
            if (canRepeat(error)) {
                setUnresolved({ request, message: creditRepeatMessage(request, error) })
            } else {
                setUnresolved(null)
                setOutcome({ tone: "danger", ...creditRefusedMessage(request.kind, error) })
            }
        }
        // Whatever happened, the next amount has to be a new decision.
        setAmount(DEFAULT_CREDITS)
        setSending(false)
        setSheetOpen(false)
        setAnswers((count) => count + 1)
        reload()
        focusOutcome()
    }

    const giveUp = () => {
        setUnresolved(null)
        setOutcome({ tone: "info", title: "요청을 다시 보내지 않기로 했어요", body: "이미 처리됐는지 아래 크레딧 기록에서 확인하세요." })
        setHistoryOpen(true)
        setAnswers((count) => count + 1)
        reload()
        focusOutcome()
    }

    return (
        <Section
            title="AI 크레딧"
            action={
                <Button aria-expanded={historyOpen} onClick={() => setHistoryOpen((open) => !open)}>
                    {historyOpen ? "기록 접기" : "크레딧 기록"}
                </Button>
            }
        >
            <div ref={outcomeRef} tabIndex={-1}>
                <OutcomeNotice outcome={outcome} />
                {unresolved && (
                    <Notice tone="danger" title={unresolved.message.title}>
                        <p>{unresolved.message.body}</p>
                        <div className="mt-3 flex flex-wrap gap-2">
                            <Button loading={sending} onClick={() => send(unresolved.request)}>
                                {sending ? "보내는 중" : "같은 요청 다시 보내기"}
                            </Button>
                            <Button variant="ghost" disabled={sending} onClick={giveUp}>
                                그만두기
                            </Button>
                        </div>
                    </Notice>
                )}
            </div>
            <RemoteSection remote={remote} label="AI 크레딧" onRetry={reload}>
                {(balance) => {
                    if (!balance) {
                        return (
                            <Notice title="아직 크레딧을 지급할 수 없어요">
                                <p>서버에서 크레딧 기능이 열리지 않았거나 이 계정에는 쓸 수 없어요.</p>
                                <Button className="mt-2" onClick={reload}>
                                    다시 확인
                                </Button>
                            </Notice>
                        )
                    }
                    const kinds = creditKinds(balance)
                    const kind = kinds.includes(chosen) ? chosen : kinds[0]
                    return (
                        <Surface className="flex flex-col gap-5">
                            <CreditFacts balance={balance} />
                            {!unresolved && !balance.active && (
                                <p className="text-body-sm text-ink-2">
                                    지금 이용 중인 트레이너가 아니라서 지급할 수 없어요.{kind && " 남은 크레딧은 회수할 수 있어요."}
                                </p>
                            )}
                            {!unresolved && kind && (
                                <CreditForm
                                    kinds={kinds}
                                    kind={kind}
                                    available={balance.available}
                                    amount={amount}
                                    reason={reason}
                                    disabled={sending}
                                    onKind={(next) => {
                                        setChosen(next)
                                        setAmount(DEFAULT_CREDITS)
                                    }}
                                    onAmount={setAmount}
                                    onReason={setReason}
                                    onReview={(value) => review(kind, value, balance.available)}
                                />
                            )}
                        </Surface>
                    )
                }}
            </RemoteSection>
            {historyOpen && <CreditHistory key={answers} trainerId={trainerId} />}
            {confirming && (
                <CreditSheet
                    key={confirming.request.requestId}
                    open={sheetOpen}
                    trainerName={trainerName}
                    request={confirming.request}
                    available={confirming.available}
                    sending={sending}
                    onClose={() => setSheetOpen(false)}
                    onConfirm={() => send(confirming.request)}
                />
            )}
        </Section>
    )
}

export function CreditFacts({ balance }: { balance: CreditBalance }) {
    const notice = creditNotice(balance)
    return (
        <div className="flex flex-col gap-3">
            <Facts
                items={[
                    ["사용할 수 있는 크레딧", formatCount(balance.available)],
                    ["사용한 크레딧", formatCount(balance.spent)],
                    ["처리 중이거나 확인 안 됨", formatCount(balance.held)],
                    ["지급에서 회수를 뺀 합계", formatCount(creditTotal(balance))],
                ]}
            />
            {notice && <p className="text-body-sm font-bold text-danger-ink">{notice}</p>}
        </div>
    )
}

type CreditFormProps = {
    kinds: CreditKind[]
    kind: CreditKind
    available: number
    amount: string
    reason: string
    disabled: boolean
    onKind: (kind: CreditKind) => void
    onAmount: (value: string) => void
    onReason: (value: string) => void
    onReview: (amount: number) => void
}

export function CreditForm({ kinds, kind, available, amount, reason, disabled, onKind, onAmount, onReason, onReview }: CreditFormProps) {
    /** Reasons are only complained about once the owner has tried to go on, not while the form is still untouched. */
    const [tried, setTried] = useState(false)
    const label = CREDIT_KIND_LABEL[kind]
    const input = readCreditAmount(amount, kind, available)
    const value = "amount" in input ? input.amount : 0
    const reasonError = creditReasonError(reason)

    const submit = (event: FormEvent) => {
        event.preventDefault()
        if (value === 0 || disabled) return
        setTried(reasonError !== null)
        if (!reasonError) onReview(value)
    }

    return (
        <form onSubmit={submit} noValidate aria-label={`크레딧 ${label}`} className="flex flex-col gap-4">
            {kinds.length > 1 && (
                <div role="group" aria-label="할 일" className="flex gap-2">
                    {kinds.map((item) => (
                        <ToggleChip
                            key={item}
                            pressed={item === kind}
                            disabled={disabled}
                            onClick={() => {
                                if (item !== kind) onKind(item)
                            }}
                        >
                            {CREDIT_KIND_LABEL[item]}
                        </ToggleChip>
                    ))}
                </div>
            )}
            <TextField
                label={`${label}할 크레딧`}
                hint={
                    kind === "GRANT"
                        ? "0이면 지급하지 않아요. 지금 있는 크레딧에 더해져요."
                        : "0이면 회수하지 않아요. 사용했거나 처리 중인 크레딧은 회수할 수 없어요."
                }
                value={amount}
                error={"error" in input ? input.error : undefined}
                inputMode="numeric"
                autoComplete="off"
                disabled={disabled}
                onChange={(event) => onAmount(event.target.value)}
            />
            <TextField
                label="사유"
                hint="크레딧 기록에 계속 남아요. 회원 이름, 연락처, 건강 정보는 적지 마세요."
                value={reason}
                error={tried ? (reasonError ?? undefined) : undefined}
                maxLength={REASON_MAX}
                autoComplete="off"
                disabled={disabled}
                onChange={(event) => onReason(event.target.value)}
            />
            <div>
                <Button type="submit" variant="primary" disabled={value === 0 || disabled}>
                    {label} 내용 확인
                </Button>
            </div>
        </form>
    )
}

type CreditSheetProps = {
    open: boolean
    trainerName: string
    request: CreditRequest
    /** What could be used when the form was filled in. */
    available: number
    sending: boolean
    onClose: () => void
    onConfirm: () => void
}

export function CreditSheet({ open, trainerName, request: { kind, amount, reason }, available, sending, onClose, onConfirm }: CreditSheetProps) {
    const label = CREDIT_KIND_LABEL[kind]
    const after = kind === "GRANT" ? available + amount : available - amount
    return (
        <Sheet
            open={open}
            onClose={() => {
                if (!sending) onClose()
            }}
            title={`크레딧을 ${label}할까요?`}
            description={`대상: ${trainerName}`}
            footer={
                <div className="flex flex-col gap-2">
                    <Button variant={kind === "GRANT" ? "primary" : "danger"} size="lg" block loading={sending} onClick={onConfirm}>
                        {sending ? "처리 중" : `${formatCount(amount)}크레딧 ${label}`}
                    </Button>
                    <Button variant="ghost" size="lg" block disabled={sending} onClick={onClose}>
                        닫기
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col gap-4">
                <Facts
                    items={[
                        [`${label}할 크레딧`, formatCount(amount)],
                        ["사용할 수 있는 크레딧", `${formatCount(available)} → ${formatCount(after)}`],
                        ["사유", reason],
                    ]}
                />
                <p className="text-body-sm text-ink-2">
                    크레딧은 트레이너와 연결된 회원이 함께 써요. 회원에게는 숫자가 보이지 않고, 회원 정원은 바뀌지 않아요.
                </p>
            </div>
        </Sheet>
    )
}

/** Read-only. Who was given how much and why, newest first. */
function CreditHistory({ trainerId }: { trainerId: string }) {
    const [page, setPage] = useState(0)
    const load = useCallback((signal: AbortSignal) => creditAdminApi.listHistory(trainerId, page, signal), [trainerId, page])
    const { remote, reload } = useRemote(load)
    const [listRef, focusList] = useFocusTarget<HTMLDivElement>()
    return (
        <div ref={listRef} tabIndex={-1} role="group" aria-label="크레딧 기록">
            <RemoteSection remote={remote} label="크레딧 기록" onRetry={reload}>
                {(data) => (
                    <PagedList
                        data={data}
                        label="크레딧 기록"
                        emptyTitle="크레딧 기록이 없어요"
                        emptyBody="지급하거나 회수하면 여기에 남아요."
                        itemKey={(entry) => entry.adjustmentId}
                        onPage={(next) => {
                            setPage(next)
                            focusList()
                        }}
                    >
                        {(entry) => <CreditEntryView entry={entry} />}
                    </PagedList>
                )}
            </RemoteSection>
        </div>
    )
}

export function CreditEntryView({ entry }: { entry: CreditEntry }) {
    return (
        <div className="flex flex-col gap-3">
            <h3 className="text-body font-bold tabular-nums text-ink">
                {labelOf(CREDIT_KIND_LABEL, entry.kind)} {formatCount(entry.amount)}
            </h3>
            <Facts
                items={[
                    ["시각", formatDateTime(entry.createdAt)],
                    ["처리 뒤 사용할 수 있는 크레딧", formatCount(entry.availableAfter)],
                    ["사유", entry.reason ?? "기록 없음"],
                    ["처리한 관리자 ID", entry.actorId ?? "삭제된 계정"],
                ]}
            />
        </div>
    )
}
