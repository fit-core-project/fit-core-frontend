import type { Metadata } from "next"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import EquipmentClient from "./EquipmentClient"

export const metadata: Metadata = { title: "내 헬스장 장비 | Fit Core", robots: { index: false, follow: false } }

export default function EquipmentPage() {
    return (
        <main className="page-width page-body">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
                <header className="flex flex-col gap-2">
                    <Link href="/my?tab=workout" className="inline-flex min-h-11 items-center gap-2 self-start text-body-sm text-ink-2">
                        <ArrowLeft className="size-4" aria-hidden />
                        운동 설정
                    </Link>
                    <h1 className="page-title">내 헬스장 장비</h1>
                    <p className="text-body text-ink-2">헬스장마다 다른 머신과 실제로 있는 중량을 등록하고, 운동마다 쓰는 장비를 골라 두세요.</p>
                </header>
                <EquipmentClient />
            </div>
        </main>
    )
}
