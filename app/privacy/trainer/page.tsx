import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { SharedHeader } from "@/app/trainer/SharedHeader"
import ConsentCenter from "./ConsentCenter"
import SignedInOnly from "./SignedInOnly"
import { isTrainerEnabled } from "./privacyView"

export const metadata: Metadata = { title: "트레이너 기능 개인정보 동의 | Fit Core", robots: { index: false } }

export default function TrainerPrivacyPage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
                <header className="flex flex-col gap-2">
                    <SharedHeader title="트레이너 기능 개인정보 동의" current="consent" />
                    <p className="text-body text-ink-2">
                        하나씩 따로 고를 수 있고, 처음에는 모두 꺼져 있어요. 동의하지 않아도 운동과 식단을 직접 기록할 수 있어요. AI 기능은 트레이너와 연결하지 않아도 로그인하면 정해진 한도 안에서 쓸 수 있어요.
                    </p>
                    <p className="text-body-sm text-ink-2">
                        여기서 동의해도 기록이 바로 공유되지는 않아요. 누구에게 무엇을 보여 줄지는 공유할 때 항목마다 따로 물어봐요.
                    </p>
                    <p className="text-body-sm text-ink-2">
                        루틴, 운동, 식단 기록 공유에는 몸 측정값이 들어가지 않아요. 최근 90일 몸 변화 요약과 하루 칼로리·단백질 목표는 기록 공유 화면에서
                        트레이너마다 따로 켜고 저장했을 때만, 그 트레이너가 코치 AI 비서로 30일 동안 볼 수 있어요.
                    </p>
                </header>
                <SignedInOnly returnPath="/privacy/trainer">
                    <ConsentCenter />
                </SignedInOnly>
            </div>
        </main>
    )
}
