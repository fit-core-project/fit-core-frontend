"use client"

import { useState } from "react"
import { Facts, RemoteSection, type Outcome } from "@/app/admin/accounts/_components/parts"
import { useAccess, useRemote } from "@/app/admin/accounts/_lib/accessSession"
import { isAccessFailure, toTrainerAdminError, type MyApplication, type TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import trainerAdminApi from "@/app/admin/accounts/_lib/trainerAdminClient"
import { applicantReason, formatDateTime, writeFailureMessage } from "@/app/admin/accounts/_lib/trainerAdminModel"
import { Button, Notice, Section, Sheet, Surface } from "@/components/ui"
import ApplicationForm from "./ApplicationForm"

const loadMyApplication = (signal: AbortSignal) => trainerAdminApi.getMyApplication(signal)

type ApplicationStatusProps = {
    /** From GET /api/trainer/me. The application details below only add to it and never change what is offered. */
    state: "PENDING" | "REJECTED"
    onSettled: (outcome: Outcome) => void
}

export default function ApplicationStatus({ state, onSettled }: ApplicationStatusProps) {
    const { recheck } = useAccess()
    const { remote, reload } = useRemote(loadMyApplication)
    const [reapplying, setReapplying] = useState(false)

    return (
        <div className="flex flex-col gap-6">
            <Section title={state === "PENDING" ? "신청을 심사하고 있어요" : "신청이 승인되지 않았어요"}>
                <RemoteSection remote={remote} label="신청 내용" onRetry={reload}>
                    {(application) =>
                        application?.status === state ? (
                            <ApplicationFacts application={application} />
                        ) : (
                            <Notice title="신청 상태가 바뀌었을 수 있어요">
                                <Button className="mt-2" onClick={recheck}>
                                    다시 확인
                                </Button>
                            </Notice>
                        )
                    }
                </RemoteSection>
            </Section>

            {/* Offered even when the details fail to load: leaving must always be possible. */}
            {state === "PENDING" && <Withdraw onSettled={onSettled} />}

            {state === "REJECTED" &&
                (reapplying ? (
                    <Section title="다시 신청하기">
                        <ApplicationForm onSettled={onSettled} />
                    </Section>
                ) : (
                    <div className="flex flex-col gap-2">
                        <Button size="lg" block onClick={() => setReapplying(true)}>
                            다시 신청하기
                        </Button>
                        <p className="text-caption text-ink-2">거절된 뒤 일정 시간이 지나야 다시 신청할 수 있어요.</p>
                    </div>
                ))}
        </div>
    )
}

export function ApplicationFacts({ application }: { application: MyApplication }) {
    return (
        <Surface className="flex flex-col gap-4">
            {application.status === "REJECTED" && (
                <p className="text-body-sm font-bold text-ink">{applicantReason(application.reasonCode)}</p>
            )}
            <Facts
                items={[
                    ["활동명", application.displayName ?? "정보 없음"],
                    ["신청 시각", formatDateTime(application.submittedAt)],
                    ...(application.status === "REJECTED"
                        ? [["처리 시각", formatDateTime(application.decidedAt)] as [string, string]]
                        : []),
                ]}
            />
            {application.introduction && (
                <p className="whitespace-pre-line break-words text-body-sm text-ink">{application.introduction}</p>
            )}
        </Surface>
    )
}

function Withdraw({ onSettled }: { onSettled: (outcome: Outcome) => void }) {
    const { lock } = useAccess()
    const [open, setOpen] = useState(false)
    const [pending, setPending] = useState(false)
    const [failure, setFailure] = useState<TrainerAdminError | null>(null)
    const failureText = failure && writeFailureMessage(failure)

    const withdraw = async () => {
        setPending(true)
        setFailure(null)
        try {
            await trainerAdminApi.withdrawApplication()
            onSettled({ tone: "info", title: "신청을 취소했어요" })
        } catch (cause) {
            const error = toTrainerAdminError(cause)
            if (isAccessFailure(error)) {
                lock(error)
            } else if (error.kind === "conflict" || error.kind === "not-found") {
                onSettled({ tone: "danger", title: "취소할 신청이 없어요", body: "이미 처리된 신청이에요. 아래에서 현재 상태를 확인하세요." })
            } else {
                setFailure(error)
                setPending(false)
            }
        }
    }

    return (
        <>
            <Button variant="danger-ghost" size="lg" block onClick={() => setOpen(true)}>
                신청 취소
            </Button>
            <Sheet
                open={open}
                onClose={() => {
                    if (!pending) setOpen(false)
                }}
                title="신청을 취소할까요?"
                description="심사가 멈춰요. 필요하면 나중에 다시 신청할 수 있어요."
                footer={
                    <div className="flex flex-col gap-2">
                        <Button variant="danger" size="lg" block loading={pending} onClick={withdraw}>
                            {pending ? "취소하는 중" : "신청 취소"}
                        </Button>
                        <Button variant="ghost" size="lg" block disabled={pending} onClick={() => setOpen(false)}>
                            닫기
                        </Button>
                    </div>
                }
            >
                {failureText ? (
                    <Notice tone="danger" title={failureText.title}>
                        <p>{failureText.body}</p>
                    </Notice>
                ) : (
                    <p className="text-body-sm text-ink-2">회원 기능과 저장한 기록은 그대로예요.</p>
                )}
            </Sheet>
        </>
    )
}
