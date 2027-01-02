import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { SharedHeader } from "@/app/trainer/SharedHeader"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { AiBudgetCard } from "./AiBudgetCard"

export const metadata: Metadata = { title: "AI 이용 상태 | Fit Core", robots: { index: false, follow: false } }

export default function AiBudgetPage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <SharedHeader title="AI 이용 상태" current="usage" />
            <AiBudgetCard />
        </main>
    )
}
