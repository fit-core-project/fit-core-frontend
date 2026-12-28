"use client"

import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { Download, Smartphone } from "lucide-react"
import { Button, Sheet } from "@/components/ui"
import { appName } from "@/utils/appName"

interface InstallEvent extends Event {
    prompt: () => Promise<void>
    userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

const InstallContext = createContext<{ installed: boolean; prompt?: () => Promise<void> }>({ installed: false })

export function AppInstallProvider({ children }: { children: ReactNode }) {
    const [installed, setInstalled] = useState(false)
    const [pending, setPending] = useState<InstallEvent | null>(null)

    useEffect(() => {
        const standalone = window.matchMedia("(display-mode: standalone)")
        const refresh = () => setInstalled(standalone.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true)
        const capture = (event: Event) => {
            event.preventDefault()
            setPending(event as InstallEvent)
        }
        const installed = () => {
            setInstalled(true)
            setPending(null)
        }
        refresh()
        standalone.addEventListener("change", refresh)
        window.addEventListener("beforeinstallprompt", capture)
        window.addEventListener("appinstalled", installed)
        // Do not take over the development mock worker, even on localhost.
        if (process.env.NODE_ENV === "production" && window.isSecureContext && "serviceWorker" in navigator) {
            navigator.serviceWorker.register("/fit-core-sw.js", { updateViaCache: "none" }).catch(() => {
                // Browser policy can disallow workers. Normal web navigation remains available.
            })
        }
        return () => {
            standalone.removeEventListener("change", refresh)
            window.removeEventListener("beforeinstallprompt", capture)
            window.removeEventListener("appinstalled", installed)
        }
    }, [])

    const prompt = pending ? async () => {
        setPending(null)
        await pending.prompt()
        await pending.userChoice
    } : undefined

    return <InstallContext.Provider value={{ installed, prompt }}>{children}</InstallContext.Provider>
}

export function AppInstallRow() {
    const { installed, prompt } = useContext(InstallContext)
    const [open, setOpen] = useState(false)
    return (
        <div className="flex min-h-16 items-center justify-between gap-3 px-4 py-2">
            <div className="flex items-center gap-2 text-body font-medium text-ink">
                <Smartphone className="size-5 shrink-0" aria-hidden />{appName}
            </div>
            {installed ? (
                <span role="status" className="text-body-sm text-ink-2">설치된 앱</span>
            ) : (
                <Button className="shrink-0" icon={<Download className="size-4" aria-hidden />}
                    onClick={() => prompt ? void prompt().catch(() => setOpen(true)) : setOpen(true)}>
                    {prompt ? "앱 설치" : "설치 방법"}
                </Button>
            )}
            <Sheet open={open} onClose={() => setOpen(false)} title="홈 화면에 추가하기">
                <div className="space-y-4 pb-6 text-body-sm leading-relaxed text-ink-2">
                    <p><strong className="block text-ink">iPhone · iPad</strong>Safari에서 공유 버튼을 누르고 ‘홈 화면에 추가’를 선택하세요. ‘웹 앱으로 열기’가 보이면 켜 주세요.</p>
                    <p><strong className="block text-ink">Android</strong>Chrome 메뉴에서 ‘홈 화면에 추가’ 또는 ‘앱 설치’를 선택하세요.</p>
                    <p>설치 메뉴가 없다면 기본 브라우저에서 보안 연결로 열어 주세요. 기록을 보려면 인터넷 연결이 필요해요.</p>
                </div>
            </Sheet>
        </div>
    )
}
