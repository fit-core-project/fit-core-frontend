"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft } from "lucide-react"
import { Button, Notice, Section, Surface } from "@/components/ui"
import { shownAccount, useFocusTarget, useRemote } from "../_lib/accessSession"
import { toTrainerAdminError, type AccountLink, type AccountSummary, type ActionResult } from "../_lib/trainerAdminApi"
import trainerAdminApi from "../_lib/trainerAdminClient"
import {
    ACCOUNT_STATUS_LABEL,
    DECISION,
    LINK_STATUS_LABEL,
    ROLE_LABEL,
    TRAINER_STATUS_LABEL,
    UNCONFIRMED,
    accountName,
    availableActions,
    canEditCapacity,
    countLabel,
    formatDateTime,
    labelOf,
    type AccountAction,
} from "../_lib/trainerAdminModel"
import AuditLogList from "./AuditLogList"
import CapacitySection from "./CapacitySection"
import { useDecision, type DecisionInput } from "./DecisionSheet"
import { Facts, OutcomeNotice, RemoteSection, type Outcome } from "./parts"

type AccountDetailProps = {
    /** The account as the list showed it. */
    summary: AccountSummary
    /** `changed` is true when a decision was sent, so the list behind may be out of date. */
    onBack: (changed: boolean) => void
}

export default function AccountDetail({ summary, onBack }: AccountDetailProps) {
    const { accountId } = summary
    const load = useCallback((signal: AbortSignal) => trainerAdminApi.getAccount(accountId, signal), [accountId])
    const { remote, reload } = useRemote(load)
    /** Stands in for the detail endpoint. Null after a decision whose result is unclear, so nothing stale is acted on. */
    const [confirmed, setConfirmed] = useState<AccountSummary | null>(summary)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [decisions, setDecisions] = useState(0)
    const [outcomeRef, focusOutcome] = useFocusTarget<HTMLDivElement>()
    const headingRef = useRef<HTMLHeadingElement>(null)
    const shown = shownAccount(remote, confirmed)

    useEffect(() => headingRef.current?.focus(), [])

    const { ask, sheet } = useDecision((result) => {
        setOutcome(result)
        setDecisions((count) => count + 1)
        reload()
        focusOutcome()
    })

    const send = (kind: AccountAction, { reasonCode, restoreTrainer }: DecisionInput): Promise<ActionResult> => {
        if (kind === "suspend") return trainerAdminApi.suspendAccount(accountId, reasonCode)
        if (kind === "restore") return trainerAdminApi.restoreAccount(accountId, reasonCode, restoreTrainer)
        return trainerAdminApi.revokeTrainer(accountId, reasonCode)
    }

    const decide = (account: AccountSummary, kind: AccountAction) =>
        ask({
            kind,
            targetLabel: `${accountName(account)} (${account.maskedEmail ?? "이메일 비공개"})`,
            offerTrainerRestore: kind === "restore" && account.trainerStatus === "SUSPENDED",
            submit: async (input) => {
                try {
                    const result = await send(kind, input)
                    // The decision ended links, so an earlier count no longer holds.
                    setConfirmed(result.account ? { ...account, ...result.account, activeLinkCount: null } : null)
                    return result
                } catch (cause) {
                    const { kind: failure } = toTrainerAdminError(cause)
                    if (failure !== "invalid" && failure !== "rate-limited") setConfirmed(null)
                    throw cause
                }
            },
        })

    return (
        <div className="flex flex-col gap-6">
            <div>
                <Button
                    variant="ghost"
                    className="-ml-3"
                    icon={<ArrowLeft className="size-4" aria-hidden />}
                    onClick={() => onBack(decisions > 0)}
                >
                    계정 목록
                </Button>
                <h2 ref={headingRef} tabIndex={-1} className="mt-2 text-title font-bold text-ink">
                    계정 상세
                </h2>
            </div>

            <div ref={outcomeRef} tabIndex={-1}>
                <OutcomeNotice outcome={outcome} />
            </div>

            {shown ? (
                <>
                    <Surface className="flex flex-col gap-5">
                        <AccountFacts account={shown.account} />
                        <AccountActions account={shown.account} onDecide={(kind) => decide(shown.account, kind)} />
                    </Surface>

                    {shown.account.role === "TRAINER" && (
                        <CapacitySection key={decisions} accountId={accountId} editable={canEditCapacity(shown.account)} />
                    )}

                    <Section title="연결 현황">
                        {shown.links ? (
                            <>
                                <p className="text-body-sm text-ink-2">공유는 개수만 보여요. 공유한 기록의 종류와 내용은 볼 수 없어요.</p>
                                <LinkList links={shown.links} />
                            </>
                        ) : (
                            <Notice title="연결 현황을 불러오지 못했어요">
                                <p>위 정보는 계정 목록이나 마지막 처리 결과에서 확인한 내용이에요.</p>
                                <Button className="mt-2" onClick={reload}>
                                    다시 시도
                                </Button>
                            </Notice>
                        )}
                    </Section>
                </>
            ) : (
                <RemoteSection remote={remote} label="계정 상세" onRetry={reload}>
                    {() => null}
                </RemoteSection>
            )}

            <AccountAudit accountId={accountId} version={decisions} />
            {sheet}
        </div>
    )
}

export function AccountFacts({ account }: { account: AccountSummary }) {
    return (
        <Facts
            items={[
                ["닉네임", accountName(account)],
                ["이메일", account.maskedEmail ?? "비공개"],
                ["계정 상태", labelOf(ACCOUNT_STATUS_LABEL, account.status)],
                ["역할", labelOf(ROLE_LABEL, account.role)],
                ["트레이너 자격", labelOf(TRAINER_STATUS_LABEL, account.trainerStatus)],
                ...(account.activeLinkCount === null
                    ? []
                    : [["활성 연결", countLabel(account.activeLinkCount, "개")] as [string, string]]),
                ["가입 시각", formatDateTime(account.createdAt)],
                ["계정 ID", account.accountId],
            ]}
        />
    )
}

export function AccountActions({ account, onDecide }: { account: AccountSummary; onDecide: (kind: AccountAction) => void }) {
    const actions = availableActions(account)
    if (actions.length === 0) {
        return (
            <p className="text-body-sm text-ink-2">
                {account.role === "ADMIN" ? "관리자 계정은 이 화면에서 바꿀 수 없어요." : "지금 상태에서는 할 수 있는 작업이 없어요."}
            </p>
        )
    }
    return (
        <div className="flex flex-wrap gap-2">
            {actions.map((kind) => (
                <Button key={kind} variant={DECISION[kind].danger ? "danger-ghost" : "secondary"} onClick={() => onDecide(kind)}>
                    {ACTION_LABEL[kind]}
                </Button>
            ))}
        </div>
    )
}

const ACTION_LABEL: Record<AccountAction, string> = {
    suspend: "계정 정지",
    restore: "계정 복구",
    revoke: "트레이너 자격 취소",
}

function LinkList({ links }: { links: AccountLink[] }) {
    if (links.length === 0) return <p className="text-body-sm text-ink">연결이 없어요.</p>
    return (
        <ul aria-label="연결 목록" className="flex flex-col gap-3">
            {links.map((link) => (
                <li key={link.linkId} className="rounded-panel border border-hairline p-4 sm:p-5">
                    <Facts
                        items={[
                            ["상대", link.counterpartNickname ?? "닉네임 없음"],
                            ["상대 역할", counterpartRole(link.accountIsTrainer)],
                            ["연결 상태", labelOf(LINK_STATUS_LABEL, link.status)],
                            ["활성 공유", countLabel(link.activeShareCount, "개")],
                            ["연결 시각", formatDateTime(link.linkedAt)],
                            ...(link.status === "ENDED" ? [["끝난 시각", formatDateTime(link.endedAt)] as [string, string]] : []),
                            ["상대 계정 ID", link.counterpartAccountId ?? UNCONFIRMED],
                        ]}
                    />
                </li>
            ))}
        </ul>
    )
}

function counterpartRole(accountIsTrainer: boolean | null): string {
    if (accountIsTrainer === null) return UNCONFIRMED
    return accountIsTrainer ? "회원" : "트레이너"
}

/** Loaded on request, and again when `version` changes after a decision. */
function AccountAudit({ accountId, version }: { accountId: string; version: number }) {
    const [open, setOpen] = useState(false)
    const filter = useMemo(() => ({ targetId: accountId }), [accountId])
    return (
        <Section
            title="이 계정의 관리 이력"
            action={
                <Button aria-expanded={open} onClick={() => setOpen((value) => !value)}>
                    {open ? "이력 접기" : "이력 보기"}
                </Button>
            }
        >
            {open && <AuditLogList key={version} filter={filter} />}
        </Section>
    )
}
