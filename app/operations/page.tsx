import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { isTrainerEnabled } from "@/app/trainer/flag"
import OperationsScreen from "./_components/OperationsScreen"

export const metadata: Metadata = {
    title: "운영 지표 | Fit Core",
    robots: { index: false, follow: false },
}

export default function OperationsPage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <OperationsScreen />
        </main>
    )
}
