"use client"

import type { ReactNode } from "react"
import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import { EmptyState } from "@/components/ui"
import type { OwnerLogin } from "../_lib/sandboxSession"
import { useOwnerLogin } from "../_lib/useOwnerLogin"

type OwnerContent = { children: (owner: OwnerLogin) => ReactNode }

/** Confirms the owner as the account screens do and hands the login down once. */
export function OwnerGate({ children }: OwnerContent) {
    return (
        <AccessGate requireAdmin>
            <OwnerOnly>{children}</OwnerOnly>
        </AccessGate>
    )
}

function OwnerOnly({ children }: OwnerContent) {
    const owner = useOwnerLogin()
    if (!owner) return <EmptyState title="소유자만 열 수 있어요" body="역할별 화면 테스트는 소유자 계정에서만 할 수 있어요." />
    return children(owner)
}
