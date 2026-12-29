"use client"

import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { hasAdminRole } from "@/utils/roleHint"
import { toast } from "sonner"
import { useAuthStore } from "@/store/authStore"
import { consumeReturnPath, peekReturnPath } from "@/lib/axios/authRedirect"
import { finishLoginIntent, resolveOAuthCallback } from "@/utils/oauthIntent"
import { clearOnboardingFlags } from "@/lib/api/profile/onboardingFlag"
import { carryTickedConsent } from "@/store/agreementStore"
import { clearSignInNotice, takePendingConsent } from "@/store/signupState"

export default function OAuth2RedirectHandler() {
    const router = useRouter()
    const setToken = useAuthStore((state) => state.setToken)
    const handledRef = useRef(false)

    useEffect(() => {
        // Read the query once: replaceState below would otherwise re-run this effect with no token.
        if (handledRef.current) return
        handledRef.current = true

        const params = new URLSearchParams(window.location.search)
        const token = params.get("token")
        const mode = params.get("mode")
        const error = params.get("error")

        // Drop the token from the address bar and history as soon as it is read.
        window.history.replaceState(window.history.state, "", window.location.pathname)

        // Keep the stashed return path on failure so the next login attempt still returns there.
        const returnPath = peekReturnPath()
        const ticked = takePendingConsent()

        // Decided before setToken: that call already replaces the account and clears its data on this device.
        const currentToken = useAuthStore.getState().token
        const result = resolveOAuthCallback({ token, mode, error, currentToken })

        if (result === "linkFailed") {
            toast.error("계정을 연결하지 못했어요", {
                description: currentToken
                    ? "쓰던 계정은 그대로예요. 프로필에서 다시 시도해 주세요."
                    : "로그인한 뒤 프로필에서 다시 시도해 주세요.",
            })
            router.replace(currentToken ? "/my" : "/login")
            return
        }

        if (result === "accountKept") {
            toast.error("쓰던 계정을 그대로 유지했어요", {
                description: "다른 계정으로 로그인하려면 먼저 로그아웃해 주세요.",
            })
            router.replace("/my")
            return
        }

        if (result === "loginFailed" || !token) {
            toast.error("로그인하지 못했어요", { description: "잠시 후 다시 시도해 주세요." })
            router.replace("/login")
            return
        }

        let isAdmin = false
        try {
            // Sent to the server by the check that follows a new token. A linked login never carries consent.
            if (ticked && result === "login") carryTickedConsent(token)
            setToken(token)
            isAdmin = hasAdminRole(useAuthStore.getState().user?.role)
        } catch {
            toast.error("로그인하지 못했어요", { description: "잠시 후 다시 시도해 주세요." })
            router.replace("/login")
            return
        }

        consumeReturnPath()
        finishLoginIntent()

        if (result === "linked") {
            toast.success("계정을 연결했어요")
            router.replace("/my")
            return
        }

        clearSignInNotice()
        // The same address can be a new account by now, so OnboardingGate has to ask the server again.
        clearOnboardingFlags()

        router.replace(returnPath ?? (isAdmin ? "/admin" : "/"))
    }, [router, setToken])

    return (
        <div className="flex min-h-[60dvh] flex-col items-center justify-center px-4">
            <p role="status" className="text-body text-ink-2 motion-safe:animate-pulse">
                로그인 처리 중이에요
            </p>
        </div>
    )
}
