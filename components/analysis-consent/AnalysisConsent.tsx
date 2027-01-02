"use client"

import { useState } from "react"
import { usePathname } from "next/navigation"
import { CheckboxField, OutcomeNotice, RemoteSection, type Outcome } from "@/app/admin/accounts/_components/parts"
import { useFocusTarget, useRemote } from "@/app/admin/accounts/_lib/accessSession"
import { formatDateTime } from "@/app/admin/accounts/_lib/trainerAdminModel"
import SignedInOnly from "@/app/privacy/trainer/SignedInOnly"
import { NOTICE_ROWS } from "@/app/privacy/trainer/privacyView"
import { Button, EmptyState, Section, Sheet, Surface, Tag } from "@/components/ui"
import { useStaffWrite } from "@/hooks/useStaffWrite"
import { staffOptions } from "@/lib/api/staff/staffClient"
import { formatDay } from "@/lib/api/staff/staffHttp"
import {
    ANALYSIS_LABEL,
    consentFailureMessage,
    isStored,
    mayOptIn,
    type AnalysisConsentEntry,
    type AnalysisConsentOverview,
    type AnalysisConsentState,
    type AnalysisEndReason,
    type AnalysisPurpose,
} from "./analysisConsentApi"
import consentApi from "./analysisConsentClient"

const loadOverview = (signal: AbortSignal) => consentApi.getOverview(signal)

/**
 * Stands on its own: put it on any page and it asks for the login itself, starts over for another account, and stays shut
 * for the demo and for test roles. It needs no other consent and changes none.
 */
export default function AnalysisConsent() {
    const pathname = usePathname()
    return (
        <SignedInOnly returnPath={pathname}>
            <ConsentBoard />
        </SignedInOnly>
    )
}

function ConsentBoard() {
    const { remote, reload } = useRemote(loadOverview)
    const { busy, send } = useStaffWrite()
    /** What the last change answered. Newer than what was loaded. */
    const [changed, setChanged] = useState<AnalysisConsentOverview | null>(null)
    const [pending, setPending] = useState<{ purpose: AnalysisPurpose; choice: Choice } | null>(null)
    const [withdrawing, setWithdrawing] = useState<AnalysisPurpose | null>(null)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [outcomeRef, focusOutcome] = useFocusTarget<HTMLDivElement>()

    const change = async ({ purpose }: AnalysisConsentState, choice: Choice, request: () => Promise<AnalysisConsentOverview>, done: Outcome) => {
        setPending({ purpose, choice })
        const sent = await send(request)
        if (!sent) return
        setPending(null)
        if (sent.ok) {
            setChanged(sent.value)
            setOutcome(done)
        } else {
            setOutcome({ tone: "danger", ...consentFailureMessage(sent.error) })
            // Refused or unclear either way: show what the server has now, so nothing on screen is a guess.
            setChanged(null)
            reload()
        }
        focusOutcome()
    }

    const withdraw = (state: AnalysisConsentState) => {
        setWithdrawing(null)
        void change(state, "withdraw", () => consentApi.withdraw(state.purpose), {
            tone: "info",
            title: `${ANALYSIS_LABEL[state.purpose]} 동의를 철회했어요`,
            body: "지금부터 새로 만드는 집계에는 들어가지 않아요.",
        })
    }

    const optIn = (state: AnalysisConsentState) => {
        if (!mayOptIn(state)) return
        void change(state, "optIn", () => consentApi.grant(state.purpose, state.version), {
            tone: "info",
            title: `${ANALYSIS_LABEL[state.purpose]}에 동의했어요`,
            body: "언제든 이곳에서 철회할 수 있어요.",
        })
    }

    if (staffOptions.isIsolated()) {
        return <EmptyState title="이전 화면에서는 바꿀 수 없어요" body="분석 동의는 실제 회원 계정에서만 선택할 수 있어요." />
    }
    return (
        <div className="flex flex-col gap-6">
            <div ref={outcomeRef} tabIndex={-1} className="outline-none empty:hidden">
                <OutcomeNotice outcome={outcome} />
            </div>
            <RemoteSection remote={changed ? { phase: "ready", data: changed } : remote} label="분석 동의" onRetry={reload}>
                {(overview) => {
                    if (!overview) return <EmptyState title="아직 받지 않는 동의예요" body="분석 동의가 시작되면 이곳에서 선택할 수 있어요." />
                    const target = overview.consents.find((state) => state.purpose === withdrawing)
                    // Someone who can neither agree nor withdraw has nothing to decide here.
                    if (overview.consents.every((state) => !state.available && !isStored(state))) {
                        return <EmptyState title="선택할 동의가 없어요" body="분석 동의는 일반 회원 계정에서만 받아요." />
                    }
                    return (
                        <>
                            <p className="max-w-[60ch] text-body text-ink">
                                모두 선택 사항이에요. 동의하지 않아도 앱의 모든 기능을 그대로 쓸 수 있고, 분야마다 따로 정할 수 있어요.
                            </p>
                            {overview.consents.map((state) => (
                                <ConsentCard
                                    // A box ticked for one notice never carries over to the next.
                                    key={[state.purpose, state.version, state.granted, state.reconsentRequired].join(":")}
                                    state={state}
                                    busy={busy}
                                    pending={pending?.purpose === state.purpose ? pending.choice : null}
                                    onOptIn={() => optIn(state)}
                                    onWithdraw={() => setWithdrawing(state.purpose)}
                                />
                            ))}
                            <History entries={overview.history} />
                            <Sheet
                                open={Boolean(target)}
                                onClose={() => setWithdrawing(null)}
                                title="동의를 철회할까요?"
                                description={target && ANALYSIS_LABEL[target.purpose]}
                                footer={
                                    <div className="grid grid-cols-2 gap-2">
                                        <Button size="lg" onClick={() => setWithdrawing(null)}>
                                            그대로 두기
                                        </Button>
                                        <Button size="lg" variant="danger" onClick={() => target && withdraw(target)}>
                                            철회하기
                                        </Button>
                                    </div>
                                }
                            >
                                <div className="flex flex-col gap-2 text-body-sm text-ink">
                                    {target?.notice && <p className="whitespace-pre-line">{target.notice.withdrawal}</p>}
                                    <p>나중에 다시 동의하면 그 뒤의 기록부터 새로 세고, 그전 기록은 쓰지 않아요.</p>
                                </div>
                            </Sheet>
                        </>
                    )
                }}
            </RemoteSection>
        </div>
    )
}

const statusLabel = (state: AnalysisConsentState): string => (state.granted ? "동의함" : isStored(state) ? "효력 없음" : "동의 안 함")

type Choice = "optIn" | "withdraw"

type ConsentCardProps = {
    state: AnalysisConsentState
    busy: boolean
    /** Which of the two buttons waits for its answer. */
    pending: Choice | null
    onOptIn: () => void
    onWithdraw: () => void
}

function ConsentCard({ state, busy, pending, onOptIn, onWithdraw }: ConsentCardProps) {
    const [confirmed, setConfirmed] = useState(false)
    const [missing, setMissing] = useState(false)
    const { granted, notice, grantedAt, countedFrom } = state
    const label = ANALYSIS_LABEL[state.purpose]

    return (
        <Section title={label} action={<Tag>{statusLabel(state)}</Tag>}>
            <Surface className="flex flex-col gap-4">
                {granted && (
                    <p className="text-body-sm text-ink">
                        {grantedAt && `${formatDateTime(grantedAt)}에 동의했어요. `}
                        {countedFrom && `${formatDay(countedFrom)}부터 새로 남긴 기록만 집계에 들어가요.`}
                    </p>
                )}
                {!granted && isStored(state) && (
                    <p className="text-body-sm text-ink">안내 내용이나 계정 상태가 바뀌어 예전 동의는 효력이 없어요. 지금은 집계에 들어가지 않아요.</p>
                )}
                {notice ? (
                    <div className="text-body-sm">
                        <h3 className="font-bold text-ink">{notice.title}</h3>
                        <dl className="mt-3 flex flex-col gap-3">
                            {NOTICE_ROWS.map(([key, name]) => (
                                <div key={key} className="flex flex-col gap-0.5">
                                    <dt className="font-bold text-ink">{name}</dt>
                                    <dd className="whitespace-pre-line text-ink-2">{notice[key]}</dd>
                                </div>
                            ))}
                        </dl>
                    </div>
                ) : (
                    <p className="text-body-sm text-ink">안내문을 확인할 수 없어 새 동의를 받지 않아요.</p>
                )}
                {mayOptIn(state) && (
                    <>
                        <CheckboxField
                            label={`위 내용을 읽었고 ${label}에 동의해요`}
                            hint="동의한 다음 주 월요일부터 새로 남긴 기록만 써요. 이미 남긴 기록은 쓰지 않아요."
                            checked={confirmed}
                            disabled={busy}
                            error={missing ? "내용을 읽고 체크해야 동의할 수 있어요." : undefined}
                            onChange={(checked) => {
                                setConfirmed(checked)
                                setMissing(false)
                            }}
                        />
                        <Button
                            variant="primary"
                            size="lg"
                            block
                            loading={pending === "optIn"}
                            disabled={busy}
                            aria-label={`${label} 동의하기`}
                            onClick={() => (confirmed ? onOptIn() : setMissing(true))}
                        >
                            동의하기
                        </Button>
                    </>
                )}
                {isStored(state) && (
                    <Button size="lg" block loading={pending === "withdraw"} disabled={busy} aria-label={`${label} 동의 철회하기`} onClick={onWithdraw}>
                        동의 철회하기
                    </Button>
                )}
            </Surface>
        </Section>
    )
}

const END_LABEL: Record<AnalysisEndReason, string> = { USER: "직접 철회", LAPSED: "새 동의로 바뀜" }

function History({ entries }: { entries: AnalysisConsentEntry[] }) {
    if (entries.length === 0) return null
    return (
        <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-body-sm font-bold text-ink">동의 기록 보기</summary>
            <ul className="divide-y divide-hairline border-y border-hairline text-body-sm">
                {entries.map((entry) => (
                    <li key={`${entry.purpose}:${entry.grantedAt}`} className="py-3">
                        <p className="font-bold text-ink">{ANALYSIS_LABEL[entry.purpose]}</p>
                        <p className="tabular-nums text-ink-2">
                            {formatDateTime(entry.grantedAt)} 동의
                            {entry.endedAt && `, ${formatDateTime(entry.endedAt)} ${entry.endReason ? END_LABEL[entry.endReason] : "끝남"}`}
                        </p>
                        {entry.version && <p className="text-ink-2">안내문 버전 {entry.version}</p>}
                    </li>
                ))}
            </ul>
        </details>
    )
}
