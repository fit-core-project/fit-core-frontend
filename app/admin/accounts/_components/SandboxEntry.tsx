"use client"

import { useMemo } from "react"
import Link from "next/link"
import { ChevronRight, FlaskConical } from "lucide-react"
import { createSandboxControl, type OwnerLogin } from "@/app/admin/sandbox/_lib/sandboxSession"
import { useOwnerLogin } from "@/app/admin/sandbox/_lib/useOwnerLogin"
import { SANDBOX_PATH } from "@/app/trainer/flag"
import { useAccountResource } from "@/app/trainer/useAccountResource"

/** Only for the account the server confirmed as the owner. The sandbox checks again before it opens. */
export default function SandboxEntry() {
    const owner = useOwnerLogin()
    return owner && <EntryLink key={owner.accountId} owner={owner} />
}

/** Hidden until the server says that it has the sandbox, and on any failure. */
function EntryLink({ owner }: { owner: OwnerLogin }) {
    const control = useMemo(() => createSandboxControl(owner), [owner])
    const state = useAccountResource(owner.accountId, control.status)
    if (!state.data) return null
    return (
        <Link
            href={SANDBOX_PATH}
            prefetch={false}
            className="mb-6 flex min-h-16 items-center gap-3 rounded-panel border border-hairline bg-ground px-4 py-3 hover:bg-surface active:bg-hairline"
        >
            <FlaskConical className="size-5 shrink-0 text-ink-2" aria-hidden />
            <span className="min-w-0 flex-1">
                <span className="block text-body font-bold text-ink">역할별 화면 테스트</span>
                <span className="block text-body-sm text-ink-2">테스트 계정으로 트레이너와 회원 2명의 화면을 확인해요</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
        </Link>
    )
}
