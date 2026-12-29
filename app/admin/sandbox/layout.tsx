import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { SandboxFrame } from "./_components/SandboxFrame"

export const metadata: Metadata = { title: "역할별 화면 테스트 | Fit Core", robots: { index: false, follow: false } }

/** The banner and the exit are out here, so loading, a refusal, an error and a crash below cannot take them away. */
export default function SandboxLayout({ children }: { children: React.ReactNode }) {
    if (!isTrainerEnabled()) notFound()
    return <SandboxFrame>{children}</SandboxFrame>
}
