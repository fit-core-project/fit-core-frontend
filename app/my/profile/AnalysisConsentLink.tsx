"use client"

import { useRealAccount } from "@/hooks/useRealAccount"
import LinkPanel from "./LinkPanel"

const LINKS = [{ href: "/my/analysis-consent", label: "분석 동의", hint: "내 기록을 집계에 쓸지 분야마다 직접 정해요." }]

/**
 * For every real account whatever its role, and not tied to the trainer switch: somebody who agreed as a member and became
 * a trainer since must still find the way to withdraw. Sends nothing itself.
 */
export default function AnalysisConsentLink() {
    return useRealAccount() && <LinkPanel title="내 기록 활용" links={LINKS} />
}
