"use client"

import { ButtonLink, EmptyState } from "@/components/ui"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"

/**
 * For a stored login that is no longer accepted. It has to be dropped first: /login sends anyone who still
 * holds a token straight back to `returnPath`.
 */
export function SignInAgain({ returnPath }: { returnPath: string }) {
    const logout = useAuthStore((state) => state.logout)
    return (
        <EmptyState
            title="다시 로그인해 주세요"
            body="이전 로그인은 더 이상 쓸 수 없어요. 내 소셜 계정으로 로그인해 주세요."
            action={
                <ButtonLink href={buildLoginUrl(returnPath)} variant="primary" onClick={() => logout()}>
                    다시 로그인하기
                </ButtonLink>
            }
        />
    )
}
