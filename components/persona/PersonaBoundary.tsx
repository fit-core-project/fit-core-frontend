"use client"

import { useEffect, type ReactNode } from "react"
import { Button } from "@/components/ui"
import { returnToOwner, watchPersona } from "@/lib/persona/page"
import { usePersonaPage } from "./usePersonaPage"

/**
 * Everything of the app. In a tab that an older version had opened a test role in, none of it is shown: only the button goes
 * on with the real account (lib/persona/page).
 */
export default function PersonaBoundary({ children }: { children: ReactNode }) {
    const { mode } = usePersonaPage()
    useEffect(() => watchPersona(), [])

    if (mode === "owner") return <>{children}</>
    return (
        <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 bg-ground px-4 py-10">
            <div role="alert">
                <h1 className="text-title font-bold text-ink">더 이상 쓰지 않는 화면이에요</h1>
                <p className="mt-1 text-body-sm text-ink-2">
                    이 탭에서 열었던 이전 화면은 종료됐어요. 그 화면에서 입력한 내용은 내 계정으로 보내지 않아요.
                </p>
            </div>
            <Button variant="primary" size="lg" block onClick={returnToOwner}>
                내 계정으로 계속하기
            </Button>
        </main>
    )
}
