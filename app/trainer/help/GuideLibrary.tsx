"use client"

import { useEffect, useRef, useSyncExternalStore } from "react"
import { ChevronDown } from "lucide-react"
import { ButtonLink, EmptyState, Notice, Section, Tag } from "@/components/ui"
import { type Guide, guideAnchor } from "./helpContract"
import { screenName } from "./helpRoutes"

const ANCHOR_PREFIX = `#${guideAnchor("")}`

export function subscribeHash(onChange: () => void): () => void {
    window.addEventListener("hashchange", onChange)
    return () => window.removeEventListener("hashchange", onChange)
}

/** The address points at a guide on this page, whether or not it is there. */
export const isGuideLink = (): boolean => window.location?.hash.startsWith(ANCHOR_PREFIX) ?? false

/** The link names a guide, but it is not one of these: removed, renamed or never allowed for this trainer. */
export function missingGuideAnchor(hash: string, guides: readonly Guide[]): boolean {
    return hash.startsWith(ANCHOR_PREFIX) && !guides.some((guide) => `#${guideAnchor(guide.id)}` === hash)
}

/** Opens a guide before the browser scrolls to it. Following the same link twice fires no hashchange. */
export function openGuide(id: string): void {
    const target = document.getElementById(guideAnchor(id))
    if (target instanceof HTMLDetailsElement) target.open = true
}

export function revealLinkedGuide(): void {
    const target = document.getElementById(window.location.hash.slice(1))
    if (!(target instanceof HTMLDetailsElement)) return
    target.open = true
    target.scrollIntoView({ block: "start" })
    target.querySelector("summary")?.focus({ preventScroll: true })
}

/**
 * The source text of every answer. Each guide sits under the anchor that its citations point to. Keep it mounted
 * while the list reloads (`guides` null), or it would follow the address of the page a second time.
 */
export function GuideLibrary({ guides, withheld }: { guides: Guide[] | null; withheld: number }) {
    const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => "")
    const landed = useRef(false)

    // The guides arrive after the browser looked for the anchor, so a deep link has to be followed again.
    // Once only: a later refresh of the list must not move the page.
    useEffect(() => {
        if (landed.current || !guides?.length) return
        landed.current = true
        revealLinkedGuide()
    }, [guides])

    useEffect(() => subscribeHash(revealLinkedGuide), [])

    if (!guides) return null
    return (
        <Section title="안내 원문">
            {missingGuideAnchor(hash, guides) && (
                <Notice title="링크한 안내를 찾지 못했어요">안내가 바뀌었거나 이 계정에서 볼 수 없는 안내예요. 아래에서 다시 골라 주세요.</Notice>
            )}
            {guides.length === 0 ? (
                <EmptyState title="볼 수 있는 안내가 없어요" body="지금 켜진 기능에 등록된 안내가 없어요." />
            ) : (
                <ul className="flex flex-col gap-2">
                    {guides.map((guide) => (
                        <li key={guide.id}>
                            <details id={guideAnchor(guide.id)} className="group scroll-mt-20 rounded-panel border border-hairline bg-ground">
                                {/* The flex layout hides the browser's own triangle, so the arrow shows that this opens. */}
                                <summary className="flex min-h-14 cursor-pointer items-center gap-3 p-4 text-body font-bold text-ink">
                                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2 break-words">
                                        {guide.title}
                                        <Tag>버전 {guide.version}</Tag>
                                    </span>
                                    <ChevronDown className="size-5 shrink-0 text-ink-3 group-open:rotate-180" aria-hidden />
                                </summary>
                                <div className="flex flex-col gap-4 border-t border-hairline p-4">
                                    <GuideText guide={guide} />
                                    <ScreenLink path={guide.path} />
                                </div>
                            </details>
                        </li>
                    ))}
                </ul>
            )}
            {withheld > 0 && (
                <p className="text-caption text-ink-2">경로나 근거를 확인하지 못한 안내 {withheld}개는 보여 주지 않아요.</p>
            )}
        </Section>
    )
}

/** The one rendering of a guide. Answers and the library both use it, so a quote cannot differ from its source. */
export function GuideText({ guide }: { guide: Guide }) {
    return (
        <div className="flex flex-col gap-3 text-body-sm">
            <div>
                <p className="font-bold text-ink">이용 조건</p>
                <p className="mt-0.5 break-words whitespace-pre-line text-ink-2">{guide.conditions}</p>
            </div>
            <div>
                <p className="font-bold text-ink">순서</p>
                <ol className="mt-0.5 flex list-decimal flex-col gap-1 pl-5 text-ink">
                    {guide.steps.map((step, index) => (
                        <li key={index} className="break-words">
                            {step}
                        </li>
                    ))}
                </ol>
            </div>
            <div>
                <p className="font-bold text-ink">제한</p>
                <p className="mt-0.5 break-words whitespace-pre-line text-ink-2">{guide.limitations}</p>
            </div>
        </div>
    )
}

export function ScreenLink({ path }: { path: string }) {
    const name = screenName(path)
    if (name === null) return null
    return (
        <ButtonLink href={path} prefetch={false} variant="secondary" className="self-start">
            {name} 화면 열기
        </ButtonLink>
    )
}
