import type { Metadata } from "next"
import { notFound } from "next/navigation"
import SharesClient from "./SharesClient"
import { trainerSharesEnabled } from "./enabled"

export const metadata: Metadata = {
    title: "트레이너와 기록 공유",
    robots: { index: false, follow: false },
}

export default function TrainerSharesPage() {
    if (!trainerSharesEnabled()) notFound()
    return <SharesClient />
}
