import type { Metadata } from "next"
import { notFound } from "next/navigation"
import AdminHeader from "@/app/admin/_components/AdminHeader"
import { isTrainerEnabled } from "@/app/trainer/flag"
import AccessGate from "./_components/AccessGate"
import AdminNav from "./_components/AdminNav"

export const metadata: Metadata = {
    title: "회원·계정 관리 | Fit Core",
    robots: { index: false, follow: false },
}

/** Every route below is behind the gate, so a new page here is protected without extra work. */
export default function AdminAccountsLayout({ children }: { children: React.ReactNode }) {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <AdminHeader title="회원·계정 관리" />
            <AccessGate requireAdmin>
                <AdminNav />
                {children}
            </AccessGate>
        </main>
    )
}
