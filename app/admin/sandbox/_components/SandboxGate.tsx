"use client"

import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import { EmptyState } from "@/components/ui"
import { useOwnerLogin } from "../_lib/useOwnerLogin"
import { SandboxHome } from "./SandboxHome"

/**
 * Confirms the owner as the account screens do and hands the login down once. Everything below has its own transport and
 * never reads or writes the auth store.
 */
export function SandboxGate() {
    return (
        <AccessGate requireAdmin>
            <OwnerOnly />
        </AccessGate>
    )
}

function OwnerOnly() {
    const owner = useOwnerLogin()
    if (!owner) return <EmptyState title="소유자만 열 수 있어요" body="역할별 화면 테스트는 소유자 계정에서만 할 수 있어요." />
    return <SandboxHome key={owner.accountId} owner={owner} />
}
