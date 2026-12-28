"use client"

import { useState } from "react"
import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import { OutcomeNotice, type Outcome } from "@/app/admin/accounts/_components/parts"
import { useAccess, useFocusTarget } from "@/app/admin/accounts/_lib/accessSession"
import { Button, EmptyState } from "@/components/ui"
import ApplicationForm from "./ApplicationForm"
import ApplicationStatus from "./ApplicationStatus"

/** The outcome lives above the gate because every write ends with the gate checking the server state again. */
export default function TrainerApply() {
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [outcomeRef, focusOutcome] = useFocusTarget<HTMLDivElement>()

    return (
        <main className="page-width page-body">
            <div className="mx-auto flex max-w-xl flex-col gap-6">
                <div>
                    <h1 className="page-title">트레이너 신청</h1>
                    <p className="mt-1 text-body-sm text-ink-2">운영자가 승인한 뒤에 트레이너 기능을 쓸 수 있어요.</p>
                </div>
                <div ref={outcomeRef} tabIndex={-1}>
                    <OutcomeNotice outcome={outcome} />
                </div>
                <AccessGate>
                    <ApplicationView
                        onSettled={(result) => {
                            setOutcome(result)
                            focusOutcome()
                        }}
                    />
                </AccessGate>
            </div>
        </main>
    )
}

/** GET /api/trainer/me alone decides what is shown. Only MEMBER can apply or withdraw. */
export function ApplicationView({ onSettled }: { onSettled: (outcome: Outcome) => void }) {
    const { access, recheck } = useAccess()
    const settle = (outcome: Outcome) => {
        onSettled(outcome)
        recheck()
    }

    if (access.role === "ADMIN") {
        return <EmptyState title="관리자 계정으로는 신청할 수 없어요" body="트레이너 신청은 일반 회원 계정에서만 할 수 있어요." />
    }
    if (access.role === "TRAINER") {
        return <EmptyState title="이미 승인된 트레이너 계정이에요" body="승인은 자격을 확인했다는 표시가 아니에요." />
    }

    switch (access.applicationStatus) {
        case "NONE":
            return <ApplicationForm onSettled={settle} />
        case "PENDING":
        case "REJECTED":
            return <ApplicationStatus state={access.applicationStatus} onSettled={settle} />
        case "REVOKED":
            return (
                <EmptyState
                    title="트레이너 자격이 취소됐어요"
                    body="회원 기능은 그대로 쓸 수 있어요. 이 화면에서는 다시 신청할 수 없어요."
                />
            )
        case "APPROVED":
            // Approved but not acting as a trainer: the server has not opened the role, so neither does the UI.
            return (
                <EmptyState
                    title="지금은 트레이너 권한이 없어요"
                    body="신청은 승인됐지만 권한이 열려 있지 않아요. 잠시 후 다시 확인하세요."
                    action={<Button onClick={recheck}>다시 확인</Button>}
                />
            )
    }
}
