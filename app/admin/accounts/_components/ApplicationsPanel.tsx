"use client"

import { useCallback, useState } from "react"
import { Button, Tag } from "@/components/ui"
import { useFocusTarget, useRemote } from "../_lib/accessSession"
import { APPLICATION_STATUSES, type AdminApplication, type ApplicationStatus } from "../_lib/trainerAdminApi"
import trainerAdminApi from "../_lib/trainerAdminClient"
import { APPLICATION_STATUS_LABEL, REASON_LABEL, formatDateTime, labelOf, toOptions } from "../_lib/trainerAdminModel"
import { useDecision } from "./DecisionSheet"
import { Facts, OutcomeNotice, PagedList, RemoteSection, SelectField, type Outcome } from "./parts"

export default function ApplicationsPanel() {
    const [query, setQuery] = useState<{ status?: ApplicationStatus; page: number }>({ status: "PENDING", page: 0 })
    const load = useCallback((signal: AbortSignal) => trainerAdminApi.listApplications(query, signal), [query])
    const { remote, reload } = useRemote(load)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [headingRef, focusHeading] = useFocusTarget<HTMLHeadingElement>()
    const [outcomeRef, focusOutcome] = useFocusTarget<HTMLDivElement>()

    const { ask, sheet } = useDecision((result) => {
        setOutcome(result)
        reload()
        focusOutcome()
    })

    const decide = ({ applicationId, displayName, maskedEmail }: AdminApplication, kind: "approve" | "reject") =>
        ask({
            kind,
            targetLabel: [displayName ?? "활동명 없음", maskedEmail && `(${maskedEmail})`].filter(Boolean).join(" "),
            submit: ({ reasonCode }) =>
                kind === "approve"
                    ? trainerAdminApi.approveApplication(applicationId, reasonCode)
                    : trainerAdminApi.rejectApplication(applicationId, reasonCode),
        })

    return (
        <section className="flex flex-col gap-4">
            <h2 ref={headingRef} tabIndex={-1} className="text-title-sm font-bold text-ink">
                트레이너 신청
            </h2>
            <div ref={outcomeRef} tabIndex={-1}>
                <OutcomeNotice outcome={outcome} />
            </div>
            <div className="sm:max-w-xs">
                <SelectField
                    label="신청 상태"
                    value={query.status ?? ""}
                    options={toOptions(APPLICATION_STATUSES, APPLICATION_STATUS_LABEL)}
                    onChange={(status) => {
                        setQuery({ status: status || undefined, page: 0 })
                        setOutcome(null)
                    }}
                />
            </div>
            <RemoteSection remote={remote} label="신청 목록" onRetry={reload}>
                {(data) => (
                    <PagedList
                        data={data}
                        label="신청 목록"
                        emptyTitle={query.status === "PENDING" ? "심사할 신청이 없어요" : "조건에 맞는 신청이 없어요"}
                        emptyBody="다른 상태의 신청은 위에서 골라 볼 수 있어요."
                        itemKey={(application) => application.applicationId}
                        onPage={(page) => {
                            setQuery({ ...query, page })
                            focusHeading()
                        }}
                    >
                        {(application) => <ApplicationCard application={application} onDecide={(kind) => decide(application, kind)} />}
                    </PagedList>
                )}
            </RemoteSection>
            {sheet}
        </section>
    )
}

type ApplicationCardProps = {
    application: AdminApplication
    onDecide: (kind: "approve" | "reject") => void
}

export function ApplicationCard({ application, onDecide }: ApplicationCardProps) {
    const { displayName, introduction, nickname, maskedEmail, accountId, status, reasonCode, submittedAt, decidedAt } = application
    const name = displayName ?? "활동명 없음"
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 break-words text-body font-bold text-ink">{name}</h3>
                <Tag>{labelOf(APPLICATION_STATUS_LABEL, status)}</Tag>
            </div>
            <p className="whitespace-pre-line break-words text-body-sm text-ink">{introduction ?? "소개를 쓰지 않았어요."}</p>
            <Facts
                items={[
                    ["신청 시각", formatDateTime(submittedAt)],
                    ["닉네임", nickname ?? "정보 없음"],
                    ["이메일", maskedEmail ?? "정보 없음"],
                    ["계정 ID", accountId ?? "정보 없음"],
                    ...(status === "PENDING"
                        ? []
                        : ([
                              ["처리 시각", formatDateTime(decidedAt)],
                              ["사유", labelOf(REASON_LABEL, reasonCode)],
                          ] as [string, string][])),
                ]}
            />
            {status === "PENDING" && (
                <div className="flex flex-wrap gap-2">
                    <Button variant="primary" aria-label={`${name} 신청 승인`} onClick={() => onDecide("approve")}>
                        승인
                    </Button>
                    <Button variant="danger-ghost" aria-label={`${name} 신청 거절`} onClick={() => onDecide("reject")}>
                        거절
                    </Button>
                </div>
            )}
        </div>
    )
}
