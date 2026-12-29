"use client"

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { toast } from "sonner"
import { decodeSession, readRequestAccountId, resolveGate, subscribeAccount } from "@/app/trainer/session"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { EmailAddressForm, EmailProofForm, ProblemNotice, useRequest } from "@/components/auth/EmailForms"
import { isPersonaPage } from "@/lib/persona/page"
import { usePersonaPage } from "@/components/persona/usePersonaPage"
import { Button, Section, Skeleton, Surface } from "@/components/ui"
import { emailLinkApi, emailProblem, type EmailAuthProblem, type EmailChallenge } from "@/lib/auth/emailAuthApi"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import { goToLogin } from "../ownerLink/ownerLinkFlow"

interface EmailLinkProps {
    /** The login methods of the account are others now, which decides what else may be unlinked. */
    onChanged: () => void
}

/** Adds an email and password to the signed-in account, or takes them away. Every change is the server's decision. */
export default function EmailLink({ onChanged }: EmailLinkProps) {
    const token = useAuthStore((state) => state.token)
    const isLoading = useAuthStore((state) => state.isLoading)
    const session = useMemo(() => decodeSession(token), [token])
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    const demoMode = useSyncExternalStore(subscribeAccount, isDemoMode, () => false)
    const isRole = usePersonaPage().mode !== "owner" || isPersonaPage()
    // A test account has no login of its own. The section for the social logins says so.
    if (isRole || !session || resolveGate({ isLoading, session, demoMode, requestAccountId }) !== "ready") return null
    return (
        <Section title="이메일 로그인">
            <AccountEmailLink key={session.accountId} accountId={session.accountId} onChanged={onChanged} />
        </Section>
    )
}

type Status = { email: string | null; problem: null } | { email: null; problem: EmailAuthProblem }

const loadStatus = (accountId: string): Promise<Status> =>
    emailLinkApi.get(accountId).then(
        (email) => ({ email, problem: null }),
        (error: unknown) => ({ email: null, problem: emailProblem(error) }),
    )

type Step = { name: "idle" | "address" | "remove" } | { name: "proof"; email: string; challenge: EmailChallenge }

/** Somebody else, or an answer that got lost, may have changed it already. Only a new look at the server tells. */
const OUTDATED = ["linked", "changed", "unknown"]

function AccountEmailLink({ accountId, onChanged }: EmailLinkProps & { accountId: string }) {
    const status = useAccountResource(accountId, loadStatus)
    const [step, setStep] = useState<Step>({ name: "idle" })
    const removal = useRequest(emailProblem)
    const panel = useRef<HTMLDivElement>(null)

    // The pressed button is gone, so take the reader to what has come in its place.
    const shown = useRef(step.name)
    useEffect(() => {
        if (shown.current === step.name) return
        shown.current = step.name
        panel.current?.focus()
    }, [step.name])

    const start = () => {
        removal.setProblem(null)
        setStep({ name: "address" })
    }
    const lookAgain = () => {
        removal.setProblem(null)
        setStep({ name: "idle" })
        status.reload()
        onChanged()
    }
    const request = async (email: string) => setStep({ name: "proof", email, challenge: await emailLinkApi.start(accountId, email) })

    const remove = () =>
        removal.run(async () => {
            try {
                await emailLinkApi.remove(accountId)
            } catch (error) {
                setStep({ name: "idle" })
                if (emailProblem(error).kind !== "session") status.reload()
                throw error
            }
            toast.success("이메일 로그인을 해제했어요")
            lookAgain()
        })

    const actionFor = (problem: EmailAuthProblem) => {
        if (problem.kind === "reauth" || problem.kind === "reverse" || problem.kind === "unlinkForbidden") {
            return <Button onClick={() => goToLogin(accountId)}>로그인 화면으로 가기</Button>
        }
        return OUTDATED.includes(problem.kind) && <Button onClick={lookAgain}>지금 상태 확인</Button>
    }

    if (!status.data) return <Skeleton className="h-20 w-full" />
    const { email, problem } = status.data

    if (problem) {
        return (
            <ProblemNotice
                problem={problem}
                action={
                    problem.kind !== "unsupported" && (
                        <Button loading={status.loading} onClick={status.reload}>
                            다시 확인
                        </Button>
                    )
                }
            />
        )
    }

    const cancel = (
        <Button variant="ghost" block onClick={() => setStep({ name: "idle" })}>
            취소
        </Button>
    )

    return (
        <div ref={panel} role="group" aria-label="이메일 로그인" tabIndex={-1} className="flex min-w-0 scroll-mt-5 flex-col gap-3 rounded-panel">
            {step.name === "idle" && (
                <>
                    <p className="min-w-0 text-body-sm [overflow-wrap:anywhere] text-ink-2">
                        {email ? (
                            <>
                                <strong className="text-ink">{email}</strong> 주소와 비밀번호로도 로그인할 수 있어요.
                            </>
                        ) : (
                            "이메일과 비밀번호를 추가하면 소셜 계정 없이도 이 프로필에 로그인할 수 있어요."
                        )}
                    </p>
                    {removal.problem && <ProblemNotice problem={removal.problem} action={actionFor(removal.problem)} />}
                    {email ? (
                        <Button variant="danger-ghost" className="self-start" disabled={status.loading} onClick={() => setStep({ name: "remove" })}>
                            이메일 연결 해제
                        </Button>
                    ) : (
                        <Button block disabled={status.loading} onClick={start}>
                            이메일 로그인 추가
                        </Button>
                    )}
                </>
            )}

            {step.name === "address" && (
                <>
                    <p className="text-body-sm text-ink-2">
                        메일로 받은 코드로 본인 주소인지 확인해요. 로그인한 지 5분이 지났다면 다시 로그인해야 해요.
                    </p>
                    <EmailAddressForm submitLabel="코드 받기" read={emailProblem} onSubmit={request} problemAction={actionFor} />
                    {cancel}
                </>
            )}

            {step.name === "proof" && (
                <>
                    <EmailProofForm
                        email={step.email}
                        challenge={step.challenge}
                        submitLabel="이메일 로그인 추가"
                        read={emailProblem}
                        onResend={() => request(step.email)}
                        onChangeEmail={() => setStep({ name: "address" })}
                        onSubmit={async (proof) => {
                            await emailLinkApi.confirm(accountId, proof)
                            toast.success("이메일 로그인을 추가했어요")
                            lookAgain()
                        }}
                        problemAction={actionFor}
                    />
                    <p className="text-body-sm text-ink-2">
                        이 주소로 만든 빈 계정이 있다면 지금 프로필로 옮겨져요. 기록이 있는 계정끼리는 합치지 않아요.
                    </p>
                    {cancel}
                </>
            )}

            {step.name === "remove" && (
                <Surface>
                    <h3 className="text-body font-bold text-ink">이메일 연결을 해제할까요?</h3>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-body-sm text-ink-2">
                        <li>해제하면 이 이메일과 비밀번호로는 로그인할 수 없어요.</li>
                        <li>지금 로그인과 이 프로필의 기록은 그대로예요.</li>
                    </ul>
                    <div className="mt-4 flex flex-wrap gap-2">
                        <Button variant="danger" loading={removal.busy} onClick={() => void remove()}>
                            확인했어요, 해제하기
                        </Button>
                        <Button disabled={removal.busy} onClick={() => setStep({ name: "idle" })}>
                            취소
                        </Button>
                    </div>
                </Surface>
            )}
        </div>
    )
}
