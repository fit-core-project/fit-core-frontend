"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cx } from "@/components/ui"

const SECTIONS = [
    { href: "/admin/accounts", label: "계정" },
    { href: "/admin/accounts/applications", label: "트레이너 신청" },
    { href: "/admin/accounts/audit", label: "관리 이력" },
]

export default function AdminNav() {
    const pathname = usePathname()
    return (
        <nav aria-label="계정 관리" className="mb-6 grid grid-cols-3 rounded-panel bg-surface p-1.5">
            {SECTIONS.map(({ href, label }) => {
                const isCurrent = pathname === href
                return (
                    <Link
                        key={href}
                        href={href}
                        aria-current={isCurrent ? "page" : undefined}
                        className={cx(
                            "flex min-h-11 items-center justify-center rounded-control px-2 text-center text-body-sm",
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
