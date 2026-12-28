import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { ArrowLeft } from "lucide-react"
import AccessGate from "./_components/AccessGate"
import AdminNav from "./_components/AdminNav"

export const metadata: Metadata = {
    title: "계정 관리 | Fit Core",
    robots: { index: false, follow: false },
}

/** Every route below is behind the gate, so a new page here is protected without extra work. */
export default function AdminAccountsLayout({ children }: { children: React.ReactNode }) {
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
            <h1 className="page-title mb-5 mt-1">계정 관리</h1>
            <AccessGate requireAdmin>
                <AdminNav />
                {children}
            </AccessGate>
        </main>
    )
}
