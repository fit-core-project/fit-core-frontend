"use client"

import { useState, type FormEvent } from "react"
import { Button, Notice, Section, Surface, Tag, TextField, ToggleChip } from "@/components/ui"
import { OutcomeNotice } from "@/app/trainer/members/useMembershipAction"
import { ConfirmSheet, RefreshButton } from "@/app/trainer/shared"
import { isPtSessionsAvailable } from "./ptSessionApi"
import type { SessionEvent, Summary } from "./ptSessionContract"
import type { Confirmation, HistoryState, PtRole, PtSessionState, PtSessionStore } from "./ptSessionStore"
import { confirmCopy, describeWrite, eventDetail, lessonLabel, MAX_QUANTITY, parseQuantity, REVERSAL_REASONS, reversalBlock } from "./ptSessionText"
import { resetKey, SessionAlerts, SummaryFigures, SummaryGate, usePtSession, type PtSessionProps } from "./PtSummary"

/** PT lesson count of one link: a trainer settles and registers, a member reads the same numbers. */
export function PtSessionPanel(props: PtSessionProps) {
    if (!isPtSessionsAvailable() || !props.linkId || !props.actorKey) return null
    return <ConnectedPanel key={resetKey(props)} {...props} />
}

function ConnectedPanel({ linkId, role, onAccessLost, revision }: PtSessionProps) {
    const { store, state } = usePtSession(linkId, role, onAccessLost, revision)
    return <PtSessionPanelView role={role} state={state} store={store} />
}

export function PtSessionPanelView({ role, state, store }: { role: PtRole; state: PtSessionState; store: PtSessionStore }) {
    const canWrite = role === "TRAINER"
    const locked = state.busy || state.unresolved !== null
    return (
        <Section
            title="PT 수업 관리"
            action={state.summary && <RefreshButton resource={{ loading: state.refreshing, reload: store.reload }} label="PT 수업 횟수" />}
        >
            {canWrite && <ConfirmDialog confirm={state.confirm} busy={state.busy} store={store} />}
            <OutcomeNotice outcome={state.notice} />
            {state.unresolved && (
                <Notice title={`확인할 요청: ${describeWrite(state.unresolved)}`}>
                    <p>같은 요청을 다시 보내 결과를 확인해요. 두 번 처리되지 않아요. 확인하기 전에는 다른 기록을 할 수 없어요.</p>
                    <Button className="mt-2" loading={state.busy} onClick={() => void store.resolve()}>같은 요청으로 결과 확인</Button>
                </Notice>
            )}
            <SummaryGate state={state} reload={store.reload}>
                {(summary) => (
                    <div className="flex min-w-0 flex-col gap-4">
                        <SessionAlerts summary={summary} />
                        <UnprocessedList summary={summary} canWrite={canWrite} locked={locked} store={store} />
                        <SummaryFigures summary={summary} />
                        {/* A new version means the number typed before was used or is outdated. */}
                        {canWrite && <GrantForm key={summary.version} extending={summary.registered !== null} locked={locked} store={store} />}
                        <History history={state.history} remaining={summary.remaining} canWrite={canWrite} locked={locked} store={store} />
                    </div>
                )}
            </SummaryGate>
        </Section>
    )
}

type ActionProps = { canWrite: boolean; locked: boolean; store: PtSessionStore }

function UnprocessedList({ summary, canWrite, locked, store }: ActionProps & { summary: Summary }) {
    const { unprocessed, unprocessedCount } = summary
    if (unprocessedCount === 0) return null
    return (
        <Surface tone="sunken" className="flex flex-col gap-3">
            <h3 className="text-body font-bold text-ink">{canWrite ? "끝난 수업의 결과를 기록해 주세요" : "트레이너가 결과를 기록할 수업"}</h3>
            <ul className="flex flex-col divide-y divide-hairline">
                {unprocessed.map((appointment) => {
                    const label = lessonLabel(appointment)
                    return (
                        <li key={appointment.id} className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0">
                            <span className="min-w-0 flex-1 basis-44 text-body-sm font-bold text-ink tabular-nums">{label}</span>
                            {canWrite && (
                                <span className="flex gap-2">
                                    <Button
                                        disabled={locked}
                                        aria-label={`${label} 불참으로 기록`}
                                        onClick={() => store.ask({ kind: "OUTCOME", appointment, outcome: "NO_SHOW" })}
                                    >
                                        불참
                                    </Button>
                                    <Button
                                        variant="primary"
                                        disabled={locked}
                                        aria-label={`${label} 완료로 기록`}
                                        onClick={() => store.ask({ kind: "OUTCOME", appointment, outcome: "COMPLETED" })}
                                    >
                                        완료
                                    </Button>
                                </span>
                            )}
                        </li>
                    )
                })}
            </ul>
            {unprocessedCount > unprocessed.length && (
                <p className="text-caption text-ink-2">전체 {unprocessedCount}건 중 최근 {unprocessed.length}건이에요. 처리하면 이전 수업이 이어서 보여요.</p>
            )}
        </Surface>
    )
}

function GrantForm({ extending, locked, store }: { extending: boolean; locked: boolean; store: PtSessionStore }) {
    const [text, setText] = useState("")
    const quantity = parseQuantity(text)
    const submit = (event: FormEvent) => {
        event.preventDefault()
        if (quantity !== null) store.ask({ kind: "GRANT", quantity })
    }
    return (
        <Surface>
            <form className="flex flex-col gap-3" onSubmit={submit}>
                <TextField
                    label={extending ? "연장할 횟수" : "등록할 횟수"}
                    hint="결제와는 연결되지 않아요. 이미 완료한 수업은 소급 차감하지 않아요."
                    error={text.trim() !== "" && quantity === null ? `1부터 ${MAX_QUANTITY}까지 숫자로 입력해 주세요.` : undefined}
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={5}
                    readOnly={locked}
                />
                <Button type="submit" disabled={locked || quantity === null}>{extending ? "횟수 연장" : "횟수 등록"}</Button>
            </form>
        </Surface>
    )
}

function History({ history, remaining, canWrite, locked, store }: ActionProps & { history: HistoryState | null; remaining: number | null }) {
    if (!history) return <Button variant="ghost" disabled={locked} onClick={store.openHistory}>수업 기록 보기</Button>
    const { items, hasNext, loading, error } = history
    return (
        <Surface className="flex flex-col gap-3">
            <h3 className="text-body font-bold text-ink">수업 기록</h3>
            {items.length === 0 && !hasNext && <p className="text-body-sm text-ink-2">아직 기록이 없어요.</p>}
            {items.length > 0 && (
                <ul className="flex flex-col divide-y divide-hairline">
                    {items.map((event) => (
                        <EventRow
                            key={event.id}
                            event={event}
                            block={reversalBlock(event, items, remaining)}
                            reversed={items.some((other) => other.reversesId === event.id)}
                            onReverse={canWrite ? () => store.ask({ kind: "REVERSAL", event, reason: null }) : undefined}
                            locked={locked}
                        />
                    ))}
                </ul>
            )}
            {error && <Notice tone="danger" title="기록을 불러오지 못했어요">{error}</Notice>}
            {hasNext && (
                <Button variant="ghost" loading={loading} disabled={locked} onClick={store.moreHistory}>
                    {error ? "다시 불러오기" : items.length === 0 ? "기록 불러오기" : "이전 기록 더 보기"}
                </Button>
            )}
        </Surface>
    )
}

function EventRow({
    event,
    block,
    reversed,
    locked,
    onReverse,
}: {
    event: SessionEvent
    block: ReturnType<typeof reversalBlock>
    reversed: boolean
    locked: boolean
    onReverse?: () => void
}) {
    const { label, when, detail } = eventDetail(event)
    return (
        <li className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-44">
                <p className="flex flex-wrap items-center gap-2 text-body-sm text-ink tabular-nums">
                    <Tag>{label}</Tag>
                    {detail}
                    {reversed && <Tag>정정됨</Tag>}
                </p>
                <time dateTime={event.createdAt} className="mt-1 block text-caption text-ink-2 tabular-nums">{when}</time>
                {onReverse && block === "used" && <p className="text-caption text-ink-2">이미 사용한 횟수가 있어 취소할 수 없어요.</p>}
            </div>
            {onReverse && block === null && (
                <Button variant="danger-ghost" disabled={locked} aria-label={`${when} ${label} 기록 정정하기`} onClick={onReverse}>정정</Button>
            )}
        </li>
    )
}

function ConfirmDialog({ confirm, busy, store }: { confirm: Confirmation | null; busy: boolean; store: PtSessionStore }) {
    const copy = confirm && confirmCopy(confirm)
    const reason = confirm?.intent.kind === "REVERSAL" ? confirm.intent.reason : undefined
    return (
        <ConfirmSheet
            open={confirm !== null}
            title={copy?.title ?? ""}
            description={copy?.description ?? ""}
            confirmLabel={copy?.confirmLabel ?? ""}
            danger={copy?.danger}
            busy={busy}
            error={confirm?.error}
            onConfirm={() => void store.confirm()}
            onClose={store.cancel}
        >
            {reason !== undefined && (
                <div role="group" aria-label="정정 사유" className="mb-3 flex flex-wrap gap-2">
                    {REVERSAL_REASONS.map(({ value, label }) => (
                        <ToggleChip key={value} pressed={value === reason} disabled={busy} onClick={() => store.chooseReason(value)}>{label}</ToggleChip>
                    ))}
                </div>
            )}
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
                {copy?.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
        </ConfirmSheet>
    )
}
