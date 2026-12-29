"use client"

import { Button, Notice } from "@/components/ui"

/** Own boundary: the app-wide one would replace the banner too and offer the real home. The error is not logged, it may hold a code. */
export default function SandboxError({ unstable_retry }: { error: Error; unstable_retry: () => void }) {
    return (
        <Notice tone="danger" title="테스트 화면을 닫았어요">
            <p>화면에 문제가 생겼어요. 다시 열면 역할을 고르는 단계부터 시작해요.</p>
            <Button className="mt-3" onClick={() => unstable_retry()}>
                다시 열기
            </Button>
        </Notice>
    )
}
