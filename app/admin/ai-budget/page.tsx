import type { Metadata } from "next"
import { notFound } from "next/navigation"
import AdminHeader from "@/app/admin/_components/AdminHeader"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { AdminBudgetOverview } from "./AdminBudgetOverview"

export const metadata: Metadata = { title: "AI 예산 | Fit Core", robots: { index: false, follow: false } }

export default function AdminAiBudgetPage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <AdminHeader title="AI 예산" />
            <AdminBudgetOverview />
        </main>
    )
}
