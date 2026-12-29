"use client"

import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { AxiosError } from "axios"
import { toast } from "sonner"
import profileApiClient from "@/lib/api/profile/profileApiClient"
import { clearOnboardingFlags } from "@/lib/api/profile/onboardingFlag"
import { useAuthStore } from "@/store/authStore"
import { checkAgreement, failAgreementCheck, isAgreementAccepted } from "@/store/agreementStore"
import { forgetJoinedHere, rememberSignInNotice } from "@/store/signupState"
import { buildLoginUrl, isUnsavedWorkPath, rememberReturnPath } from "@/lib/axios/authRedirect"
import { renewSession } from "@/lib/session/renewal"
import { isSameLogin, isTokenExpired, loginKeyOf } from "@/lib/session/token"

/** Answers of GET /api/profile/me that mean this login has no usable account behind it. */
const REJECTED = [401, 403, 404, 410]
/** Of those, the ones that say the account itself is gone. */
const GONE = [404, 410]

const statusOf = (error: unknown) => (error instanceof AxiosError ? error.response?.status : undefined)

function onUnsavedWorkPage(): boolean {
    return typeof window !== "undefined" && isUnsavedWorkPath(window.location.pathname)
}

export default function AuthInitializer() {
    const { token, logout, setIsLoading } = useAuthStore()
    const router = useRouter()
    /** The login that passed. Its later tokens are not asked about again; a check that failed is repeated with the next one. */
    const checkedRef = useRef<string | null>(null)

    useEffect(() => {
        const checkAuth = async () => {
            if (!token) {
                setIsLoading(false)
                return
            }
            const login = loginKeyOf(useAuthStore.getState())

            try {
                // Nothing is shown before the renewal has an answer. The new token then starts this check again.
                // Without one, expired tokens are handled by AuthProvider (toast, return path, player exemption).
                // Logging out here as well would race it and drop the player's session.
                if (isTokenExpired(token)) {
                    if (useAuthStore.getState().renewable && (await renewSession(token)) === "renewed") return
                    failAgreementCheck(token)
                    return
                }
                if (checkedRef.current === login) return

                try {
                    await checkAgreement(token)
                } catch (error: unknown) {
                    // 403, 404 and 410 can also mean that only this endpoint refuses: the profile answer decides.
                    const status = statusOf(error)
                    if (status === undefined || status === 401 || !REJECTED.includes(status)) throw error
                    await profileApiClient.getMe()
                    return
                }
                // Before consent no profile is read, and a server that refuses it for that reason ends no session.
                if (isAgreementAccepted(token)) await profileApiClient.getMe()
                checkedRef.current = login
            } catch (error: unknown) {
                const status = statusOf(error)
                if (status === undefined) {
                    console.warn("서버 연결에 실패했습니다. 로컬 인증 상태를 유지합니다.", error)
                    return
                }

                // The workout player keeps its payload and offers re-login itself when saving fails.
                if (!REJECTED.includes(status) || onUnsavedWorkPage()) return
                // Signed in again or logged out while this was on its way: the answer is about the previous login.
                // On a 401 the axios interceptor has already cleared the token itself.
                const current = useAuthStore.getState().token
                if (current !== token && !isSameLogin(current, token) && !(status === 401 && current === null)) return

                endRejectedSession(status)
            } finally {
                // Another token has its own check, and what it opens must wait for that one.
                if (useAuthStore.getState().token === token) setIsLoading(false)
            }
        }

        // One stop at /login with the reason on screen. Nothing signs in again by itself, so it cannot loop.
        const endRejectedSession = (status: number) => {
            clearOnboardingFlags()
            if (GONE.includes(status)) forgetJoinedHere()
            rememberSignInNotice("account")
            logout({ expired: true })
            // The axios interceptor already announces a 401 and leaves for /login.
            if (status === 401) return
            toast.error("계정을 확인하지 못했어요", { description: "다시 로그인하거나 새로 가입해 주세요.", id: "session-expired" })
            const { pathname, search } = window.location
            if (pathname === "/login") return
            rememberReturnPath(`${pathname}${search}`)
            router.replace(buildLoginUrl(`${pathname}${search}`))
        }

        checkAuth()
    }, [token, logout, setIsLoading, router])

    return null
}
