"use client"

import { useEffect } from "react"
import Link from "next/link"
import Image from "next/image"
import Wordmark from "@/app/components/Wordmark"
import { ArrowLeft } from "lucide-react"
import { useRouter } from "next/navigation"
import SocialButton from "@/app/components/SocialButton"
import { useAuthStore } from "@/store/authStore"
import { getBackendBaseUrl } from "@/utils/backendBaseUrl"
import { Button } from "@/components/ui"
import { isDemoLoginEnabled } from "@/utils/demoLoginFlag"
import { rememberOAuthIntent } from "@/utils/oauthIntent"
import {
    consumeReturnPath,
    peekReturnPath,
    preservingFailedWorkoutSave,
    readReturnPathFromSearch,
    rememberReturnPath,
} from "@/lib/axios/authRedirect"

// NEXT_PUBLIC_ENABLE_DEMO_LOGIN: "true" shows it; unset shows it only outside production builds.
const SHOW_DEMO_LOGIN = isDemoLoginEnabled()

/** `?next=` wins; otherwise the path the guard or the 401 handler stashed. */
function resolveReturnPath(): string | null {
    if (typeof window === "undefined") return null
    return readReturnPathFromSearch(window.location.search) ?? peekReturnPath()
}

export default function LoginPage() {
    const router = useRouter()
    const setToken = useAuthStore((state) => state.setToken)
    const token = useAuthStore((state) => state.token)
    const isLoading = useAuthStore((state) => state.isLoading)

    // Already logged in and sent here with a return path (e.g. /admin after a browser restart):
    // go straight back. The role cookie was re-set on rehydrate.
    useEffect(() => {
        if (isLoading || !token) return
        const fromQuery = readReturnPathFromSearch(window.location.search)
        if (!fromQuery) return
        consumeReturnPath()
        router.replace(fromQuery)
    }, [isLoading, token, router])

    const handleSocialLogin = (provider: string) => {
        // The OAuth round trip only carries token/mode back, so keep the return path in sessionStorage.
        rememberReturnPath(resolveReturnPath())
        // Ends an earlier link attempt: from here on another account may be signed in.
        rememberOAuthIntent("login")
        window.location.href = `${getBackendBaseUrl()}/oauth2/authorization/${provider}`
    }

    const handleDemoLogin = async () => {
        const { seedDemoSession, createDemoToken } = await import("@/utils/demoMode")
        const returnPath = resolveReturnPath()
        preservingFailedWorkoutSave(seedDemoSession)
        setToken(createDemoToken())
        useAuthStore.getState().setIsLoading(false)
        consumeReturnPath()
        router.replace(returnPath ?? "/")
    }

    return (
        <main className="grid min-h-full w-full grid-cols-1 grid-rows-[auto_1fr] lg:grid-cols-[1.12fr_1fr] lg:grid-rows-1">
            <div className="relative isolate flex min-h-[clamp(11rem,27dvh,18rem)] flex-col justify-between gap-6 overflow-hidden bg-ink p-6 short:min-h-36 short:gap-3 short:py-4 text-white sm:px-10 lg:min-h-full lg:p-14">
                <Image src="/images/strength.webp" fill priority unoptimized alt="" className="-z-20 object-cover object-[60%_35%]" />
                <div className="absolute inset-0 -z-10 bg-[linear-gradient(35deg,#030f22ef,#030f2210_65%)]" aria-hidden />
                <Link href="/" aria-label="핏코어 홈" className="inline-flex min-h-11 items-center self-start [&_svg]:text-mint"><Wordmark /></Link>
                <p className="text-[clamp(1.65rem,4vw,3.8rem)] leading-[1.12] font-extrabold tracking-[-.04em]">오늘의 나에게<br />맞는 운동.</p>
            </div>
            <div className="mx-auto my-auto flex w-full max-w-[29rem] flex-col px-5 py-7 short:py-4 sm:px-8 sm:py-10">
                <div className="mb-6 short:mb-4">
                    <h1 className="text-headline font-bold text-ink">로그인</h1>
                    <p className="mt-1 text-body-sm text-ink-2">평소 사용하는 계정으로 시작하세요.</p>
                </div>

                <div className="flex flex-col gap-2">
                    <SocialButton provider="kakao" imageSrc="/images/kakao.png" onClick={handleSocialLogin} />
                    <SocialButton provider="naver" imageSrc="/images/naver.png" onClick={handleSocialLogin} />
                    <SocialButton provider="google" imageSrc="/images/google.png" onClick={handleSocialLogin} />
                </div>

                {SHOW_DEMO_LOGIN && (
                    <>
                        <div className="my-5 flex items-center short:my-3 gap-3" role="separator" aria-label="포트폴리오 데모">
                            <div className="h-px flex-1 bg-hairline" />
                            <span className="text-caption font-medium text-ink-2">예시 데이터로 둘러보기</span>
                            <div className="h-px flex-1 bg-hairline" />
                        </div>

                        <Button variant="secondary" size="lg" block onClick={handleDemoLogin}>
                            테스트 모드 로그인
                        </Button>

                    </>
                )}

                <Link href="/" className="mt-3 flex min-h-11 items-center justify-center gap-2 text-body-sm font-medium text-ink-2 hover:text-ink"><ArrowLeft size={16} aria-hidden />홈으로 돌아가기</Link>

                <footer className="mt-4 flex flex-col items-center gap-1 text-center text-caption text-ink-2">
                    <p>로그인 전에 이용약관과 개인정보 처리방침을 확인하세요.</p>
                    <nav aria-label="약관" className="flex items-center gap-2">
                        <Link href="/terms" className="inline-flex min-h-11 items-center px-2 font-bold text-ink underline underline-offset-2">
                            이용약관
                        </Link>
                        <span aria-hidden>·</span>
                        <Link href="/privacy" className="inline-flex min-h-11 items-center px-2 font-bold text-ink underline underline-offset-2">
                            개인정보 처리방침
                        </Link>
                    </nav>
                </footer>
            </div>
        </main>
    )
}
