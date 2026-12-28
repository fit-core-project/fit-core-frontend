import type { Metadata } from "next"
import { notFound } from "next/navigation"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { AiBudgetCard } from "./AiBudgetCard"

export const metadata: Metadata = { title: "AI 이용 횟수 | Fit Core", robots: { index: false, follow: false } }

export default function AiBudgetPage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <Link href="/trainer" className="inline-flex min-h-11 items-center gap-2 text-body-sm text-ink-2">
                <ArrowLeft className="size-4" aria-hidden />트레이너 연결
            </Link>
            <h1 className="page-title mb-5">AI 이용 횟수</h1>
            <AiBudgetCard />
        </main>
    )
}
