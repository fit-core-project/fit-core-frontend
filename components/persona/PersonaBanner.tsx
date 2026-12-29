"use client"

import { useEffect } from "react"
import { FlaskConical } from "lucide-react"
import { toast } from "sonner"
import { cx } from "@/components/ui"
import { leavePersona, watchPersona } from "@/lib/persona/page"
import { PERSONA_LABEL, PERSONAS } from "@/lib/persona/persona"
import { useEnterPersona } from "./useEnterPersona"
import { usePersonaPage } from "./usePersonaPage"

/** A link that would open elsewhere: the role belongs to this tab, so a new one would show the owner's own account. */
function opensNewTab(event: MouseEvent): boolean {
    const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
    if (!link || link.origin !== window.location.origin) return false
    return event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey || link.target === "_blank"
}

function keepInTab(event: MouseEvent): void {
    if (!opensNewTab(event)) return
    event.preventDefault()
    event.stopPropagation()
    toast("새 탭은 내 실제 계정으로 열려요", { id: "persona-new-tab", description: "테스트 역할은 이 탭에서만 이어져요. 링크를 그냥 눌러 주세요." })
}

/**
 * On every page of a test role, above everything the page itself draws, also while it loads or has crashed. It is mounted
 * on ordinary pages too, where it shows nothing and only watches for a page that the browser brought back.
 */
export default function PersonaBanner() {
    const page = usePersonaPage()
    const active = page.mode === "active"
    useEffect(() => watchPersona(), [])
    useEffect(() => {
        if (!active) return
        document.addEventListener("click", keepInTab, true)
        document.addEventListener("auxclick", keepInTab, true)
        return () => {
            document.removeEventListener("click", keepInTab, true)
            document.removeEventListener("auxclick", keepInTab, true)
        }
    }, [active])

    const { opening, failure, enter } = useEnterPersona()
    if (page.mode !== "active") return null
    const { persona } = page.entry
    const saving = page.writes > 0
    const locked = saving || opening !== null

    return (
        <section aria-label="테스트 역할 안내" className="relative z-[60] shrink-0 bg-ink text-white">
            <div className="page-width flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2">
                <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
                    <FlaskConical className="size-6 shrink-0 text-mint" aria-hidden />
                    <p role="status" className="min-w-0 text-caption sm:text-body-sm">
                        <strong className="block font-bold">테스트 역할: {PERSONA_LABEL[persona]}</strong>
                        {opening
                            ? `${PERSONA_LABEL[opening]} 역할을 여는 중이에요.`
                            : page.leaving
                              ? "보낸 요청이 끝나면 소유자 화면으로 돌아가요."
                              : saving
                                ? "보낸 요청을 처리하고 있어요. 끝나면 역할을 바꾸거나 나갈 수 있어요."
                                : "내 실제 계정이 아니에요. 역할을 바꾸면 저장하지 않은 입력은 사라져요."}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <div role="group" aria-label="테스트 역할 바꾸기" className="flex gap-1 rounded-control bg-white/10 p-1">
                        {PERSONAS.map((item) => (
                            <button
                                key={item}
                                type="button"
                                aria-pressed={item === persona}
                                disabled={locked}
                                onClick={() => item !== persona && void enter(item)}
                                className={cx(
                                    "min-h-11 rounded-control px-3 text-body-sm font-bold disabled:cursor-not-allowed",
                                    item === persona ? "bg-white text-ink" : "text-white hover:bg-white/15 disabled:opacity-50",
                                )}
                            >
                                {PERSONA_LABEL[item]}
                            </button>
                        ))}
                    </div>
                    <button
                        type="button"
                        disabled={locked}
                        onClick={leavePersona}
                        className="min-h-11 rounded-control bg-mint px-3 text-body-sm font-bold text-ink disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        소유자로 돌아가기
                    </button>
                </div>
                {failure && (
                    <p role="alert" className="w-full text-body-sm font-bold text-mint">
                        {failure}
                    </p>
                )}
            </div>
        </section>
    )
}
