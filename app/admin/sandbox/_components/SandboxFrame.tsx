"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { FlaskConical } from "lucide-react"
import { EmptyState } from "@/components/ui"
import { PERSONA_LABEL, type Persona } from "../_lib/sandboxContract"

const EXIT_PATH = "/admin/accounts"

const BannerContext = createContext<(persona: Persona | null) => void>(() => {})

/** Names the open persona in the banner for as long as the caller is mounted. */
export function useBannerPersona(persona: Persona | null): void {
    const show = useContext(BannerContext)
    useEffect(() => {
        show(persona)
        return () => show(null)
    }, [show, persona])
}

export function SandboxFrame({ children }: { children: ReactNode }) {
    const [persona, setPersona] = useState<Persona | null>(null)
    const [visit, setVisit] = useState(0)
    const [left, setLeft] = useState(false)

    // The back/forward cache would bring a persona's screen back. It starts from nothing instead.
    useEffect(() => {
        const onPageHide = (event: PageTransitionEvent) => {
            if (!event.persisted) return
            setLeft(false)
            setVisit((n) => n + 1)
        }
        window.addEventListener("pagehide", onPageHide)
        return () => window.removeEventListener("pagehide", onPageHide)
    }, [])

    return (
        <>
            <section aria-label="테스트 화면 안내" className="sticky top-0 z-30 shrink-0 bg-ink text-white">
                <div className="page-width flex items-center justify-between gap-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                        <FlaskConical className="size-6 shrink-0 text-mint" aria-hidden />
                        <p role="status" className="min-w-0 text-body-sm">
                            <strong className="block font-bold">격리된 테스트 화면{persona && ` · ${PERSONA_LABEL[persona]}`}</strong>
                            {persona ? "실제 계정이 아니라 테스트 계정으로 보고 있어요." : "실제 회원과 기록은 여기에 나오지 않아요."}
                        </p>
                    </div>
                    {/* A full page load on purpose: it cancels every request and drops everything this screen held. */}
                    <a
                        href={EXIT_PATH}
                        onClick={() => setLeft(true)}
                        className="inline-flex min-h-11 shrink-0 items-center rounded-control bg-mint px-4 text-body-sm font-bold text-ink"
                    >
                        테스트 종료
                    </a>
                </div>
            </section>
            <main className="page-width page-body">
                <h1 className="page-title mb-5">역할별 화면 테스트</h1>
                {left ? (
                    <EmptyState title="테스트를 끝냈어요" body="화면이 넘어가지 않으면 위의 테스트 종료를 다시 눌러 주세요." />
                ) : (
                    <BannerContext.Provider key={visit} value={setPersona}>
                        {children}
                    </BannerContext.Provider>
                )}
            </main>
        </>
    )
}
