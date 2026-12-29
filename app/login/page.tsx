"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { useRouter } from "next/navigation"
import SocialButton from "@/app/components/SocialButton"
import AuthFrame from "@/components/auth/AuthFrame"
import AuthTabs from "@/components/auth/AuthTabs"
import { ProblemNotice, useRequest } from "@/components/auth/EmailForms"
import PasswordField from "@/components/auth/PasswordField"
import { SignInNoticeBox } from "@/components/auth/SignInNoticeBox"
import { useAuthStore } from "@/store/authStore"
import { Button, TextField } from "@/components/ui"
import { emailAuthApi, publicProblem, type SocialProvider } from "@/lib/auth/emailAuthApi"
import { emailError, normalizeEmail } from "@/lib/auth/emailRules"
import { finishEmailLogin, leaveForProvider } from "@/lib/auth/handoff"
import { isTokenExpired } from "@/lib/session/token"
import { consumeReturnPath, PASSWORD_RESET_PATH, peekReturnPath, readReturnPathFromSearch } from "@/lib/axios/authRedirect"

/** `?next=` wins; otherwise the path the guard or the 401 handler stashed. */
function resolveReturnPath(): string | null {
    if (typeof window === "undefined") return null
    return readReturnPathFromSearch(window.location.search) ?? peekReturnPath()
}

export default function LoginPage() {
    const router = useRouter()
    const token = useAuthStore((state) => state.token)
    const isLoading = useAuthStore((state) => state.isLoading)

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

    const loginWith = (provider: string) => leaveForProvider(provider as SocialProvider, resolveReturnPath())

    return (
        <AuthFrame title="로그인" body="가입할 때 쓴 방법으로 로그인해 주세요.">
            <SignInNoticeBox />
            <AuthTabs current="login" />

            <div className="flex flex-col gap-2">
                <SocialButton provider="kakao" imageSrc="/images/kakao.png" onClick={loginWith} />
                <SocialButton provider="naver" imageSrc="/images/naver.png" onClick={loginWith} />
                <SocialButton provider="google" imageSrc="/images/google.png" onClick={loginWith} />
            </div>

            <div className="flex items-center gap-3 text-caption text-ink-2" role="separator" aria-label="또는 이메일로 로그인">
                <span className="h-px flex-1 bg-hairline" />
                또는 이메일로
                <span className="h-px flex-1 bg-hairline" />
            </div>
            <EmailLoginForm />

            <footer className="flex flex-col items-center text-center text-caption text-ink-2">
                <nav aria-label="약관" className="flex items-center gap-2">
                    <Link href="/terms" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center px-2 font-bold text-ink underline underline-offset-2">
                        이용약관<span className="sr-only"> (새 창)</span>
                    </Link>
                    <span aria-hidden>·</span>
                    <Link href="/privacy" target="_blank" rel="noopener" className="inline-flex min-h-11 items-center px-2 font-bold text-ink underline underline-offset-2">
                        개인정보 처리방침<span className="sr-only"> (새 창)</span>
                    </Link>
                </nav>
                {/* Signed in, this page only confirms the login again. Without one home would lead back here. */}
                {token && (
                    <Link href="/" className="flex min-h-11 items-center justify-center gap-2 text-body-sm font-medium text-ink-2 hover:text-ink">
                        <ArrowLeft size={16} aria-hidden />
                        홈으로 돌아가기
                    </Link>
                )}
            </footer>
        </AuthFrame>
    )
}

/** A wrong password changes nothing: a login that is in use stays until a new one has really arrived. */
function EmailLoginForm() {
    const [email, setEmail] = useState("")
    const [password, setPassword] = useState("")
    const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
    const emailField = useRef<HTMLInputElement>(null)
    const passwordField = useRef<HTMLInputElement>(null)
    const { busy, problem, run } = useRequest(publicProblem)

    const submit = async (event: FormEvent) => {
        event.preventDefault()
        // No other rule for the password here: one from before a rule changed still has to work.
        const found = { email: emailError(email), password: password ? undefined : "비밀번호를 입력해 주세요." }
        setErrors(found)
        if (found.email) return emailField.current?.focus()
        if (found.password) return passwordField.current?.focus()
        const failed = await run(async () => {
            await finishEmailLogin(await emailAuthApi.login(normalizeEmail(email), password), resolveReturnPath())
        })
        if (failed?.kind === "login") passwordField.current?.focus()
    }

    return (
        <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-3">
            <TextField
                ref={emailField}
                label="이메일"
                type="email"
                name="email"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                error={errors.email}
                value={email}
                onChange={(event) => {
                    setEmail(event.target.value)
                    setErrors((current) => ({ ...current, email: undefined }))
                }}
            />
            <PasswordField
                ref={passwordField}
                label="비밀번호"
                name="password"
                autoComplete="current-password"
                enterKeyHint="go"
                error={errors.password}
                value={password}
                onChange={(event) => {
                    setPassword(event.target.value)
                    setErrors((current) => ({ ...current, password: undefined }))
                }}
            />
            {problem && <ProblemNotice problem={problem} />}
            <Button type="submit" variant="primary" size="lg" block loading={busy}>
                이메일로 로그인
            </Button>
            <Link href={PASSWORD_RESET_PATH} className="inline-flex min-h-11 items-center self-center px-2 text-body-sm font-bold text-ink underline underline-offset-2">
                비밀번호를 잊었어요
            </Link>
        </form>
    )
}
