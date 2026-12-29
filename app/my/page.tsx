import type { Metadata } from "next"
import { Suspense } from "react"
import MyPageContent from "@/app/my/MyPageContent"

// A full-page OAuth form POST needs our origin for the backend CORS check.
// On client navigation this updates the document policy without revealing a path or query.
export const metadata: Metadata = { referrer: "strict-origin" }

export default function Page() {
    return (
        <Suspense fallback={<div className="flex-1 bg-slate-50" />}>
            <MyPageContent />
        </Suspense>
    )
}
