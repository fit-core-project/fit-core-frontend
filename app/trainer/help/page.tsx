import type { Metadata } from "next"
import { notFound } from "next/navigation"
import HelpClient from "./HelpClient"
import { isHelpEnabled } from "./helpRoutes"

export const metadata: Metadata = { title: "코치 AI 비서 | Fit Core", robots: { index: false, follow: false } }

export default function TrainerHelpPage() {
    if (!isHelpEnabled()) notFound()
    return <HelpClient />
}
