import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { isTrainerEnabled } from "../flag"
import MembersClient from "./MembersClient"

export const metadata: Metadata = { title: "회원 신청과 승인 | Fit Core", robots: { index: false, follow: false } }

export default function MembersPage() {
    if (!isTrainerEnabled()) notFound()
    return <MembersClient />
}
