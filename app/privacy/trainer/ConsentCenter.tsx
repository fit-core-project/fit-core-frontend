"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button, Notice, Section, Sheet, Skeleton, Surface, Tag } from "@/components/ui"
import privacyApi, { type ConsentOverview, type ConsentPurpose, type ConsentState } from "./privacyApi"
import {
    NOTICE_ROWS,
    PURPOSE_LABEL,
    cardKey,
    consentErrorMessage,
    formatKst,
    grantStatus,
    httpStatus,
    statusLabel,
    type GrantStatus,
} from "./privacyView"

type Action = "grant" | "withdraw"

export default function ConsentCenter() {
    const [overview, setOverview] = useState<ConsentOverview | null>(null)
    const [loadError, setLoadError] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const [busy, setBusy] = useState<{ purpose: ConsentPurpose; action: Action } | null>(null)
    const [withdrawing, setWithdrawing] = useState<ConsentPurpose | null>(null)

    useEffect(() => {
        let cancelled = false
        privacyApi
            .getConsents()
            .then((data) => {
                if (cancelled) return
                setOverview(data)
                setLoadError(false)
            })
            .catch(() => {
                if (!cancelled) setLoadError(true)
            })
        return () => {
            cancelled = true
        }
    }, [attempt])

    const change = async ({ purpose, version, notice }: ConsentState, action: Action) => {
        if (busy) return
        setBusy({ purpose, action })
        try {
            setOverview(await (action === "grant" ? privacyApi.grant(purpose, version) : privacyApi.withdraw(purpose)))
            toast.success(action === "grant" ? `${notice.title}에 동의했어요.` : `${notice.title} 동의를 철회했어요.`)
        } catch (error) {
            // A 401 already shows its own message and logs out (AxiosController).
            if (httpStatus(error) !== 401) toast.error(consentErrorMessage(error))
            if (httpStatus(error) === 409) setAttempt((n) => n + 1)
        } finally {
            setBusy(null)
        }
    }

    if (!overview) {
        return loadError ? (
            <Notice tone="danger" title="동의 내용을 불러오지 못했어요">
                <Button
                    className="mt-2"
                    onClick={() => {
                        setLoadError(false)
                        setAttempt((n) => n + 1)
                    }}
                >
                    다시 불러오기
                </Button>
            </Notice>
        ) : (
            <Skeleton className="h-60 rounded-panel" />
        )
    }

    const target = overview.consents.find((state) => state.purpose === withdrawing)

    return (
        <div className="flex flex-col gap-6">
            {overview.consents.map((state) => (
                <ConsentCard
                    key={cardKey(state, overview.consents)}
                    state={state}
                    status={grantStatus(state, overview.consents)}
                    pending={busy?.purpose === state.purpose ? busy.action : null}
                    disabled={busy !== null}
                    onGrant={() => void change(state, "grant")}
                    onWithdraw={() => setWithdrawing(state.purpose)}
                />
            ))}

            {overview.history.length > 0 && (
                <Section title="동의 이력">
                    <ul className="flex flex-col gap-2 text-body-sm text-ink-2">
                        {overview.history.map((entry) => (
                            <li key={`${entry.occurredAt}:${entry.purpose}:${entry.action}`}>
                                {formatKst(entry.occurredAt)} · {PURPOSE_LABEL[entry.purpose]} ·{" "}
                                {entry.action === "GRANTED" ? "동의" : "철회"} · 안내문 {entry.version}
                            </li>
                        ))}
                    </ul>
                </Section>
            )}

            <Sheet
                open={Boolean(target)}
                onClose={() => setWithdrawing(null)}
                title="동의를 철회할까요?"
                description={target?.notice.title}
                footer={
                    <div className="grid grid-cols-2 gap-2">
                        <Button onClick={() => setWithdrawing(null)}>취소</Button>
                        <Button
                            variant="danger"
                            onClick={() => {
                                if (!target) return
                                setWithdrawing(null)
                                void change(target, "withdraw")
                            }}
                        >
                            철회하기
                        </Button>
                    </div>
                }
            >
                <p className="text-body-sm text-ink-2">{target?.notice.withdrawal}</p>
                {target?.purpose === "SERVICE" && <p className="mt-2 text-body-sm font-bold text-ink">앞으로 잡힌 PT는 자동 취소돼요.</p>}
            </Sheet>
        </div>
    )
}

type ConsentCardProps = {
    state: ConsentState
    status: GrantStatus
    pending: Action | null
    disabled: boolean
    onGrant: () => void
    onWithdraw: () => void
}

function ConsentCard({ state, status, pending, disabled, onGrant, onWithdraw }: ConsentCardProps) {
    const [checked, setChecked] = useState(false)

    return (
        <Section title={state.notice.title} action={<Tag>{statusLabel(state)}</Tag>}>
            <Surface className="flex flex-col gap-4">
                <dl className="flex flex-col gap-3 text-body-sm">
                    {NOTICE_ROWS.map(([key, label]) => (
                        <div key={key} className="flex flex-col gap-0.5">
                            <dt className="font-bold text-ink">{label}</dt>
                            <dd className="text-ink-2">{state.notice[key]}</dd>
                        </div>
                    ))}
                </dl>

                {state.reconsentRequired && (
                    <p className="text-body-sm text-ink">
                        안내 내용이나 계정 상태가 바뀌어 예전 동의는 효력이 없어요.
                        {status !== "closed" && " 계속 쓰려면 다시 동의해 주세요."}
                    </p>
                )}
                {status === "blocked" && (
                    <p className="text-body-sm text-ink-2">먼저 {PURPOSE_LABEL.SERVICE}에 동의하면 선택할 수 있어요.</p>
                )}
                {status === "closed" && <p className="text-body-sm text-ink-2">지금은 새로 동의를 받지 않아요.</p>}

                {status === "open" && (
                    <>
                        <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
                            <input
                                type="checkbox"
                                className="size-5 shrink-0"
                                checked={checked}
                                onChange={(event) => setChecked(event.target.checked)}
                            />
                            위 내용을 확인했고 {state.notice.title}에 동의해요.
                        </label>
                        <Button
                            variant="primary"
                            block
                            disabled={!checked || disabled}
                            loading={pending === "grant"}
                            onClick={onGrant}
                        >
                            동의하기
                        </Button>
                    </>
                )}

                {(state.granted || state.reconsentRequired) && (
                    <>
                        {state.grantedAt && (
                            <p className="text-caption text-ink-2">{formatKst(state.grantedAt)}에 동의했어요.</p>
                        )}
                        <Button
                            block
                            disabled={disabled}
                            loading={pending === "withdraw"}
                            aria-label={`${state.notice.title} 동의 철회`}
                            onClick={onWithdraw}
                        >
                            동의 철회
                        </Button>
                    </>
                )}
            </Surface>
        </Section>
    )
}
