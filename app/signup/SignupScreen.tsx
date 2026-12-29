"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import SocialButton from "@/app/components/SocialButton"
import ConsentFields, { focusMissingConsent, isConsentComplete, NO_CONSENT } from "@/app/login/ConsentFields"
import AuthFrame from "@/components/auth/AuthFrame"
import AuthTabs from "@/components/auth/AuthTabs"
import { EmailAddressForm, EmailProofForm, ProblemNotice, useRequest } from "@/components/auth/EmailForms"
import { InvitePreviewCard, kindOf, mayGoOn } from "@/components/auth/InviteCard"
import InviteCodeForm from "@/components/auth/InviteCodeForm"
import { SignInNoticeBox } from "@/components/auth/SignInNoticeBox"
import { useInvitePreview } from "@/components/auth/useInvitePreview"
import { Button, ButtonLink, Notice } from "@/components/ui"
import { emailAuthApi, publicProblem, type EmailAuthProblem, type SocialProvider } from "@/lib/auth/emailAuthApi"
import { finishEmailSignup, leaveForSocialSignup } from "@/lib/auth/handoff"
import { clearChallenge, readChallenge, saveChallenge, type SavedChallenge } from "@/lib/auth/savedChallenge"
import { dropInvite, isDelegationToken, useHeldInvite, type HeldInvite } from "@/lib/invite/inviteCode"
import { INVITE_PATH, LOGIN_PATH, PASSWORD_RESET_PATH } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"

const INVITE_ONLY = "핏코어는 초대받은 분만 가입할 수 있어요."
const PROVIDERS: readonly SocialProvider[] = ["kakao", "naver", "google"]

/** Signing up needs an invitation. Everything that makes an account starts here, with the consent ticked first. */
export default function SignupScreen() {
    const token = useAuthStore((state) => state.token)
    const isLoading = useAuthStore((state) => state.isLoading)
    const invite = useHeldInvite()

    // Not decided before the login has been checked: one that has ended does not stop anybody from signing up.
    if (token) return isLoading ? null : <AlreadySignedIn />
    return invite ? <WithInvite key={invite.turn} invite={invite} /> : <WithoutInvite />
}

/** The login in use is not replaced by an account that is only being made. */
function AlreadySignedIn() {
    return (
        <AuthFrame title="이미 로그인했어요" body="초대는 지금 쓰는 계정으로 받을 수 있어요. 새로 가입하려면 마이 화면에서 먼저 로그아웃해 주세요.">
            <div className="flex flex-col gap-2">
                <ButtonLink href={INVITE_PATH} variant="primary" size="lg" block>
                    지금 계정으로 초대 받기
                </ButtonLink>
                <ButtonLink href="/" variant="ghost" size="lg" block>
                    홈으로
                </ButtonLink>
            </div>
        </AuthFrame>
    )
}

function WithoutInvite() {
    // The browser threw this page away while the member was reading the mail. The code in it is still good.
    const [waiting] = useState(() => readChallenge("signup") !== null)
    return (
        <AuthFrame title="초대로 가입" body={INVITE_ONLY}>
            <SignInNoticeBox />
            <AuthTabs current="signup" />
            {waiting && (
                <Notice title="가입을 이어서 할 수 있어요">받은 초대 링크를 다시 열거나 붙여 넣어 주세요. 메일로 받은 코드는 그대로 쓸 수 있어요.</Notice>
            )}
            <InviteCodeForm submitLabel="초대 확인하고 가입" />
            <p className="text-body-sm text-ink-2">초대가 없다면 트레이너에게 초대 링크나 QR을 보여 달라고 해 주세요.</p>
        </AuthFrame>
    )
}

type Step = { name: "methods" } | { name: "address"; email?: string } | ({ name: "proof" } & SavedChallenge)

function WithInvite({ invite }: { invite: HeldInvite }) {
    const { code } = invite
    const isDelegation = isDelegationToken(code)
    const { state, retry } = useInvitePreview(invite, null)
    const [consent, setConsent] = useState(NO_CONSENT)
    const [showError, setShowError] = useState(false)
    const [resumed] = useState(() => readChallenge("signup"))
    const [step, setStep] = useState<Step>(resumed ? { name: "proof", ...resumed } : { name: "methods" })
    /** The server refused the invitation while the account was being made. The code from the mail is still good. */
    const [refused, setRefused] = useState(false)
    const { busy, problem, setProblem, run } = useRequest(publicProblem)
    const leaving = useRef<AbortController | null>(null)
    const [isLeaving, setIsLeaving] = useState(false)
    const kind = kindOf(state, isDelegation)

    useEffect(() => {
        // Back from the provider can restore this page as it was left, with its buttons still waiting.
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) setIsLeaving(false)
        }
        window.addEventListener("pageshow", onPageShow)
        return () => {
            window.removeEventListener("pageshow", onPageShow)
            // A late ticket must not pull somebody away from another screen.
            leaving.current?.abort()
        }
    }, [])

    const agreed = (): boolean => {
        if (isConsentComplete(consent)) return true
        setShowError(true)
        focusMissingConsent(consent)
        return false
    }

    const signUpWith = (provider: SocialProvider) => {
        if (busy || isLeaving || !agreed()) return
        const controller = new AbortController()
        leaving.current = controller
        void run(async () => {
            if (await leaveForSocialSignup({ provider, code, kind, signal: controller.signal })) setIsLeaving(true)
        })
    }

    const chooseEmail = () => {
        if (busy || isLeaving || !agreed()) return
        void run(async () => {
            const available = await emailAuthApi.available().catch((error: unknown) => {
                // A server without this question. Asking for the code then tells whether it has email accounts.
                if (publicProblem(error).kind === "unsupported") return true
                throw error
            })
            if (available) setStep({ name: "address" })
            else setProblem({ kind: "unavailable", retryAfterSec: null })
        })
    }

    const requestCode = async (email: string) => {
        const saved = { email, challenge: await emailAuthApi.startSignup(email) }
        saveChallenge("signup", saved)
        setStep({ name: "proof", ...saved })
    }

    const changeInvite = (
        <Button variant="ghost" className="self-start" onClick={() => dropInvite(code)}>
            다른 초대 쓰기
        </Button>
    )
    const signInInstead = ({ kind: failure }: EmailAuthProblem) =>
        // Without an answer the account may exist already.
        failure === "registered" || failure === "unknown" ? (
            <div className="flex flex-wrap gap-2">
                <ButtonLink href={LOGIN_PATH}>로그인하기</ButtonLink>
                <ButtonLink href={PASSWORD_RESET_PATH}>비밀번호 다시 정하기</ButtonLink>
            </div>
        ) : null

    // Nothing is asked of somebody whose invitation cannot be used.
    if (!mayGoOn(state) || refused) {
        const invalid = refused || (state.status === "failed" && state.problem.kind === "invalid")
        return (
            <AuthFrame title="초대로 가입" body={INVITE_ONLY} step={invalid ? "invalid" : "checking"}>
                <AuthTabs current="signup" />
                {!refused ? (
                    <InvitePreviewCard state={state} isDelegation={isDelegation} onRetry={retry} />
                ) : isDelegation ? (
                    <Notice tone="danger" title="이 초대로 가입하지 못했어요">
                        초대받은 이메일이 아니거나, 이미 썼거나 기간이 끝났을 수 있어요. 만들어진 계정은 없어요. 같은 링크를 다시 붙여 넣으면 이메일 주소를
                        바꿀 수 있어요.
                    </Notice>
                ) : (
                    <ProblemNotice problem={{ kind: "invitationInvalid", retryAfterSec: null }} />
                )}
                {invalid && <InviteCodeForm submitLabel={refused ? "초대 다시 확인" : "다른 초대 확인"} />}
            </AuthFrame>
        )
    }

    if (step.name === "address") {
        return (
            <AuthFrame title="이메일로 가입" body="메일로 받은 코드로 본인 이메일인지 확인해요." step="address">
                <EmailAddressForm
                    initial={step.email}
                    submitLabel="확인 코드 받기"
                    hint={isDelegation ? "초대받은 이메일 주소를 입력해 주세요." : undefined}
                    read={publicProblem}
                    onSubmit={requestCode}
                />
                <Button variant="ghost" onClick={() => setStep({ name: "methods" })}>
                    다른 방법으로 가입
                </Button>
            </AuthFrame>
        )
    }

    if (step.name === "proof") {
        return (
            <AuthFrame title="코드 확인과 비밀번호" body="코드를 입력하고 로그인에 쓸 비밀번호를 정해 주세요." step="proof">
                {/* The ticks were lost with the page that this one replaced. */}
                {resumed && <ConsentFields value={consent} onChange={setConsent} showError={showError} />}
                <EmailProofForm
                    email={step.email}
                    challenge={step.challenge}
                    submitLabel="가입하기"
                    withName
                    read={publicProblem}
                    onResend={() => requestCode(step.email)}
                    onChangeEmail={() => {
                        clearChallenge()
                        setStep({ name: "address", email: step.email })
                    }}
                    onSubmit={async (proof) => {
                        if (!agreed()) return
                        let loginCode: string
                        try {
                            loginCode = await emailAuthApi.completeSignup({ ...proof, invitationCode: code })
                        } catch (error) {
                            if (["invitationInvalid", "invitationRequired"].includes(publicProblem(error).kind)) setRefused(true)
                            throw error
                        }
                        clearChallenge()
                        await finishEmailSignup(loginCode, kind)
                    }}
                    problemAction={signInInstead}
                />
            </AuthFrame>
        )
    }

    return (
        <AuthFrame title="초대로 가입" body="약관에 동의하고, 앞으로 로그인할 방법을 골라 주세요.">
            <InvitePreviewCard state={state} isDelegation={isDelegation} onRetry={retry} />
            <ConsentFields value={consent} onChange={setConsent} showError={showError} />
            {problem &&
                (isDelegation ? (
                    <Notice tone="danger" title="지금은 이메일로 가입할 수 없어요">
                        이 초대는 이메일로만 가입할 수 있어요. 잠시 뒤 다시 시도해 주세요.
                    </Notice>
                ) : (
                    <ProblemNotice problem={problem} />
                ))}
            <div className="flex flex-col gap-2" aria-busy={busy || isLeaving}>
                {/* The server takes this kind of invitation only together with the invited email address. */}
                {!isDelegation &&
                    PROVIDERS.map((provider) => (
                        <SocialButton
                            key={provider}
                            provider={provider}
                            imageSrc={`/images/${provider}.png`}
                            isSignup
                            disabled={busy || isLeaving}
                            onClick={() => signUpWith(provider)}
                        />
                    ))}
                <Button variant={isDelegation ? "primary" : "secondary"} size="lg" block disabled={busy || isLeaving} onClick={chooseEmail}>
                    이메일로 가입
                </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3">
                {changeInvite}
                <Link href={LOGIN_PATH} className="inline-flex min-h-11 items-center px-2 text-body-sm font-bold text-ink underline underline-offset-2">
                    이미 계정이 있어요
                </Link>
            </div>
        </AuthFrame>
    )
}
