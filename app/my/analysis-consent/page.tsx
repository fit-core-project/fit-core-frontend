import type { Metadata } from "next"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import AnalysisConsent from "@/components/analysis-consent/AnalysisConsent"

export const metadata: Metadata = { title: "분석 동의 | Fit Core", robots: { index: false, follow: false } }

/**
 * A member's own choice and nothing else: no link to the research screens, and no check for a grant. It stays open while the
 * trainer features are off, because whoever agreed must be able to withdraw. AnalysisConsent asks for the login.
 */
export default function AnalysisConsentPage() {
    return (
        <main className="page-width page-body">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
                <header className="flex flex-col gap-2">
                    <Link href="/my" className="inline-flex min-h-11 items-center gap-2 self-start text-body-sm text-ink-2">
                        <ArrowLeft className="size-4" aria-hidden />
                        마이 페이지
                    </Link>
                    <h1 className="page-title">분석 동의</h1>
                    <p className="max-w-[60ch] text-body text-ink-2">내 기록을 집계에 쓸지 직접 정해요. 지금 로그인한 내 계정의 동의만 바뀌어요.</p>
                </header>
                <AnalysisConsent />
            </div>
        </main>
    )
}
