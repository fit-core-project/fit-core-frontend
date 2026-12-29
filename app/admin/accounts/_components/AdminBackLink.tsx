"use client"

import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { useAuthStore } from "@/store/authStore"
import { hasAdminRole } from "@/utils/roleHint"

/**
 * Back to where the account management was opened from. /admin needs the old ROLE_ADMIN of the login token and sends
 * everyone else away, so an admin without it goes to the page with the role menu. Decides only where the link goes.
 */
export default function AdminBackLink() {
    const dashboard = useAuthStore((state) => hasAdminRole(state.user?.role))
    return (
        <Link
            href={dashboard ? "/admin" : "/my"}
            className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-control px-2 text-body-sm text-ink-2 hover:bg-surface hover:text-ink"
        >
            <ArrowLeft className="size-4" aria-hidden />
            {dashboard ? "관리자 대시보드" : "마이페이지"}
        </Link>
    )
}
