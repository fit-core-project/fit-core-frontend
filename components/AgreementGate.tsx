"use client"

import { usePathname } from "next/navigation"
import { useAuthStore } from "@/store/authStore"
import { checkAgreement, useAgreementPhase } from "@/store/agreementStore"
import { isProtectedPath, markManualLogout } from "@/lib/axios/authRedirect"
import { Button } from "@/components/ui"

const CONSENT_PATH = "/onboarding"

/** Home shows records once signed in, so it counts although it is public. */
const isPrivatePath = (pathname: string) => pathname === "/" || isProtectedPath(pathname)

/** Where a signed-in account without consent has to leave for /onboarding: everything private, /admin and the player too. */
export const needsConsentFirst = (pathname: string) => isPrivatePath(pathname) && pathname !== CONSENT_PATH

/**
 * Mounts private screens only after the server confirmed this account's consent, so none of them reads or shows a record
 * before. /onboarding also opens while consent is missing: it is where the member gives it.
 */
export default function AgreementGate({ children }: { children: React.ReactNode }) {
    const token = useAuthStore((state) => state.token)
    const phase = useAgreementPhase()
    const pathname = usePathname()

    const asksHere = !needsConsentFirst(pathname) && (phase === "required" || phase === "outdated")
    if (!token || !isPrivatePath(pathname) || phase === "accepted" || asksHere) return <>{children}</>
    if (phase === "failed") return <CheckFailed token={token} />
    return (
        <div className="flex flex-1 items-center justify-center bg-ground px-4">
            <p role="status" className="text-body text-ink-2">
                약관 동의를 확인하고 있어요
            </p>
        </div>
    )
}

function CheckFailed({ token }: { token: string }) {
    const logout = useAuthStore((state) => state.logout)

    return (
        <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 bg-ground px-4 py-10">
            <div role="alert">
                <h1 className="text-title font-bold text-ink">약관 동의를 확인하지 못했어요</h1>
                <p className="mt-1 text-body-sm text-ink-2">확인이 끝나야 기록을 열 수 있어요. 연결을 확인하고 다시 시도해 주세요. 저장된 기록은 그대로예요.</p>
            </div>
            <div className="flex flex-col gap-2">
                <Button variant="primary" size="lg" block onClick={() => void checkAgreement(token).catch(() => {})}>
                    다시 확인
                </Button>
                <Button
                    variant="ghost"
                    size="lg"
                    block
                    onClick={() => {
                        markManualLogout()
                        logout()
                    }}
                >
                    로그아웃
                </Button>
            </div>
        </main>
    )
}
