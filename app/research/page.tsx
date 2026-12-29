import type { Metadata } from "next"
import { notFound } from "next/navigation"
import SignedInOnly from "@/app/privacy/trainer/SignedInOnly"
import { isTrainerEnabled } from "@/app/trainer/flag"
import ResearchGate from "./_components/ResearchGate"

export const metadata: Metadata = { title: "연구 환경 | Fit Core", robots: { index: false, follow: false } }

export default function ResearchPage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <h1 className="page-title">연구 환경</h1>
            <p className="mb-6 mt-2 max-w-[60ch] text-body text-ink-2">분석에 동의한 회원의 기록을 합친 주간 집계예요. 개인 기록은 이곳에 없어요.</p>
            <SignedInOnly returnPath="/research">
                <ResearchGate />
            </SignedInOnly>
        </main>
    )
}
