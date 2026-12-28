"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft } from "lucide-react"
import { Button, Section, Surface } from "@/components/ui"
import { useFocusTarget, useRemote } from "../_lib/accessSession"
import type { AccountDetail as Account, AccountLink } from "../_lib/trainerAdminApi"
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
    countLabel,
    formatDateTime,
    labelOf,
    type AccountAction,
} from "../_lib/trainerAdminModel"
import AuditLogList from "./AuditLogList"
import { useDecision } from "./DecisionSheet"
import { Facts, OutcomeNotice, RemoteSection, type Outcome } from "./parts"

type AccountDetailProps = {
    accountId: string
    /** `changed` is true when a decision was sent, so the list behind may be out of date. */
    onBack: (changed: boolean) => void
}

export default function AccountDetail({ accountId, onBack }: AccountDetailProps) {
    const load = useCallback((signal: AbortSignal) => trainerAdminApi.getAccount(accountId, signal), [accountId])
    const { remote, reload } = useRemote(load)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [decisions, setDecisions] = useState(0)
    const [outcomeRef, focusOutcome] = useFocusTarget<HTMLDivElement>()
    const headingRef = useRef<HTMLHeadingElement>(null)

    useEffect(() => headingRef.current?.focus(), [])

    const { ask, sheet } = useDecision((result) => {
        setOutcome(result)
        setDecisions((count) => count + 1)
        reload()
        focusOutcome()
    })

    const decide = (account: Account, kind: AccountAction) =>
        ask({
            kind,
            targetLabel: `${accountName(account)} (${account.maskedEmail ?? "이메일 비공개"})`,
            offerTrainerRestore: kind === "restore" && account.trainerStatus === "SUSPENDED",
            submit: ({ reasonCode, restoreTrainer }) => {
                if (kind === "suspend") return trainerAdminApi.suspendAccount(accountId, reasonCode)
                if (kind === "restore") return trainerAdminApi.restoreAccount(accountId, reasonCode, restoreTrainer)
                return trainerAdminApi.revokeTrainer(accountId, reasonCode)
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

            <RemoteSection remote={remote} label="계정 상세" onRetry={reload}>
                {(account) => (
                    <>
                        <Surface className="flex flex-col gap-5">
                            <Facts
                                items={[
                                    ["닉네임", accountName(account)],
                                    ["이메일", account.maskedEmail ?? "비공개"],
                                    ["계정 상태", labelOf(ACCOUNT_STATUS_LABEL, account.status)],
                                    ["역할", labelOf(ROLE_LABEL, account.role)],
                                    ["트레이너 자격", labelOf(TRAINER_STATUS_LABEL, account.trainerStatus)],
                                    ["활성 연결", countLabel(account.activeLinkCount, "개")],
                                    ["가입 시각", formatDateTime(account.createdAt)],
                                    ["계정 ID", account.accountId],
                                ]}
                            />
                            <AccountActions account={account} onDecide={(kind) => decide(account, kind)} />
                        </Surface>

                        <Section title="연결 현황">
                            <p className="text-body-sm text-ink-2">공유는 개수만 보여요. 공유한 기록의 종류와 내용은 볼 수 없어요.</p>
                            <LinkList links={account.links} />
                        </Section>
                    </>
                )}
            </RemoteSection>

            <AccountAudit accountId={accountId} version={decisions} />
            {sheet}
        </div>
    )
}

export function AccountActions({ account, onDecide }: { account: Account; onDecide: (kind: AccountAction) => void }) {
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

/**
 * Loaded on request, and again when `version` changes after a decision.
 * Decisions on applications are filed under the application id, so they are not listed here.
 */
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
            <p className="text-body-sm text-ink-2">신청 승인과 거절은 관리 이력 메뉴에서 확인할 수 있어요.</p>
            {open && <AuditLogList key={version} filter={filter} />}
        </Section>
    )
}
