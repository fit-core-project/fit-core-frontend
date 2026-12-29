"use client"

import { useEffect } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useAuthStore } from "@/store/authStore"
import { useAgreementPhase } from "@/store/agreementStore"
import { needsConsentFirst } from "@/components/AgreementGate"
import profileApiClient from "@/lib/api/profile/profileApiClient"
import { isOnboardingDone, isProfileOnboarded, markOnboardingDone } from "@/lib/api/profile/onboardingFlag"
import { isOnboardingGuardedPath, rememberReturnPath } from "@/lib/axios/authRedirect"

/**
 * Global onboarding guard. A signed-in account without consent is sent to /onboarding from every private route, whatever
 * its profile or role. With consent, one that has not finished onboarding is sent there from home and every protected
 * app route (see isOnboardingGuardedPath).
 * Waits for AuthInitializer (isLoading) so it never runs before the session (or MSW) is ready.
 * The page they were headed for is remembered, so the last onboarding step can offer it.
 */
export default function OnboardingGate() {
    const pathname = usePathname()
    const token = useAuthStore((s) => s.token)
    const isLoading = useAuthStore((s) => s.isLoading)
    const accountId = useAuthStore((s) => s.user?.id ?? null)
    const phase = useAgreementPhase()

    if (isLoading || !token) return null
    if (phase === "required" || phase === "outdated") return needsConsentFirst(pathname) ? <ToOnboarding /> : null
    // Remounts when the user enters a guarded route again (e.g. leaves /onboarding unfinished).
    return phase === "accepted" && isOnboardingGuardedPath(pathname) ? <OnboardingCheck accountId={accountId} /> : null
}

function leaveForOnboarding(router: ReturnType<typeof useRouter>) {
    const { pathname, search } = window.location
    if (pathname !== "/") rememberReturnPath(`${pathname}${search}`)
    router.replace("/onboarding")
}

function ToOnboarding() {
    const router = useRouter()
    useEffect(() => leaveForOnboarding(router), [router])
    return null
}

function OnboardingCheck({ accountId }: { accountId: string | null }) {
    const router = useRouter()

    useEffect(() => {
        if (isOnboardingDone(accountId)) return
        let cancelled = false
        profileApiClient
            .getMe()
            .then((profile) => {
                if (cancelled) return
                if (isProfileOnboarded(profile)) {
                    markOnboardingDone(accountId)
                    return
                }
                leaveForOnboarding(router)
            })
            .catch(() => {
                // Network or auth errors: stay on the page; the auth layer handles 401.
            })
        return () => {
            cancelled = true
        }
    }, [accountId, router])

    return null
}
