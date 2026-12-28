import type { Metadata } from "next"
import { notFound } from "next/navigation"
import CoachingHome from "@/app/coaching/CoachingHome"
import { isCoachingEnabled } from "@/app/coaching/coachingLogic"

export const metadata: Metadata = { title: "코칭 | Fit Core", robots: { index: false, follow: false } }

export default function CoachingPage() {
    if (!isCoachingEnabled()) notFound()
    return <CoachingHome />
}
