"use client"

import { useState } from "react"
import AuthFrame from "@/components/auth/AuthFrame"
import { EmailAddressForm, EmailProofForm } from "@/components/auth/EmailForms"
import { ButtonLink } from "@/components/ui"
import { emailAuthApi, publicProblem } from "@/lib/auth/emailAuthApi"
import { clearChallenge, readChallenge, saveChallenge, type SavedChallenge } from "@/lib/auth/savedChallenge"
import { LOGIN_PATH } from "@/lib/axios/authRedirect"

type Step = { name: "address"; email?: string } | ({ name: "proof" } & SavedChallenge) | { name: "done" }

export default function PasswordResetScreen() {
    const [step, setStep] = useState<Step>(() => {
        const saved = readChallenge("reset")
        return saved ? { name: "proof", ...saved } : { name: "address" }
    })

    const requestCode = async (email: string) => {
        const saved = { email, challenge: await emailAuthApi.forgotPassword(email) }
        saveChallenge("reset", saved)
        setStep({ name: "proof", ...saved })
    }

    if (step.name === "done") {
        return (
            <AuthFrame title="비밀번호를 바꿨어요" body="이메일로 로그인해 둔 다른 기기에서는 모두 로그아웃돼요." step="done">
                <ButtonLink href={LOGIN_PATH} variant="primary" size="lg" block>
                    새 비밀번호로 로그인
                </ButtonLink>
            </AuthFrame>
        )
    }

    if (step.name === "proof") {
        return (
            <AuthFrame title="새 비밀번호 정하기" body="메일로 받은 코드와 새 비밀번호를 입력해 주세요." step="proof">
                <EmailProofForm
                    email={step.email}
                    challenge={step.challenge}
                    submitLabel="비밀번호 바꾸기"
                    passwordLabel="새 비밀번호"
                    read={publicProblem}
                    onResend={() => requestCode(step.email)}
                    onChangeEmail={() => {
                        clearChallenge()
                        setStep({ name: "address", email: step.email })
                    }}
                    onSubmit={async (proof) => {
                        await emailAuthApi.resetPassword(proof)
                        clearChallenge()
                        setStep({ name: "done" })
                    }}
                />
            </AuthFrame>
        )
    }

    return (
        <AuthFrame title="비밀번호를 잊었나요?" body="이메일로 가입했다면 메일로 받은 코드로 다시 정할 수 있어요." step="address">
            <EmailAddressForm
                initial={step.email}
                submitLabel="확인 코드 받기"
                hint="소셜 계정으로만 가입했다면 비밀번호가 없어요. 로그인 화면에서 그 버튼을 눌러 주세요."
                read={publicProblem}
                onSubmit={requestCode}
            />
            <ButtonLink href={LOGIN_PATH} variant="ghost" size="lg" block>
                로그인으로 돌아가기
            </ButtonLink>
        </AuthFrame>
    )
}
