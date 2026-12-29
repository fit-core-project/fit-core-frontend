"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft } from "lucide-react"
import { Button, Notice, Section, Surface } from "@/components/ui"
import { decodeSession } from "@/app/trainer/session"
import { useAuthStore } from "@/store/authStore"
import { shownAccount, useAccess, useFocusTarget, useRemote } from "../_lib/accessSession"
import { endingLinks } from "../_lib/consoleModel"
import { changeRoleAs } from "../_lib/roleChange"
import { TrainerAdminError, toTrainerAdminError, type AccountLink, type AccountSummary, type ActionResult } from "../_lib/trainerAdminApi"
import trainerAdminApi from "../_lib/trainerAdminClient"
import {
    ACCOUNT_STATUS_LABEL,
    DECISION,
    LINK_STATUS_LABEL,
    ROLE_LABEL,
    TRAINER_STATUS_LABEL,
    UNCONFIRMED,
    accountName,
    actionsNote,
    availableActions,
    canEditCapacity,
    countLabel,
    formatDateTime,
    isRoleAction,
    labelOf,
    trainerRestore,
    type Actor,
    type DecisionKind,
} from "../_lib/trainerAdminModel"
import AuditLogList from "./AuditLogList"
import CapacitySection from "./CapacitySection"
import CreditSection from "./CreditSection"
import { useDecision, type DecisionInput } from "./DecisionSheet"
import { Facts, OutcomeNotice, RemoteSection, type Outcome } from "./parts"

type AccountDetailProps = {
    /** The account as the list showed it. */
    summary: AccountSummary
    /** `changed` is true when a decision was sent, so the list behind may be out of date. */
    onBack: (changed: boolean) => void
    /** The list that the account was opened from. */
    backLabel?: string
}

export default function AccountDetail({ summary, onBack, backLabel = "계정 목록" }: AccountDetailProps) {
    const { accountId } = summary
    /** The login that opened this screen. A role change is sent only while requests still run as it. */
    const token = useAuthStore((state) => state.token)
    const { access } = useAccess()
    const actor: Actor = { accountId: decodeSession(token)?.accountId ?? null, owner: access.owner }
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

    const send = async (
        account: AccountSummary,
        kind: DecisionKind,
        { reasonCode, restoreTrainer }: DecisionInput,
    ): Promise<ActionResult> => {
        if (isRoleAction(kind)) {
            await changeRoleAs(actor, account, kind)
            // 204 describes no account, so nothing is shown as confirmed until the detail has loaded again.
            return { changed: true }
        }
        if (!reasonCode) throw new TrainerAdminError("invalid")
        return kind === "suspend"
            ? trainerAdminApi.suspendAccount(accountId, reasonCode)
            : trainerAdminApi.restoreAccount(accountId, reasonCode, restoreTrainer)
    }

    const decide = (account: AccountSummary, links: AccountLink[] | null, kind: DecisionKind) =>
        ask({
            kind,
            targetLabel: `${accountName(account)} (${account.maskedEmail ?? "이메일 비공개"})`,
            currentRole: account.role,
            trainerRestore: kind === "restore" ? trainerRestore(actor, account) : undefined,
            endingLinks: kind === "restore" ? undefined : endingLinks(links),
            submit: async (input) => {
                try {
                    const result = await send(account, kind, input)
                    // The decision ended links, so an earlier count no longer holds.
                    setConfirmed(result.account ? { ...account, ...result.account, activeLinkCount: null } : null)
                    return result
                } catch (cause) {
                    const { kind: failure } = toTrainerAdminError(cause)
                    if (failure !== "rate-limited" && (failure !== "invalid" || isRoleAction(kind))) setConfirmed(null)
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
                    {backLabel}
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
                        <AccountActions actor={actor} account={shown.account} onDecide={(kind) => decide(shown.account, shown.links, kind)} />
                    </Surface>

                    {shown.account.role === "TRAINER" && (
                        <div key={decisions} className="grid gap-6 lg:grid-cols-2 lg:items-start">
                            <CapacitySection accountId={accountId} editable={canEditCapacity(shown.account)} />
                            <CreditSection actor={actor} trainerId={accountId} trainerName={accountName(shown.account)} />
                        </div>
                    )}

                    <Section title="연결 현황">
                        <p className="text-body-sm text-ink-2">
                            관리자가 트레이너와 회원을 직접 연결할 수는 없어요. 회원이 신청하고 트레이너가 승인하면 연결돼요.
                        </p>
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
                ["역할", `${labelOf(ROLE_LABEL, account.role)}${account.owner ? " (소유자)" : ""}`],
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

type AccountActionsProps = {
    actor: Actor
    account: AccountSummary
    onDecide: (kind: DecisionKind) => void
}

export function AccountActions({ actor, account, onDecide }: AccountActionsProps) {
    const actions = availableActions(actor, account)
    const note = actionsNote(actor, account)
    return (
        <div className="flex flex-col gap-2">
            {actions.length > 0 && (
                <div className="flex flex-wrap gap-2">
                    {actions.map((kind) => (
                        <Button
                            key={kind}
                            variant={kind === "grant" ? "primary" : DECISION[kind].danger ? "danger-ghost" : "secondary"}
                            onClick={() => onDecide(kind)}
                        >
                            {ACTION_LABEL[kind]}
                        </Button>
                    ))}
                </div>
            )}
            {note && <p className="text-body-sm text-ink-2">{note}</p>}
        </div>
    )
}

const ACTION_LABEL: Record<DecisionKind, string> = {
    grant: "트레이너로 변경",
    grantAdmin: "관리자로 변경",
    demote: "일반 회원으로 변경",
    suspend: "계정 정지",
    restore: "계정 복구",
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
