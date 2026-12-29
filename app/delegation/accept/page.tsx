import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { isTrainerEnabled } from "@/app/trainer/flag"
import AcceptInvite from "./AcceptInvite"

export const metadata: Metadata = {
    title: "권한 초대 받기 | Fit Core",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
}

export default function AcceptInvitePage() {
    if (!isTrainerEnabled()) notFound()
    return (
        <main className="page-width page-body">
            <div className="mx-auto max-w-xl">
                <h1 className="page-title">권한 초대 받기</h1>
                <p className="mb-6 mt-2 text-body text-ink-2">초대받은 이메일로 로그인하고 인증 앱을 등록하면 권한이 시작돼요.</p>
                <AcceptInvite />
            </div>
        </main>
    )
}
