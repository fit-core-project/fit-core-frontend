import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { isPtCalendarEnabled } from "./flag"
import PtCalendarClient from "./PtCalendarClient"

export const metadata: Metadata = { title: "PT 캘린더 | Fit Core", robots: { index: false, follow: false } }

/** It takes the member from `?linkId=`, so it must not be prerendered. app/trainer/layout.tsx has the reason. */
export const dynamic = "force-dynamic"

export default function PtCalendarPage() {
    if (!isPtCalendarEnabled()) notFound()
    return <PtCalendarClient />
}
