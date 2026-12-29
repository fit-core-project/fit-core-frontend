import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useAuthStore } from "@/store/authStore"
import profileApiClient from "@/lib/api/profile/profileApiClient"
import { isOnboardingDone, isProfileOnboarded, markOnboardingDone } from "@/lib/api/profile/onboardingFlag"

// Onboarding is complete when the profile has a nickname AND a goal (see isProfileOnboarded).
// equipmentAccess can be empty for existing bodyweight-only users, so it is not part of the check.
// The local "done" flag is per account (JWT `uid`), so a second account on the same device is still checked.
export function useOnboardingGuard() {
    const router = useRouter()
    const accountId = useAuthStore((state) => state.user?.id)

    useEffect(() => {
        if (!accountId) return
        if (isOnboardingDone(accountId)) return
        let cancelled = false
        profileApiClient
            .getMe()
            .then((profile) => {
                if (cancelled) return
                if (isProfileOnboarded(profile)) {
                    markOnboardingDone(accountId)
                } else {
                    router.replace("/onboarding")
                }
            })
            .catch(() => {})
        return () => {
            cancelled = true
        }
    }, [accountId, router])
}
