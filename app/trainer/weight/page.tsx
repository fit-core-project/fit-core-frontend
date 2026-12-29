import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { isTrainerEnabled } from "../flag"
import WeightClient from "./WeightClient"

export const metadata: Metadata = { title: "무게 처방과 공유 | Fit Core", robots: { index: false, follow: false } }

export default function WeightPage() {
    if (!isTrainerEnabled()) notFound()
    return <WeightClient />
}
