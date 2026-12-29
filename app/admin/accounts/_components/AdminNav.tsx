"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { ADMIN_AI_BUDGET_PATH } from "@/app/ai-budget/budgetApi"
import { cx } from "@/components/ui"
import { useAccess } from "../_lib/accessSession"
import { AUDIT_PAGE, DELEGATION_PATH, OPERATIONS_PAGE, TRAINERS_PATH } from "../_lib/consoleModel"

const SECTIONS = [
    { href: "/admin/accounts", label: "계정 목록" },
    { href: TRAINERS_PATH, label: "트레이너" },
    { href: AUDIT_PAGE, label: "관리 이력" },
]
/** Closed to every other admin: the operations metrics, who else is an admin, and money. */
const OWNER_SECTIONS = [
    { href: OPERATIONS_PAGE, label: "운영 지표" },
    { href: DELEGATION_PATH, label: "관리자 위임" },
    { href: ADMIN_AI_BUDGET_PATH, label: "AI 예산" },
]

/** Full rows of three on a phone, so every section stays in view. A list beside the page from 64rem on. */
export default function AdminNav() {
    const pathname = usePathname()
    const { access } = useAccess()
    return (
        <nav
            aria-label="관리자 메뉴"
            className="mb-6 grid grid-cols-3 gap-0.5 rounded-panel bg-surface p-1.5 lg:sticky lg:top-5 lg:mb-0 lg:grid-cols-1 lg:self-start"
        >
            {(access.owner ? [...SECTIONS, ...OWNER_SECTIONS] : SECTIONS).map(({ href, label }) => {
                const isCurrent = pathname === href
                return (
                    <Link
                        key={href}
                        href={href}
                        aria-current={isCurrent ? "page" : undefined}
                        className={cx(
                            "flex min-h-11 items-center justify-center rounded-control px-2 text-center text-body-sm lg:justify-start lg:px-3.5",
                            isCurrent ? "bg-brand font-bold text-white" : "font-medium text-ink-2 hover:bg-ground hover:text-ink",
                        )}
                    >
                        {label}
                    </Link>
                )
            })}
        </nav>
    )
}
