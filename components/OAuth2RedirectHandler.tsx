"use client"

import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { hasAdminRole } from "@/utils/roleHint"
import { toast } from "sonner"
import { useAuthStore } from "@/store/authStore"
import { consumeReturnPath, peekReturnPath } from "@/lib/axios/authRedirect"
import { signInWithCode } from "@/lib/session/renewal"
import { isLoginCode } from "@/lib/session/sessionApi"
import { isSameAccount, isTokenExpired, readStoredLogin } from "@/lib/session/token"
import { finishLoginIntent, resolveOAuthCallback, type OAuthCallback } from "@/utils/oauthIntent"
import { clearOnboardingFlags } from "@/lib/api/profile/onboardingFlag"
import { carryTickedConsent } from "@/store/agreementStore"
import { clearSignInNotice, takePendingConsent } from "@/store/signupState"

const CODE_PREFIX = "#code="

/**
 * The state of this history entry without the Next router's part. With that in it, the router takes the call for its own:
 * it keeps the address that has the secret and can write it back. Without it, the router takes the new address over.
 */
function stateWithoutRouter(): Record<string, unknown> | null {
    const state: Record<string, unknown> = { ...window.history.state }
    delete state.__NA
    delete state.__PRIVATE_NEXTJS_INTERNALS_TREE
    return Object.keys(state).length > 0 ? state : null
}

/** The login to protect. One that cannot be renewed is over with its token, also while that is still stored. */
function loginInUse(): string | null {
    const { token, renewable } = useAuthStore.getState()
    return token && (renewable || !isTokenExpired(token)) ? token : null
}

/**
 * Two kinds of callback, told apart by the address alone:
 * - `#code=<one-time code>`: exchanged once for a login that can be renewed for 30 days.
 * - `?token=<access token>` from a server without codes: a login for that token's hour. It is never exchanged.
 */
export default function OAuth2RedirectHandler() {
    const router = useRouter()
    const setToken = useAuthStore((state) => state.setToken)
    const handledRef = useRef(false)
    const onPageRef = useRef(false)

    useEffect(() => {
        onPageRef.current = true
        const leave = () => {
            onPageRef.current = false
        }
        // Read the address once: replaceState below would otherwise re-run this effect with no token.
        if (handledRef.current) return leave
        handledRef.current = true

        const { search, hash = "", pathname } = window.location
        // Drop the token or code from the address bar and history as soon as it is read.
        window.history.replaceState(stateWithoutRouter(), "", pathname)

        const params = new URLSearchParams(search)
        const token = params.get("token")
        const mode = params.get("mode")
        const error = params.get("error")

        // Keep the stashed return path on failure so the next login attempt still returns there.
        const returnPath = peekReturnPath()
        const ticked = takePendingConsent()

        // Asked before setToken: that call already replaces the account and clears its data on this device.
        // A link only asks whose account it is for, and a login that has ended still tells.
        const accountInUse = () => (mode === "link" ? useAuthStore.getState().token : loginInUse())

        const refuse = (result: OAuthCallback) => {
            const inUse = loginInUse()
            if (result === "linkFailed") {
                toast.error("계정을 연결하지 못했어요", {
                    description: inUse
                        ? "쓰던 계정은 그대로예요. 프로필에서 다시 시도해 주세요."
                        : "로그인한 뒤 프로필에서 다시 시도해 주세요.",
                })
                router.replace(inUse ? "/my" : "/login")
            } else if (result === "accountKept") {
                toast.error("쓰던 계정을 그대로 유지했어요", {
                    description: "다른 계정으로 로그인하려면 먼저 로그아웃해 주세요.",
                })
                router.replace("/my")
            } else {
                toast.error("로그인하지 못했어요", { description: "잠시 후 다시 시도해 주세요." })
                router.replace("/login")
            }
        }

        /** Throws for a token this app does not accept. */
        const signIn = (accepted: string, result: "login" | "linked", renewable: boolean) => {
            // Sent to the server by the check that follows a new token. A linked login never carries consent.
            if (ticked && result === "login") carryTickedConsent(accepted)
            setToken(accepted, { renewable })
            const isAdmin = hasAdminRole(useAuthStore.getState().user?.role)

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
        }

        const exchange = (code: string) => {
            const storedTokens = () => [readStoredLogin().token, useAuthStore.getState().token]
            const before = storedTokens()
            /**
             * A logout or another account in another tab that this page has not heard of yet. After a refused code the login
             * this page has goes on, and that would store the one that ended again for every tab.
             */
            const followOtherTab = () => {
                const inUse = useAuthStore.getState().token
                // Nothing stored before: the browser may not keep a login at all, and an empty storage says nothing then.
                if (before[0] && inUse && !isSameAccount(readStoredLogin().token, inUse)) void useAuthStore.persist.rehydrate()
            }
            const accept = (fresh: string) => {
                // A logout or another account that came in the meantime, here or in another tab, wins over this answer.
                // The tokens are compared as they are: one that only expired meanwhile is no logout.
                const changed = storedTokens().some(
                    (now, index) => now !== before[index] && !isSameAccount(now, before[index]) && !isSameAccount(now, fresh),
                )
                const result = resolveOAuthCallback({ token: fresh, mode, error, currentToken: accountInUse() })
                if (!onPageRef.current || changed || (result !== "login" && result !== "linked")) {
                    followOtherTab()
                    return false
                }
                signIn(fresh, result, true)
                return true
            }
            void signInWithCode(code, accept)
                .catch(() => "failed" as const)
                .then((outcome) => {
                    if (outcome === "signedIn" || !onPageRef.current) return
                    followOtherTab()
                    const result = resolveOAuthCallback({ token: null, mode, error, currentToken: accountInUse() })
                    refuse(outcome === "refused" && loginInUse() && result === "loginFailed" ? "accountKept" : result)
                })
        }

        if (new URLSearchParams(hash.slice(1)).has("code")) {
            const code = hash.slice(CODE_PREFIX.length)
            const valid = hash.startsWith(CODE_PREFIX) && isLoginCode(code) && !params.has("token") && !params.has("code")
            // The exchange replaces the cookie of the login in use, so what can be refused is refused before it. Whose code
            // it is shows only in the answer: a link is taken for the same account here, a login for another one.
            const currentToken = accountInUse()
            const best = valid ? (mode === "link" ? currentToken : code) : null
            const expected = resolveOAuthCallback({ token: best, mode, error, currentToken })
            if (expected === "login" || expected === "linked") exchange(code)
            else refuse(expected)
            return leave
        }

        const result = resolveOAuthCallback({ token, mode, error, currentToken: accountInUse() })
        if (!token || (result !== "login" && result !== "linked")) {
            refuse(result)
            return leave
        }
        try {
            signIn(token, result, false)
        } catch {
            refuse("loginFailed")
        }
        return leave
    }, [router, setToken])

    return (
        <div className="flex min-h-[60dvh] flex-col items-center justify-center px-4">
            <p role="status" className="text-body text-ink-2 motion-safe:animate-pulse">
                로그인 처리 중이에요
            </p>
        </div>
    )
}
