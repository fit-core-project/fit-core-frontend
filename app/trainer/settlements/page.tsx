import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { isSettlementsEnabled } from "./flag"
import SettlementsClient from "./SettlementsClient"

export const metadata: Metadata = { title: "PT 정산 | Fit Core", robots: { index: false, follow: false } }

export default function SettlementsPage() {
    if (!isSettlementsEnabled()) notFound()
    return <SettlementsClient />
}
