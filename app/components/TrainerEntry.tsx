"use client"

import { UsersRound } from "lucide-react"
import { ButtonLink } from "@/components/ui"
import { useAuthStore } from "@/store/authStore"
import { isTrainerEnabled, TRAINER_PATH } from "@/app/trainer/flag"
import { decodeSession } from "@/app/trainer/session"
import { isDemoMode } from "@/utils/demoMode"

export default function TrainerEntry() {
    const token = useAuthStore((state) => state.token)
    if (!isTrainerEnabled()) return null
    const session = decodeSession(token)
    if (!session || session.demo || isDemoMode()) return null
    return (
        <ButtonLink href={TRAINER_PATH} prefetch={false} variant="secondary" block icon={<UsersRound size={18} aria-hidden />}>
            트레이너 연결
        </ButtonLink>
    )
}
