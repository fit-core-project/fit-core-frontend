"use client"

import { useEffect, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { decodeSession } from "@/app/trainer/session"
import { isDemoMode } from "@/utils/demoMode"
import { EmptyState } from "@/components/ui"
import { useAuthStore } from "@/store/authStore"
import { toast } from "sonner"
import {
    buildLoginUrl,
    consumeManualLogout,
    isEntryPath,
    isUnsavedWorkPath,
    LOGIN_PATH,
    needsSignIn,
    rememberReturnPath,
} from "@/lib/axios/authRedirect"
import { isPersonaPage } from "@/lib/persona/page"
import { keepSession } from "@/lib/session/renewal"
import { isSameLogin, isTokenExpired, readStoredLogin } from "@/lib/session/token"

/** Null for home: a login leads there anyway, and an administrator starts at /admin instead. */
function currentReturnPath(pathname: string): string | null {
    if (pathname === "/") return null
    if (typeof window === "undefined") return pathname
    return `${pathname}${window.location.search}`
}

export default function AuthProvider({ children }: { children: React.ReactNode }) {
    const token = useAuthStore((state) => state.token)
    const renewable = useAuthStore((state) => state.renewable)
    const isLoading = useAuthStore((state) => state.isLoading)
    const clearToken = useAuthStore((state) => state.clearToken)
    const router = useRouter()
    const pathname = usePathname()

    // A standalone app and a browser tab can remain open across a logout or account switch.
    // A restored document must not repaint another session's protected content.
    // The page of a test role is watched by lib/persona/page instead. A reload from here could overtake its way out.
    useEffect(() => {
        if (isPersonaPage()) return
        const sync = () => {
            const stored = readStoredLogin()
            const { token: shown, renewable: shownRenewable, continueLogin } = useAuthStore.getState()
            // Another tab renewed this login, or learned that it cannot be renewed: go on with everything on screen.
            if (stored.token && isSameLogin(stored.token, shown)) {
                if (stored.token !== shown || stored.renewable !== shownRenewable) continueLogin(stored.token, stored.renewable)
                document.documentElement.style.visibility = ""
            } else if (stored.token !== shown) {
                document.documentElement.style.visibility = "hidden"
                window.location.reload()
            } else {
                document.documentElement.style.visibility = ""
            }
        }
        const hide = (event: PageTransitionEvent) => {
            if (event.persisted) document.documentElement.style.visibility = "hidden"
        }
        const restore = (event: PageTransitionEvent) => {
            if (event.persisted) sync()
        }
        const changed = (event: StorageEvent) => {
            if (event.key === "auth-storage" || event.key === null) sync()
        }
        window.addEventListener("pagehide", hide)
        window.addEventListener("pageshow", restore)
        window.addEventListener("storage", changed)
        return () => {
            window.removeEventListener("pagehide", hide)
            window.removeEventListener("pageshow", restore)
            window.removeEventListener("storage", changed)
        }
    }, [])

    useEffect(() => keepSession(), [])

    // 하이드레이션 에러 방지 (클라이언트 사이드 렌더링 확인)
    const [isMounted, setIsMounted] = useState(false)

    useEffect(() => {
        // 큐의 끝으로 미뤄서 동기적 실행 방지
        const timeout = setTimeout(() => {
            setIsMounted(true)
        }, 0)
        return () => clearTimeout(timeout)
    }, [])

    useEffect(() => {
        if (!isMounted) return

        // 1. 만료된 토큰은 정리하고 로그인으로 보낸다(돌아올 경로 기억).
        // The workout player is exempt: it keeps its payload and offers re-login when saving fails.
        // A login that can be renewed has not ended with its token, and a callback is about to bring a new one.
        if (token && !renewable && isTokenExpired(token) && !isUnsavedWorkPath(pathname) && !pathname.startsWith("/oauth2/")) {
            const returnPath = needsSignIn(pathname) ? currentReturnPath(pathname) : null
            rememberReturnPath(returnPath)
            toast.error("로그인이 만료됐어요", { description: "다시 로그인해 주세요.", id: "session-expired" })
            clearToken()
            // An invitation or a sign-up goes on without a login, and leaving would lose the code that was opened.
            if (isEntryPath(pathname) && pathname !== LOGIN_PATH) return
            router.replace(buildLoginUrl(returnPath))
            return
        }

        // 2. 비로그인 게이트: 인증 확인(AuthInitializer)이 끝난 뒤 토큰이 없으면, 공개 경로를 뺀 모든 화면에서 로그인으로.
        if (isLoading) return
        if (!token && needsSignIn(pathname)) {
            if (consumeManualLogout()) {
                router.replace(buildLoginUrl(null))
                return
            }
            const returnPath = currentReturnPath(pathname)
            rememberReturnPath(returnPath)
            router.replace(buildLoginUrl(returnPath))
        }
    }, [pathname, token, renewable, isLoading, clearToken, router, isMounted])

    // 마운트되기 전에는 아무것도 렌더링하지 않습니다.
    if (!isMounted) {
        return null
    }

    return <>{children}</>
}

/**
 * Renders route content only when it may be shown: public routes always, everything else once auth is resolved and a
 * token exists. While the redirect fires it renders a neutral area.
 */
export function ProtectedContent({ children }: { children: React.ReactNode }) {
    const token = useAuthStore((s) => s.token)
    const isLoading = useAuthStore((s) => s.isLoading)
    const pathname = usePathname()

    if (!needsSignIn(pathname)) return <>{children}</>
    if (isLoading || !token) return <div className="flex-1 bg-ground" aria-hidden />
    if (isDemoMode() || decodeSession(token)?.demo) {
        return <EmptyState title="다시 로그인해 주세요" body="이전 로그인은 만료됐어요." />
    }
    return <>{children}</>
}
