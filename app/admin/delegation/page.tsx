import type { Metadata } from "next"
import { notFound } from "next/navigation"
import AdminHeader from "@/app/admin/_components/AdminHeader"
import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import AdminNav from "@/app/admin/accounts/_components/AdminNav"
import { isTrainerEnabled } from "@/app/trainer/flag"
import DelegationBoard from "./_components/DelegationBoard"

export const metadata: Metadata = { title: "관리자 위임 | Fit Core", robots: { index: false, follow: false } }

export default function DelegationPage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            {/* Named as in the menu. */}
            <AdminHeader title="관리자 위임" body="함께 운영할 관리자와 연구원을 초대하고, 맡긴 권한을 거둬요." />
            <AccessGate requireAdmin>
                <AdminNav />
                <DelegationBoard />
            </AccessGate>
        </main>
    )
}
