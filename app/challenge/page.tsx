import type { Metadata } from "next"
import { notFound } from "next/navigation"
import ChallengeScreen from "./ChallengeScreen"
import { isTrainerEnabled } from "./challengeModel"

export const metadata: Metadata = { title: "주간 챌린지 | Fit Core" }

export default function ChallengePage() {
    if (!isTrainerEnabled()) notFound()
    return <ChallengeScreen />
}
