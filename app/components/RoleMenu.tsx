"use client"

import { useMemo, useSyncExternalStore } from "react"
import Link from "next/link"
import { ChevronRight } from "lucide-react"
import { Button, Section, Skeleton } from "@/components/ui"
import { useAuthStore } from "@/store/authStore"
import { ADMIN_AI_BUDGET_PATH } from "@/app/ai-budget/budgetApi"
import { useActingRole } from "@/app/trainer/actingRole"
import trainerApi from "@/app/trainer/api"
import { trainerErrorMessage } from "@/app/trainer/errors"
import { isTrainerEnabled, TRAINER_PATH } from "@/app/trainer/flag"
import { roleLinks, type RoleLink } from "@/app/trainer/roleLinks"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "@/app/trainer/session"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { isDemoMode } from "@/utils/demoMode"
import { hasAdminRole } from "@/utils/roleHint"

const HOME: RoleLink = { href: TRAINER_PATH, label: "트레이너 연결" }

/**
 * Role menu of the profile and settings tabs. Two separate roles exist: the old ROLE_ADMIN in the login token opens
 * /admin (exercise data), while the account role from GET /api/trainer/me decides every other link.
 */
export default function RoleMenu() {
    const token = useAuthStore((state) => state.token)
    const isLoading = useAuthStore((state) => state.isLoading)
    const legacyAdmin = useAuthStore((state) => hasAdminRole(state.user?.role))
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)

    const ready = isTrainerEnabled() && resolveGate({ isLoading, session, demoMode, requestAccountId }) === "ready"
    const accountId = ready && session ? session.accountId : null
    if (!accountId && !legacyAdmin) return null

    return (
        <Section title="내 메뉴">
            <div className="flex flex-col gap-3">
                {accountId && <AccountRoleMenu key={accountId} accountId={accountId} />}
                {legacyAdmin && <MenuList label="관리자 메뉴" links={[{ href: "/admin", label: "관리자 페이지 열기" }]} />}
            </div>
        </Section>
    )
}

/**
 * Until the server has named the role, only the link that is the same for every role is shown. This is also what "더보기" of
 * each mode opens, so the owner in the trainer mode gets the rest of the trainer's screens.
 */
export function AccountRoleMenu({ accountId }: { accountId: string }) {
    const me = useAccountResource(accountId, trainerApi.getMe)
    const shown = useActingRole(me.data)

    if (shown) {
        const links = roleLinks(shown)
        return (
            <MenuList
                label="계정 메뉴"
                links={shown.role === "ADMIN" ? (shown.owner ? [...links, { href: ADMIN_AI_BUDGET_PATH, label: "AI 예산" }] : links) : [HOME, ...links]}
            />
        )
    }
    return (
        <>
            <MenuList label="계정 메뉴" links={[HOME]} />
            {me.error ? (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-body-sm text-ink-2">
                    <p>메뉴를 모두 불러오지 못했어요. {trainerErrorMessage("load", me.error)}</p>
                    <Button variant="secondary" onClick={me.reload}>
                        다시 확인
                    </Button>
                </div>
            ) : (
                <div aria-busy="true">
                    <span className="sr-only">메뉴를 불러오는 중…</span>
                    <Skeleton className="h-14 w-full" />
                </div>
            )}
        </>
    )
}

function MenuList({ label, links }: { label: string; links: RoleLink[] }) {
    return (
        <nav aria-label={label} className="divide-y divide-hairline rounded-panel border border-hairline bg-ground">
            {links.map(({ href, label: name }) => (
                <Link
                    key={href}
                    href={href}
                    prefetch={false}
                    className="flex min-h-14 items-center justify-between gap-4 px-4 py-3 text-body font-medium text-ink hover:bg-surface"
                >
                    {name}
                    <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
                </Link>
            ))}
        </nav>
    )
}
