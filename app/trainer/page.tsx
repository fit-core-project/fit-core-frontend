import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { isTrainerEnabled } from "./flag"
import TrainerClient from "./TrainerClient"

export const metadata: Metadata = { title: "트레이너 연결 | Fit Core", robots: { index: false, follow: false } }

export default function TrainerPage() {
    if (!isTrainerEnabled()) notFound()
    return <TrainerClient />
}
