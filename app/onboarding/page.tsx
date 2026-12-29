"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Wordmark from "@/app/components/Wordmark"
import { ChevronLeft } from "lucide-react"
import { useAuthStore } from "@/store/authStore"
import { acceptAgreement, isAgreementAccepted, useAgreementPhase, useAgreementStore } from "@/store/agreementStore"
import profileApiClient from "@/lib/api/profile/profileApiClient"
import { isOnboardingDone, isProfileOnboarded, markOnboardingDone } from "@/lib/api/profile/onboardingFlag"
import { consumeReturnPath, isOnboardingGuardedPath, markManualLogout, peekReturnPath } from "@/lib/axios/authRedirect"
import StepConsent from "./StepConsent"
import StepProfile from "./StepProfile"
import StepWorkout from "./StepWorkout"
import StepBody from "./StepBody"
import StepNutrition from "./StepNutrition"
import StepDone from "./StepDone"

type OnboardingStep = "consent" | "profile" | "workout" | "body" | "nutrition" | "done"

const STEPS: OnboardingStep[] = ["profile", "workout", "body", "nutrition"]

export default function OnboardingPage() {
    const router = useRouter()
    const token = useAuthStore((state) => state.token)
    const accountId = useAuthStore((state) => state.user?.id)
    const logout = useAuthStore((state) => state.logout)
    const phase = useAgreementPhase()
    const notice = useAgreementStore((state) => state.notice)
    const round = useAgreementStore((state) => state.round)
    const [setupStep, setStep] = useState<OnboardingStep>("profile")
    // Only the server's answer opens the setup steps. A profile that is already filled in does not.
    const step: OnboardingStep = phase === "accepted" ? setupStep : "consent"
    /** From the tap on 동의 until it is clear where to go next. */
    const [agreeing, setAgreeing] = useState(false)
    const leaving = agreeing && step !== "consent"
    // True once the 몸 상태 step recorded today's weight, so the done screen does not ask for a "first" record.
    const [weightSaved, setWeightSaved] = useState(false)
    const mainRef = useRef<HTMLElement>(null)
    const firstRender = useRef(true)

    useEffect(() => {
        if (step === "consent" || step === "done" || agreeing) return
        if (isOnboardingDone(accountId)) {
            router.replace("/")
        }
    }, [router, step, accountId, agreeing])

    // Move focus to the new step's heading so screen readers announce the change.
    useEffect(() => {
        if (firstRender.current) {
            firstRender.current = false
            return
        }
        document.getElementById("content")?.scrollTo({ top: 0 })
        const heading = mainRef.current?.querySelector<HTMLElement>(`[data-step="${step}"] h1`)
        if (heading) {
            heading.tabIndex = -1
            heading.focus({ preventScroll: true })
        }
    }, [step, round, leaving])

    const goToDone = () => {
        markOnboardingDone(accountId)
        setStep("done")
    }

    // StepConsent calls this only with both required boxes ticked.
    const agree = async () => {
        if (!token || agreeing) return
        setAgreeing(true)
        await acceptAgreement(token)
        if (isAgreementAccepted(token) && (await leaveIfSetUp())) return
        setAgreeing(false)
    }

    /** An account that is set up already only had to agree. /admin and the player never needed the setup steps. */
    const leaveIfSetUp = async (): Promise<boolean> => {
        const target = peekReturnPath()
        const needsSetup = !target || target.startsWith("/onboarding") || isOnboardingGuardedPath(target.split(/[?#]/)[0])
        if (needsSetup) {
            const profile = await profileApiClient.getMe().catch(() => null)
            if (!isProfileOnboarded(profile)) return false
            markOnboardingDone(accountId)
        }
        consumeReturnPath()
        router.replace(target && !target.startsWith("/onboarding") ? target : "/")
        return true
    }

    // AuthProvider then leaves for /login without a way back here.
    const decline = () => {
        markManualLogout()
        logout()
    }

    const stepIndex = leaving ? -1 : STEPS.indexOf(step)
    const counted = stepIndex >= 0
    const progress = ((stepIndex + 1) / STEPS.length) * 100
    const previousStep = stepIndex > 0 ? STEPS[stepIndex - 1] : null

    return (
        <div className="mx-auto flex min-h-full w-full max-w-xl flex-col bg-ground sm:px-6 sm:py-8">
            <div className="px-4 pb-6 pt-6">
                <div className="flex min-h-11 items-center justify-between gap-2">
                    {previousStep ? (
                        <button
                            type="button"
                            onClick={() => setStep(previousStep)}
                            className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-body-sm font-medium text-ink-2 hover:bg-surface hover:text-ink"
                        >
                            <ChevronLeft className="size-5" aria-hidden />
                            이전 단계
                        </button>
                    ) : (
                        <span className="text-brand"><Wordmark /></span>
                    )}
                    {counted && <span className="text-body-sm font-bold text-brand">시작 설정</span>}
                </div>
                {counted && (
                    <div className="mt-3 flex items-center gap-3">
                        <div
                            className="h-2 flex-1 overflow-hidden rounded-full bg-surface"
                            role="progressbar"
                            aria-label="시작 설정 진행"
                            aria-valuemin={1}
                            aria-valuemax={STEPS.length}
                            aria-valuenow={stepIndex + 1}
                            aria-valuetext={`${STEPS.length}단계 중 ${stepIndex + 1}단계`}
                        >
                            <div className="h-full rounded-full bg-brand transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${progress}%` }} />
                        </div>
                        <p className="text-body-sm font-bold tabular-nums text-ink" aria-hidden>
                            {stepIndex + 1} / {STEPS.length}
                        </p>
                    </div>
                )}
            </div>

            <main ref={mainRef} className="flex-1 px-4 pb-10">
                {step === "consent" ? (
                    // Nothing else is mounted yet: no profile is read or saved before the member agrees.
                    <div data-step="consent">
                        <StepConsent
                            key={round}
                            outdated={phase === "outdated"}
                            notice={notice}
                            saving={agreeing}
                            onAgree={() => void agree()}
                            onDecline={decline}
                        />
                    </div>
                ) : leaving ? (
                    <p role="status" className="text-body text-ink-2">
                        동의를 저장했어요. 다음 화면을 준비하고 있어요
                    </p>
                ) : (
                    <>
                        {/* Steps stay mounted so going back keeps what the user already entered. */}
                        <div data-step="profile" hidden={step !== "profile"}>
                            <StepProfile onNext={() => setStep("workout")} />
                        </div>
                        <div data-step="workout" hidden={step !== "workout"}>
                            <StepWorkout onNext={() => setStep("body")} />
                        </div>
                        <div data-step="body" hidden={step !== "body"}>
                            <StepBody
                                onNext={(result) => {
                                    if (result.weightSaved) setWeightSaved(true)
                                    setStep("nutrition")
                                }}
                            />
                        </div>
                        <div data-step="nutrition" hidden={step !== "nutrition"}>
                            <StepNutrition onNext={goToDone} />
                        </div>
                    </>
                )}
                {step === "done" && (
                    <div data-step="done">
                        <StepDone weightSaved={weightSaved} />
                    </div>
                )}
            </main>
        </div>
    )
}
