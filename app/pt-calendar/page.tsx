import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { isPtCalendarEnabled } from "./flag"
import PtCalendarClient from "./PtCalendarClient"

export const metadata: Metadata = { title: "PT 캘린더 | Fit Core", robots: { index: false, follow: false } }

export default function PtCalendarPage() {
    if (!isPtCalendarEnabled()) notFound()
    return <PtCalendarClient />
}
