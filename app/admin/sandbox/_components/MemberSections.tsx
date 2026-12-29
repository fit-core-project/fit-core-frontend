"use client"

import { useState, type FormEvent } from "react"
import { formatKstDate, INVITE_CODE_MAX_LENGTH, normalizeInviteCode } from "@/app/trainer/format"
import type { Membership } from "@/app/trainer/members/membersApi"
import { appliedMessage, filterMemberships, STATUS_LABEL, upsertMembership } from "@/app/trainer/members/membersModel"
import { OutcomeNotice, useMembershipAction } from "@/app/trainer/members/useMembershipAction"
import { ConfirmSheet, RefreshButton, ResourceView } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { Button, EmptyState, Section, Surface, Tag, TextField } from "@/components/ui"
import type { PersonaSession } from "../_lib/sandboxSession"

type Leaving = { kind: "cancel" | "release"; application: Membership }

const LEAVE = {
    cancel: { title: "신청을 취소할까요?", label: "신청 취소", done: "신청을 취소했어요." },
    release: { title: "트레이너와 연결을 끊을까요?", label: "연결 끊기", done: "연결을 끊었어요." },
} as const

/** A refusal closes the whole persona (sandboxSession.ts), so there is nothing left to do here. */
const closedElsewhere = () => {}

/** `onLinksChanged` runs after a release, also when its answer was lost. */
export function MemberSections({ session, onLinksChanged }: { session: PersonaSession; onLinksChanged: () => void }) {
    const applications = useAccountResource(session.id, session.listApplications)
    const action = useMembershipAction<Leaving>(applications.reload, closedElsewhere)
    /** The participation code. Component state only: never storage, URL, toast or log. */
    const [input, setInput] = useState("")
    const code = normalizeInviteCode(input)
    const copy = LEAVE[action.target?.kind ?? "cancel"]

    const apply = (event: FormEvent) => {
        event.preventDefault()
        if (!code) return
        void action.run(
            "apply",
            () => session.apply(code),
            (created) => {
                setInput("")
                applications.mutate((rows) => upsertMembership(rows, created))
                return appliedMessage(created)
            },
        )
    }

    const leave = async () => {
        if (!action.target) return
        const { kind, application } = action.target
        const { applicationId, linkId } = application
        if (kind === "cancel") {
            await action.run(
                kind,
                () => session.cancelApplication(applicationId),
                () => LEAVE.cancel.done,
            )
        } else if (linkId !== null) {
            await action.run(
                kind,
                () => session.revokeLink(linkId),
                () => LEAVE.release.done,
            )
            onLinksChanged()
        }
    }

    return (
        <>
            <ConfirmSheet
                open={action.target !== null}
                title={copy.title}
                description={action.target ? `테스트 트레이너 ${action.target.application.partnerAlias}` : ""}
                confirmLabel={copy.label}
                danger
                busy={action.busy}
                onConfirm={() => void leave()}
                onClose={action.close}
            >
                <p className="text-body-sm text-ink">다시 연결하려면 새 참여 코드로 신청하고 승인받아야 해요.</p>
            </ConfirmSheet>
            <OutcomeNotice outcome={action.outcome} />

            <Section title="트레이너에게 회원 신청">
                <Surface>
                    <form className="flex flex-col gap-4" onSubmit={apply}>
                        <TextField
                            label="참여 코드"
                            hint="트레이너 역할에서 만든 코드를 붙여 넣으세요."
                            value={input}
                            onChange={(event) => setInput(event.target.value)}
                            maxLength={INVITE_CODE_MAX_LENGTH}
                            readOnly={action.busy}
                            autoComplete="off"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            enterKeyHint="send"
                        />
                        <Button type="submit" variant="primary" size="lg" block loading={action.busy && !action.target} disabled={!code}>
                            회원 신청하기
                        </Button>
                    </form>
                </Surface>
            </Section>

            <Section title="신청 내역" action={<RefreshButton resource={applications} label="신청 내역" />}>
                <ResourceView resource={applications} errorTitle="신청 내역을 불러오지 못했어요">
                    {(rows) =>
                        rows.length === 0 ? (
                            <EmptyState title="신청한 트레이너가 없어요" body="트레이너 역할에서 참여 코드를 만들어 신청해 보세요." />
                        ) : (
                            <Surface>
                                <ul className="flex flex-col divide-y divide-hairline">
                                    {filterMemberships(rows, "ALL").map((application) => {
                                        const kind = application.status === "PENDING" ? "cancel" : application.status === "ACTIVE" ? "release" : null
                                        return (
                                            <li key={application.applicationId} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                                                <div className="min-w-0 flex-1 basis-40">
                                                    <p className="text-body font-bold break-words text-ink">{application.partnerAlias}</p>
                                                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-body-sm text-ink-2 tabular-nums">
                                                        <Tag>{STATUS_LABEL[application.status]}</Tag>
                                                        {formatKstDate(application.createdAt)} 신청
                                                    </p>
                                                </div>
                                                {kind && (
                                                    <Button variant="danger-ghost" disabled={action.busy} onClick={() => action.ask({ kind, application })}>
                                                        {LEAVE[kind].label}
                                                    </Button>
                                                )}
                                            </li>
                                        )
                                    })}
                                </ul>
                            </Surface>
                        )
                    }
                </ResourceView>
            </Section>
        </>
    )
}
