"use client"

import { Suspense } from "react"
import { isEntryPath } from "@/lib/axios/authRedirect"
import { usePathname } from "next/navigation"
import { isSandboxPath } from "@/app/trainer/flag"
import { useAuthStore } from "@/store/authStore"
import BottomNav from "./BottomNav"

function shouldHideBottomNav(pathname: string): boolean {
    return (
        isEntryPath(pathname) ||
        pathname.startsWith("/ai_routine") ||
        pathname.startsWith("/ai_quicklog") ||
        pathname.startsWith("/ai_supplement") ||
        pathname.startsWith("/routine") ||
        pathname.startsWith("/oauth2") ||
        pathname.startsWith("/onboarding") ||
        // The test roles have a layout of their own. On the other admin screens the menu itself knows who has one.
        isSandboxPath(pathname)
    )
}

export default function AppShell({ children }: { children: React.ReactNode }) {
    const pathname = usePathname()
    const signedIn = useAuthStore((state) => Boolean(state.token))
    const hideBottomNav = !signedIn || shouldHideBottomNav(pathname)

    return (
        <>
            <div id="content" tabIndex={-1} className="relative flex min-h-0 w-full flex-1 flex-col overflow-y-auto">
                {children}
            </div>
            {!hideBottomNav && (
                <Suspense>
                    <BottomNav desktop={false} />
                </Suspense>
            )}
        </>
    )
}
