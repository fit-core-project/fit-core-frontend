import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Suspense } from "react"
import { isTrainerEnabled } from "../../flag"
import CareClient from "./CareClient"

/** The title names nobody: it goes into the browser history. */
export const metadata: Metadata = {
    title: "회원 기록 | Fit Core",
    robots: { index: false, follow: false },
}

export default function MemberCarePage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <Suspense>
            <CareClient />
        </Suspense>
    )
}
