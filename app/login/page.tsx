"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import Image from "next/image"
import Wordmark from "@/app/components/Wordmark"
import { ArrowLeft } from "lucide-react"
import { useRouter } from "next/navigation"
import SocialButton from "@/app/components/SocialButton"
import { useAuthStore } from "@/store/authStore"
import {
    clearPendingConsent,
    hasJoinedHere,
    readSignInNotice,
    rememberPendingConsent,
    type SignInNotice,
} from "@/store/signupState"
import { getBackendBaseUrl } from "@/utils/backendBaseUrl"
import { Notice, cx } from "@/components/ui"
import { rememberOAuthIntent } from "@/utils/oauthIntent"
import { isTokenExpired } from "@/lib/session/token"
import { consumeReturnPath, peekReturnPath, readReturnPathFromSearch, rememberReturnPath } from "@/lib/axios/authRedirect"
import ConsentFields, { NO_CONSENT, focusMissingConsent, isConsentComplete } from "./ConsentFields"

type Mode = "signup" | "login"

const MODES: { id: Mode; label: string; title: string; body: string }[] = [
    { id: "signup", label: "회원가입", title: "회원가입", body: "약관에 동의하고 평소 쓰는 계정을 고르면 일반 회원으로 가입돼요." },
    { id: "login", label: "로그인", title: "로그인", body: "가입할 때 쓴 계정을 골라 주세요." },
]

const NOTICES: Record<SignInNotice, { title: string; body: string }> = {
    demo: {
        title: "다시 로그인해 주세요",
        body: "예시 기록은 이 기기에서 지웠어요. 카카오·네이버·구글 계정으로 가입하면 바로 시작할 수 있어요.",
    },
    account: {
        title: "계정을 다시 확인해 주세요",
        body: "이전 로그인으로는 계정을 확인할 수 없어요. 평소 쓰는 계정으로 로그인하고, 계정이 없어졌다면 다시 가입해 주세요.",
    },
}

/** `?next=` wins; otherwise the path the guard or the 401 handler stashed. */
function resolveReturnPath(): string | null {
    if (typeof window === "undefined") return null
    return readReturnPathFromSearch(window.location.search) ?? peekReturnPath()
}

export default function LoginPage() {
    const router = useRouter()
    const token = useAuthStore((state) => state.token)
    const isLoading = useAuthStore((state) => state.isLoading)
    const [mode, setMode] = useState<Mode>(() => (hasJoinedHere() ? "login" : "signup"))
    const [consent, setConsent] = useState(NO_CONSENT)
    const [showError, setShowError] = useState(false)
    // Read on every render: a rejected login is noticed while this page is already open.
    const reason = readSignInNotice()
    const { title, body } = MODES.find(({ id }) => id === mode)!

    // Already logged in and sent here with a return path (e.g. /admin after a browser restart):
    // go straight back. The role cookie was re-set on rehydrate, or by the renewal that comes first for an expired
    // token. With that one there is no cookie, so /admin would send the member straight back here.
    useEffect(() => {
        if (isLoading || !token || isTokenExpired(token)) return
        const fromQuery = readReturnPathFromSearch(window.location.search)
        if (!fromQuery) return
        consumeReturnPath()
        router.replace(fromQuery)
    }, [isLoading, token, router])

    const handleSocialLogin = (provider: string) => {
        if (mode === "signup") {
            if (!isConsentComplete(consent)) {
                setShowError(true)
                focusMissingConsent(consent)
                return
            }
            rememberPendingConsent()
        } else {
            // A provider account that never joined is asked for consent in /onboarding.
            clearPendingConsent()
        }
        // The OAuth round trip only carries token/mode back, so keep the return path in sessionStorage.
        rememberReturnPath(resolveReturnPath())
        // Ends an earlier link attempt: from here on another account may be signed in.
        rememberOAuthIntent("login")
        window.location.href = `${getBackendBaseUrl()}/oauth2/authorization/${provider}`
    }

    return (
        <main className="grid min-h-full w-full grid-cols-1 grid-rows-[auto_1fr] lg:grid-cols-[1.12fr_1fr] lg:grid-rows-1">
            <div className="relative isolate flex min-h-[clamp(9rem,20dvh,18rem)] flex-col justify-between gap-6 overflow-hidden bg-ink p-6 short:min-h-36 short:gap-3 short:py-4 text-white sm:px-10 lg:min-h-full lg:p-14">
                <Image src="/images/strength.webp" fill priority unoptimized alt="" className="-z-20 object-cover object-[60%_35%]" />
                <div className="absolute inset-0 -z-10 bg-[linear-gradient(35deg,#030f22ef,#030f2210_65%)]" aria-hidden />
                <Link href="/" aria-label="핏코어 홈" className="inline-flex min-h-11 items-center self-start [&_svg]:text-mint"><Wordmark /></Link>
                <p className="text-[clamp(1.65rem,4vw,3.8rem)] leading-[1.12] font-extrabold tracking-[-.04em]">오늘의 나에게<br />맞는 운동.</p>
            </div>
            <div className="mx-auto my-auto flex w-full max-w-[29rem] flex-col gap-4 px-5 py-7 short:py-4 sm:px-8 sm:py-10">
                {reason && <Notice title={NOTICES[reason].title}>{NOTICES[reason].body}</Notice>}

                <div role="group" aria-label="시작 방법" className="grid grid-cols-2 gap-1 rounded-control bg-surface p-1">
                    {MODES.map(({ id, label }) => (
                        <button
                            key={id}
                            type="button"
                            aria-pressed={mode === id}
                            onClick={() => setMode(id)}
                            className={cx("min-h-11 rounded-control text-body-sm font-bold", mode === id ? "bg-ground text-ink shadow-sm" : "text-ink-2 hover:text-ink")}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                <div>
                    <h1 className="text-headline font-bold text-ink">{title}</h1>
                    <p className="mt-1 text-body-sm text-ink-2">{body}</p>
                </div>

                {mode === "signup" && <ConsentFields value={consent} onChange={setConsent} showError={showError} />}

                <div className="flex flex-col gap-2">
                    <SocialButton provider="kakao" imageSrc="/images/kakao.png" onClick={handleSocialLogin} />
                    <SocialButton provider="naver" imageSrc="/images/naver.png" onClick={handleSocialLogin} />
                    <SocialButton provider="google" imageSrc="/images/google.png" onClick={handleSocialLogin} />
                </div>

                <footer className="flex flex-col items-center text-center text-caption text-ink-2">
                    {mode === "login" && (
                        <>
                            <p>처음 쓰는 계정이면 로그인한 뒤 약관 동의부터 확인해요.</p>
                            <nav aria-label="약관" className="flex items-center gap-2">
                                <Link href="/terms" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center px-2 font-bold text-ink underline underline-offset-2">
                                    이용약관<span className="sr-only"> (새 창)</span>
                                </Link>
                                <span aria-hidden>·</span>
                                <Link href="/privacy" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center px-2 font-bold text-ink underline underline-offset-2">
                                    개인정보 처리방침<span className="sr-only"> (새 창)</span>
                                </Link>
                            </nav>
                        </>
                    )}
                    <Link href="/" className="flex min-h-11 items-center justify-center gap-2 text-body-sm font-medium text-ink-2 hover:text-ink"><ArrowLeft size={16} aria-hidden />홈으로 돌아가기</Link>
                </footer>
            </div>
        </main>
    )
}
