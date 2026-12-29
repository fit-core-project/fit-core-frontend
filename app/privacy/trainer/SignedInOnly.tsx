"use client"

import { Fragment, useEffect, type ReactNode } from "react"
import { SignInAgain } from "@/app/trainer/members/SignInAgain"
import { ButtonLink, EmptyState, Skeleton } from "@/components/ui"
import { useLoginKey } from "@/hooks/useLogin"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"

/**
 * /privacy/** is a public route, so these pages ask for login themselves.
 * Keyed by login: switching accounts drops everything loaded for the previous one.
 */
export default function SignedInOnly({ returnPath, children }: { returnPath: string; children: ReactNode }) {
    const login = useLoginKey()
    const isLoading = useAuthStore((state) => state.isLoading)

    // Requests read the token from localStorage. Without this, a login in another tab would record
    // the consent shown here for the other account.
    useEffect(() => {
        const followOtherTabs = (event: StorageEvent) => {
            if (event.key === "auth-storage") void useAuthStore.persist.rehydrate()
        }
        window.addEventListener("storage", followOtherTabs)
        return () => window.removeEventListener("storage", followOtherTabs)
    }, [])

    if (isLoading) return <Skeleton className="h-40 rounded-panel" />
    if (!login) {
        return (
            <EmptyState
                title="로그인이 필요해요"
                body="내 계정의 내용만 볼 수 있어요."
                action={
                    <ButtonLink href={buildLoginUrl(returnPath)} variant="primary">
                        로그인하기
                    </ButtonLink>
                }
            />
        )
    }
    if (isDemoMode()) return <SignInAgain returnPath={returnPath} />
    return <Fragment key={login}>{children}</Fragment>
}
