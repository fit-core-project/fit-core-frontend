import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { isTrainerEnabled } from "@/app/trainer/flag"
import AccessGate from "./_components/AccessGate"
import AdminBackLink from "./_components/AdminBackLink"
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
            <AdminBackLink />
            <h1 className="page-title mb-5 mt-1">회원·계정 관리</h1>
            <AccessGate requireAdmin>
                <div className="lg:grid lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-10">
                    <AdminNav />
                    <div className="min-w-0">{children}</div>
                </div>
            </AccessGate>
        </main>
    )
}
