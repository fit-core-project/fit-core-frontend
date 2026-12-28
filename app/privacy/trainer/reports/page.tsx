import type { Metadata } from "next"
import { notFound } from "next/navigation"
import SignedInOnly from "../SignedInOnly"
import { isTrainerEnabled } from "../privacyView"
import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import QualityReports from "./QualityReports"

export const metadata: Metadata = { title: "AI 품질 보고서 | Fit Core", robots: { index: false } }

export default function QualityReportsPage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
                <header className="flex flex-col gap-2">
                    <h1 className="page-title">AI 품질 보고서</h1>
                    <p className="text-body-sm text-ink-2">
                        개인을 구분하지 않는 집계예요. 적은 인원만 해당하는 기능, 오류 코드, 고친 유형은 표시하지 않아요.
                    </p>
                </header>
                <SignedInOnly returnPath="/privacy/trainer/reports">
                    <AccessGate requireAdmin><QualityReports /></AccessGate>
                </SignedInOnly>
            </div>
        </main>
    )
}
