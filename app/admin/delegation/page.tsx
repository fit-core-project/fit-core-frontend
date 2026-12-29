import type { Metadata } from "next"
import { notFound } from "next/navigation"
import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import AdminBackLink from "@/app/admin/accounts/_components/AdminBackLink"
import { isTrainerEnabled } from "@/app/trainer/flag"
import DelegationBoard from "./_components/DelegationBoard"

export const metadata: Metadata = { title: "운영 권한 | Fit Core", robots: { index: false, follow: false } }

export default function DelegationPage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <AdminBackLink />
            <h1 className="page-title mt-1">운영 권한</h1>
            <p className="mb-6 mt-2 max-w-[60ch] text-body text-ink-2">함께 운영할 관리자와 연구원을 초대하고, 맡긴 권한을 거둬요.</p>
            <AccessGate requireAdmin>
                <DelegationBoard />
            </AccessGate>
        </main>
    )
}
