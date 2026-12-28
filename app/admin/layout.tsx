"use client"

import { useEffect } from "react"
import { isAccountManagement } from "@/app/trainer/flag"
import { usePathname, useRouter } from "next/navigation"
import { hasAdminRole } from "@/utils/roleHint"
import { useAuthStore } from "@/store/authStore"

export default function AdminLayout({ children }: { children: React.ReactNode }) {
    const router = useRouter()
    const accounts = isAccountManagement(usePathname())
    const user = useAuthStore((state) => state.user)
    const isLoading = useAuthStore((state) => state.isLoading)

    useEffect(() => {
        if (isLoading || accounts) return
        // Logged out: the route guard (AuthProvider) sends to /login with a return path.
        if (user && !hasAdminRole(user.role)) {
            router.replace("/")
        }
    }, [user, isLoading, router, accounts])

    if (isLoading || (!accounts && !hasAdminRole(user?.role))) {
        return (
            <div className="flex flex-1 items-center justify-center bg-ground px-4 py-12">
                <p role="status" className="text-body text-ink-2 motion-safe:animate-pulse">권한을 확인하고 있어요</p>
            </div>
        )
    }

    return <>{children}</>
}
