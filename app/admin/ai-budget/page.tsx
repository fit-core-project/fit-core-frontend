import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { AdminBudgetOverview } from "./AdminBudgetOverview"

export const metadata: Metadata = { title: "AI 예산 | Fit Core", robots: { index: false, follow: false } }

export default function AdminAiBudgetPage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <Link
                href="/trainer"
                className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-control px-2 text-body-sm text-ink-2 hover:bg-surface hover:text-ink"
            >
                <ArrowLeft className="size-4" aria-hidden />
                트레이너 연결
            </Link>
            <h1 className="page-title mb-5 mt-1">AI 예산</h1>
            <AdminBudgetOverview />
        </main>
    )
}
