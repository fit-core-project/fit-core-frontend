"use client"

import dynamic from "next/dynamic"
import { useAuthStore } from "@/store/authStore"
import OnboardingGate from "@/components/OnboardingGate"
import OfflineBanner from "@/components/OfflineBanner"

// In production builds, NODE_ENV is inlined to 'production' by webpack,
// making the dynamic import dead code that is eliminated from the bundle.
const IS_PROD = process.env.NODE_ENV === "production"
const SHOW_DEV_LOGS = process.env.NEXT_PUBLIC_SHOW_DEV_LOGS === "true"

const LogViewer = IS_PROD
    ? () => null
    : dynamic(() => import("@/app/components/LogViewer"), { ssr: false })

export default function MainLayout({ children }: { children: React.ReactNode }) {
    const token = useAuthStore((state) => state.token)
    // Dev log panels: development builds only, opt-in with NEXT_PUBLIC_SHOW_DEV_LOGS=true.
    const showLogs = !IS_PROD && SHOW_DEV_LOGS && !!token

    return (
        <div className="flex h-full w-full justify-center overflow-hidden">
            <OnboardingGate />
            <OfflineBanner />
            {showLogs && (
                <LogViewer
                    title="AI Engine Logs"
                    endpoint={process.env.NEXT_PUBLIC_API_URL}
                    accentClassName="bg-emerald-400"
                />
            )}
            {children}
            {showLogs && (
                <LogViewer
                    title="Spring Boot Logs"
                    endpoint={process.env.NEXT_PUBLIC_BASE_URL}
                    accentClassName="bg-sky-400"
                />
            )}
        </div>
    )
}
