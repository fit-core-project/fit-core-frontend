"use client"

import type { ReactNode } from "react"
import { usePathname } from "next/navigation"
import { type NavEntry, ScreenHeader } from "@/app/trainer/ScreenHeader"
import { useAuthStore } from "@/store/authStore"
import { hasAdminRole } from "@/utils/roleHint"
import { ACCOUNTS_PAGE } from "../accounts/_lib/consoleModel"

/**
 * /admin needs the old ROLE_ADMIN of the login token and sends everyone else away. For an admin without it the account list
 * is the start screen, and the way out of that one is the settings. Decides only where the link goes.
 */
export function adminBack(dashboard: boolean, path: string | null): NavEntry {
    if (dashboard) return { href: "/admin", label: "관리자 대시보드" }
    if (path === ACCOUNTS_PAGE) return { href: "/my?tab=settings", label: "설정" }
    return { href: ACCOUNTS_PAGE, label: "계정 목록" }
}

/** On top of every admin screen except the dashboard. */
export default function AdminHeader(props: { title: string; body?: ReactNode; action?: ReactNode; className?: string }) {
    const dashboard = useAuthStore((state) => hasAdminRole(state.user?.role))
    return <ScreenHeader {...props} back={adminBack(dashboard, usePathname())} />
}
