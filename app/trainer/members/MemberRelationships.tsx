"use client"

import { useCallback } from "react"
import privacyApi from "@/app/privacy/trainer/privacyApi"
import { NOTICE_ROWS } from "@/app/privacy/trainer/privacyView"
import { Button, Notice, Section, Sheet, Skeleton, Surface, Tag } from "@/components/ui"
import { trainerErrorMessage } from "../errors"
import { formatKstDate } from "../format"
import { runForAccount } from "../session"
import { ConfirmSheet } from "../shared"
import { type AccountResource, useAccountResource } from "../useAccountResource"
import { LeaveFacts } from "./LeaveFacts"
import relationshipsApi, { type Relationship, type RelationshipList, type Transfer } from "./relationshipsApi"
import { OutcomeNotice, useMembershipAction } from "./useMembershipAction"

type Asked = { kind: "pause" | "release" | "resume"; relationship: Relationship } | { kind: "transfer"; transfer: Transfer & { from: NonNullable<Transfer["from"]> } }

/** What the sheet says. A transfer names both trainers, because the question is which one goes. */
function copyFor(asked: Asked): { title: string; confirmLabel: string; about: string; notes: string[] } {
    if (asked.kind === "transfer") {
        const { partnerAlias, from } = asked.transfer
        return {
            title: "트레이너를 바꿀까요?",
            confirmLabel: "변경에 동의하기",
            about: `지금 ${from.alias} → 새로 ${partnerAlias}`,
            notes: [
                `${partnerAlias} 트레이너가 승인하는 순간 ${from.alias} 트레이너와 연결이 끊겨요. 그 전까지는 지금 그대로예요.`,
                "공유한 기록과 댓글, 코칭 일정은 지워지고 새 트레이너에게 넘어가지 않아요. 기존 트레이너와의 향후 PT는 자동 취소돼요.",
                "내가 쓴 운동·식단 기록과 저장한 루틴은 그대로 남아요.",
                "승인 전에는 동의를 취소할 수 있어요.",
            ],
        }
    }
    const about = `${asked.relationship.partnerAlias} 트레이너`
    if (asked.kind === "pause") {
        return {
            title: "잠시 비활성으로 바꿀까요?",
            confirmLabel: "비활성으로 바꾸기",
            about,
            notes: [
                "트레이너가 내 공유 기록을 볼 수 없고, 코칭과 PT가 닫혀요. 앞으로 잡힌 PT는 자동 취소돼요.",
                "공유 동의와 공유한 기록, 거기 달린 댓글은 지워져요. 다시 활성으로 바꿔도 돌아오지 않아요.",
                "PT 횟수와 받은 루틴, 내가 쓴 기록은 남아요.",
                "다시 활성으로 바꾸려면 트레이너에게 남은 자리가 있어야 해요.",
            ],
        }
    }
    return {
        title: "트레이너와 연결을 끊을까요?",
        confirmLabel: "연결 끊기",
        about,
        notes: ["연결이 바로 끊기고, 공유하던 기록도 더는 보이지 않아요. 앞으로 잡힌 PT는 자동 취소돼요.", "이미 저장한 루틴과 내 기록은 그대로 남아요.", "다시 연결하려면 새 초대를 받거나 다시 신청해야 해요."],
    }
}

/**
 * The member's open connections: one trainer at a time. Pausing, coming back, ending and changing trainers are the member's
 * own decisions, so what may be pressed is what the server listed, and nothing of it happens without a confirmation.
 */
export function MemberRelationships({
    accountId,
    resource,
    onChanged,
    onForbidden,
}: {
    accountId: string
    resource: AccountResource<RelationshipList>
    onChanged: () => void
    onForbidden: () => void
}) {
    const action = useMembershipAction<Asked>(onChanged, onForbidden)
    const asked = action.target
    const list = resource.data
    const open = list?.relationships.filter(({ status }) => status !== "ENDED") ?? []
    const transfers = list?.transfers ?? []

    const confirm = () => {
        if (!asked) return
        if (asked.kind === "transfer") {
            const { applicationId, from, partnerAlias } = asked.transfer
            void action.run(
                "transfer",
                () => relationshipsApi.allowTransfer(accountId, applicationId, from.linkId),
                () => `변경에 동의했어요. ${partnerAlias} 트레이너가 승인하면 바뀌어요.`,
            )
            return
        }
        const { linkId } = asked.relationship
        if (asked.kind === "pause") {
            void action.run(
                "pause",
                () => relationshipsApi.pause(accountId, linkId),
                () => "비활성으로 바꿨어요. 여기에서 언제든지 다시 활성으로 바꿀 수 있어요.",
            )
        } else if (asked.kind === "release") {
            void action.run(
                "release",
                () => relationshipsApi.end(accountId, linkId),
                () => "연결을 끊었어요.",
            )
        }
    }
    const resume = (noticeVersion: string) => {
        if (asked?.kind !== "resume") return
        const { linkId } = asked.relationship
        void action.run(
            "resume",
            () => relationshipsApi.resume(accountId, linkId, noticeVersion),
            () => "다시 활성으로 바꿨어요. 기록 공유는 꺼져 있으니, 공유하려면 기록 공유 화면에서 다시 골라 주세요.",
        )
    }
    const cancelTransfer = ({ applicationId }: Transfer) =>
        void action.run(
            "cancelTransfer",
            () => relationshipsApi.cancelTransfer(accountId, applicationId),
            () => "변경 동의를 취소했어요. 지금 트레이너와 그대로 연결돼 있어요.",
        )

    const copy = asked && asked.kind !== "resume" ? copyFor(asked) : null
    const leaving = asked === null || asked.kind === "resume" ? null : asked.kind === "transfer" ? asked.transfer.from.linkId : asked.relationship.status === "ACTIVE" ? asked.relationship.linkId : null

    return (
        <>
            <ConfirmSheet
                open={copy !== null}
                title={copy?.title ?? ""}
                description={copy?.about ?? ""}
                confirmLabel={copy?.confirmLabel ?? ""}
                danger={asked?.kind === "release" || asked?.kind === "transfer"}
                busy={action.busy}
                onConfirm={confirm}
                onClose={action.close}
            >
                {leaving !== null && <LeaveFacts accountId={accountId} linkId={leaving} viewer="MEMBER" />}
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
                    {copy?.notes.map((note) => (
                        <li key={note}>{note}</li>
                    ))}
                </ul>
            </ConfirmSheet>
            {asked?.kind === "resume" && (
                <ResumeSheet
                    accountId={accountId}
                    alias={asked.relationship.partnerAlias}
                    expected={list?.resumeNoticeVersion ?? null}
                    busy={action.busy}
                    onStale={resource.reload}
                    onConfirm={resume}
                    onClose={action.close}
                />
            )}
            <OutcomeNotice outcome={action.outcome} />

            {resource.error && resource.error !== "notFound" && (
                <Notice tone="danger">
                    <p>트레이너 연결 상태를 불러오지 못했어요. {trainerErrorMessage("load", resource.error)}</p>
                    <Button className="mt-2" loading={resource.loading} onClick={resource.reload}>
                        연결 상태 다시 확인
                    </Button>
                </Notice>
            )}

            {transfers.length > 0 && (
                <Section title="트레이너 변경">
                    {transfers.map((transfer) => (
                        <TransferCard
                            key={transfer.applicationId}
                            transfer={transfer}
                            busy={action.busy}
                            onAllow={(from) => action.ask({ kind: "transfer", transfer: { ...transfer, from } })}
                            onCancel={() => cancelTransfer(transfer)}
                        />
                    ))}
                </Section>
            )}

            {open.length > 0 && (
                <Section title="내 트레이너">
                    {open.some(({ duplicate }) => duplicate) && (
                        <Notice title="트레이너는 한 명만 연결할 수 있어요">
                            계속 함께할 한 명만 남기고 나머지는 연결을 끊어 주세요. 자동으로 끊지는 않아요.
                        </Notice>
                    )}
                    <Surface>
                        <ul className="flex flex-col divide-y divide-hairline">
                            {open.map((relationship) => (
                                <RelationshipRow key={relationship.linkId} relationship={relationship} busy={action.busy} onAsk={(kind) => action.ask({ kind, relationship })} />
                            ))}
                        </ul>
                    </Surface>
                </Section>
            )}
        </>
    )
}

function RelationshipRow({ relationship, busy, onAsk }: { relationship: Relationship; busy: boolean; onAsk: (kind: "pause" | "release" | "resume") => void }) {
    const { status, partnerAlias, startedAt, pausedAt, actions } = relationship
    const paused = status === "PAUSED"
    return (
        <li className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-48">
                <p className="text-body font-bold break-words text-ink">{partnerAlias}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-body-sm text-ink-2 tabular-nums">
                    <Tag>{paused ? "비활성" : "활성"}</Tag>
                    <span>{paused && pausedAt ? `${formatKstDate(pausedAt)}부터` : `${formatKstDate(startedAt)}부터`}</span>
                </p>
                {paused && <p className="mt-1 text-body-sm text-ink-2">지금은 공유, 코칭, PT를 쓸 수 없어요.</p>}
            </div>
            <div className="flex flex-wrap gap-2">
                {actions.includes("RESUME") && (
                    <Button variant="primary" disabled={busy} aria-label={`${partnerAlias}, 다시 활성으로 바꾸기`} onClick={() => onAsk("resume")}>
                        다시 활성으로 바꾸기
                    </Button>
                )}
                {actions.includes("PAUSE") && (
                    <Button variant="ghost" disabled={busy} aria-label={`${partnerAlias}, 비활성으로 바꾸기`} onClick={() => onAsk("pause")}>
                        비활성으로 바꾸기
                    </Button>
                )}
                {actions.includes("END") && (
                    <Button variant="danger-ghost" disabled={busy} aria-label={`${partnerAlias}, 연결 끊기`} onClick={() => onAsk("release")}>
                        연결 끊기
                    </Button>
                )}
            </div>
        </li>
    )
}

function TransferCard({
    transfer: { partnerAlias, from, status },
    busy,
    onAllow,
    onCancel,
}: {
    transfer: Transfer
    busy: boolean
    onAllow: (from: NonNullable<Transfer["from"]>) => void
    onCancel: () => void
}) {
    const approved = status === "APPROVED"
    return (
        <Surface className="flex flex-col gap-3">
            <p className="text-body font-bold break-words text-ink">{from ? `${from.alias} → ${partnerAlias}` : `새로 신청한 ${partnerAlias} 트레이너`}</p>
            <p className="text-body-sm text-ink">
                {from === null
                    ? "연결된 트레이너가 여러 명이에요. 아래에서 한 명만 남기고 연결을 끊으면 변경에 동의할 수 있어요."
                    : approved
                      ? `${partnerAlias} 트레이너의 승인을 기다리고 있어요. 승인되기 전까지 ${from.alias} 트레이너와 그대로 연결돼 있어요.`
                      : `트레이너는 한 명만 연결할 수 있어요. 변경에 동의해야 ${partnerAlias} 트레이너가 신청을 승인할 수 있어요.`}
            </p>
            {approved ? (
                <Button variant="secondary" className="self-start" loading={busy} onClick={onCancel}>
                    변경 동의 취소
                </Button>
            ) : (
                from && (
                    <Button variant="primary" className="self-start" disabled={busy} onClick={() => onAllow(from)}>
                        변경 내용 확인하기
                    </Button>
                )
            )}
        </Surface>
    )
}

/** The service notice has to be read again before coming back, and the version read is the version agreed to. */
function ResumeSheet({
    accountId,
    alias,
    expected,
    busy,
    onStale,
    onConfirm,
    onClose,
}: {
    accountId: string
    alias: string
    /** The version the server wants now. */
    expected: string | null
    busy: boolean
    onStale: () => void
    onConfirm: (noticeVersion: string) => void
    onClose: () => void
}) {
    const load = useCallback((id: string) => runForAccount(id, () => privacyApi.getConsents()), [])
    const consents = useAccountResource(accountId, load)
    const service = consents.data?.consents.find(({ purpose }) => purpose === "SERVICE")
    const current = service !== undefined && service.version === expected
    return (
        <Sheet
            open
            onClose={onClose}
            title="다시 활성으로 바꿀까요?"
            description={`${alias} 트레이너`}
            footer={
                <div className="grid grid-cols-2 gap-2">
                    <Button variant="secondary" size="lg" disabled={busy} onClick={onClose}>
                        닫기
                    </Button>
                    <Button variant="primary" size="lg" loading={busy} disabled={!current} onClick={() => service && onConfirm(service.version)}>
                        동의하고 활성으로
                    </Button>
                </div>
            }
        >
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
                <li>트레이너에게 남은 자리가 있어야 해요.</li>
                <li>코칭과 PT가 다시 열려요. 그 사이 다른 일정과 겹칠 수 있으니 트레이너와 확인해 주세요.</li>
                <li>기록 공유는 꺼진 채로 돌아와요. 공유할 기록은 다시 골라 주세요.</li>
            </ul>
            {service ? (
                <section aria-label="서비스 이용 안내" className="mt-4 rounded-control bg-surface p-4">
                    <h3 className="text-body-sm font-bold text-ink">{service.notice.title}</h3>
                    <dl className="mt-2 flex flex-col gap-2 text-body-sm">
                        {NOTICE_ROWS.map(([key, label]) => (
                            <div key={key}>
                                <dt className="text-caption text-ink-2">{label}</dt>
                                <dd className="text-ink">{service.notice[key]}</dd>
                            </div>
                        ))}
                    </dl>
                    {!current && (
                        <div role="alert" className="mt-3">
                            <p className="text-body-sm text-danger-ink">안내 내용이 바뀌었어요. 새 안내를 읽고 진행해 주세요.</p>
                            <Button
                                className="mt-2"
                                loading={consents.loading}
                                onClick={() => {
                                    consents.reload()
                                    onStale()
                                }}
                            >
                                새 안내 불러오기
                            </Button>
                        </div>
                    )}
                </section>
            ) : consents.loading ? (
                <Skeleton className="mt-4 h-40 w-full" />
            ) : (
                <div className="mt-4">
                    <Notice tone="danger">
                        <p>안내를 불러오지 못해 지금은 바꿀 수 없어요.</p>
                        <Button className="mt-2" onClick={consents.reload}>
                            안내 다시 불러오기
                        </Button>
                    </Notice>
                </div>
            )}
        </Sheet>
    )
}
