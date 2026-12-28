import type { Metadata } from "next"
import TrainerApply from "./_components/TrainerApply"

export const metadata: Metadata = {
    title: "트레이너 신청 | Fit Core",
    robots: { index: false, follow: false },
}

export default function TrainerApplyPage() {
    return <TrainerApply />
}
