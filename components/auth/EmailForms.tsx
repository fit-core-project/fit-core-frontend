"use client"

import { useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react"
import { Button, Notice, TextField } from "@/components/ui"
import { normalizeEmailCode, type EmailAuthProblem, type EmailChallenge, type EmailProof } from "@/lib/auth/emailAuthApi"
import { emailCodeError, emailError, NAME_MAX, normalizeEmail, PASSWORD_HINT, passwordError } from "@/lib/auth/emailRules"
import { problemText } from "./emailCopy"
import PasswordField from "./PasswordField"

export function ProblemNotice({ problem, action }: { problem: EmailAuthProblem; action?: ReactNode }) {
    const { title, body } = problemText(problem)
    return (
        <Notice tone="danger" title={title}>
            <p>{body}</p>
            {action && <div className="mt-2">{action}</div>}
        </Notice>
    )
}

/**
 * Runs one request at a time. A second tap that comes before React has drawn the disabled button does nothing. It gets null
 * as well, so what follows a success belongs into `request` and not after `run`.
 */
export function useRequest(read: (error: unknown) => EmailAuthProblem) {
    const running = useRef(false)
    const [busy, setBusy] = useState(false)
    const [problem, setProblem] = useState<EmailAuthProblem | null>(null)

    const run = async (request: () => Promise<void>): Promise<EmailAuthProblem | null> => {
        if (running.current) return null
        running.current = true
        setBusy(true)
        setProblem(null)
        try {
            await request()
            return null
        } catch (error) {
            const found = read(error)
            setProblem(found)
            return found
        } finally {
            running.current = false
            setBusy(false)
        }
    }
    return { busy, problem, setProblem, run }
}

interface EmailAddressFormProps {
    initial?: string
    submitLabel: string
    hint?: string
    read: (error: unknown) => EmailAuthProblem
    /** Asks for the code and moves on. A failure stays here. */
    onSubmit: (email: string) => Promise<void>
    problemAction?: (problem: EmailAuthProblem) => ReactNode
}

export function EmailAddressForm({ initial = "", submitLabel, hint, read, onSubmit, problemAction }: EmailAddressFormProps) {
    const [email, setEmail] = useState(initial)
    const [error, setError] = useState<string>()
    const field = useRef<HTMLInputElement>(null)
    const { busy, problem, run } = useRequest(read)

    const submit = (event: FormEvent) => {
        event.preventDefault()
        const wrong = emailError(email)
        setError(wrong)
        if (wrong) return field.current?.focus()
        void run(() => onSubmit(normalizeEmail(email)))
    }

    return (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            <TextField
                ref={field}
                label="이메일"
                type="email"
                name="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="send"
                hint={hint}
                error={error}
                value={email}
                onChange={(event) => {
                    setEmail(event.target.value)
                    setError(undefined)
                }}
            />
            {problem && <ProblemNotice problem={problem} action={problemAction?.(problem)} />}
            <Button type="submit" variant="primary" size="lg" block loading={busy}>
                {submitLabel}
            </Button>
        </form>
    )
}

function everySecond(listener: () => void): () => void {
    const timer = setInterval(listener, 1000)
    return () => clearInterval(timer)
}

/** Whole seconds until `at`, counting down on screen. */
const useSecondsUntil = (at: number): number =>
    useSyncExternalStore(everySecond, () => Math.max(0, Math.ceil((at - Date.now()) / 1000)), () => 0)

interface EmailProofFormProps {
    email: string
    challenge: EmailChallenge
    submitLabel: string
    passwordLabel?: string
    withName?: boolean
    read: (error: unknown) => EmailAuthProblem
    onResend: () => Promise<void>
    onChangeEmail: () => void
    /** Leaves this form when it worked. */
    onSubmit: (proof: EmailProof & { name: string }) => Promise<void>
    problemAction?: (problem: EmailAuthProblem) => ReactNode
}

/** The code from the mailbox together with the new password, for signing up, recovery and linking. */
export function EmailProofForm({
    email,
    challenge,
    submitLabel,
    passwordLabel = "비밀번호",
    withName = false,
    read,
    onResend,
    onChangeEmail,
    onSubmit,
    problemAction,
}: EmailProofFormProps) {
    const [code, setCode] = useState("")
    const [password, setPassword] = useState("")
    const [name, setName] = useState("")
    const [errors, setErrors] = useState<{ code?: string; password?: string }>({})
    const [resent, setResent] = useState(false)
    const codeField = useRef<HTMLInputElement>(null)
    const passwordField = useRef<HTMLInputElement>(null)
    const { busy, problem, setProblem, run } = useRequest(read)
    const wait = useSecondsUntil(challenge.resendAt)

    const submit = async (event: FormEvent) => {
        event.preventDefault()
        if (busy) return
        setResent(false)
        const found = { code: emailCodeError(normalizeEmailCode(code)), password: passwordError(password, email) }
        setErrors(found)
        if (found.code) return codeField.current?.focus()
        if (found.password) return passwordField.current?.focus()
        const failed = await run(() => onSubmit({ challengeId: challenge.challengeId, code, password, name }))
        // Said at the field it is about, and only there.
        if (failed?.kind !== "code" && failed?.kind !== "password") return
        const { title, body } = problemText(failed)
        setProblem(null)
        setErrors({ [failed.kind]: `${title}. ${body}` })
        ;(failed.kind === "code" ? codeField : passwordField).current?.focus()
    }

    const resend = () =>
        run(async () => {
            setErrors({})
            setResent(false)
            await onResend()
            setCode("")
            setResent(true)
            codeField.current?.focus()
        })

    return (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            <div className="rounded-control bg-surface px-4 py-3 text-body-sm text-ink">
                {/* The server never says whether an address can get a code, so this does not claim that one was sent. */}
                <p>
                    <strong className="break-all">{email}</strong> 메일함을 확인해 주세요. 코드는 10분 동안 쓸 수 있어요.
                </p>
                <p className="mt-1 text-ink-2">메일이 없으면 스팸함과 주소를 확인해 주세요.</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-1">
                    <Button variant="ghost" className="-ml-3" disabled={busy || wait > 0} onClick={() => void resend()}>
                        {wait > 0 ? `새 코드 받기 (${wait}초 뒤)` : "새 코드 받기"}
                    </Button>
                    <Button variant="ghost" disabled={busy} onClick={onChangeEmail}>
                        주소 바꾸기
                    </Button>
                </div>
                <p role="status" className="text-ink-2 empty:hidden">
                    {resent ? "새 코드를 요청했어요. 가장 최근 메일의 코드를 써 주세요." : ""}
                </p>
            </div>
            {/* Tells a password manager which account the new password belongs to. */}
            <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
            <TextField
                ref={codeField}
                label="메일로 받은 코드"
                hint="8자리예요. 띄어쓰기와 대소문자는 상관없어요."
                error={errors.code}
                value={code}
                onChange={(event) => {
                    setCode(event.target.value)
                    setErrors((current) => ({ ...current, code: undefined }))
                }}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                className="font-mono tracking-[.12em] uppercase"
            />
            <PasswordField
                ref={passwordField}
                label={passwordLabel}
                hint={PASSWORD_HINT}
                error={errors.password}
                autoComplete="new-password"
                name="new-password"
                value={password}
                onChange={(event) => {
                    setPassword(event.target.value)
                    setErrors((current) => ({ ...current, password: undefined }))
                }}
            />
            {withName && (
                <TextField label="이름" optional autoComplete="name" maxLength={NAME_MAX} value={name} onChange={(event) => setName(event.target.value)} />
            )}
            {problem && <ProblemNotice problem={problem} action={problemAction?.(problem)} />}
            <Button type="submit" variant="primary" size="lg" block loading={busy}>
                {submitLabel}
            </Button>
        </form>
    )
}
