"use client"

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { isActive, isWithin, navItems, SETTINGS } from "./modes"
import { useViewMode } from "./useViewMode"

/** The menu of the current mode, at the bottom on every screen width. The settings are always the last item, on the right. */
export default function BottomNav() {
    const pathname = usePathname()
    const tab = useSearchParams().get("tab")
    const { mode, view } = useViewMode()
    // Personal tabs under an admin screen would look like a part of it, so without the role only the settings are there.
    const onlySettings = mode !== "admin" && isWithin(pathname, "/admin")
    const items = onlySettings ? [SETTINGS] : navItems(mode).filter(({ href }) => href !== "/admin/ai-budget" || view?.owner === true)

    return (
        <nav
            aria-label="주요 메뉴"
            className="w-full shrink-0 border-t border-hairline bg-ground px-1 pt-1.5 pb-[max(.375rem,env(safe-area-inset-bottom))]"
        >
            <div className="mx-auto flex w-full max-w-2xl justify-end">
                {items.map((item) => {
                    const { href, label, icon: Icon } = item
                    const active = isActive(item, mode, pathname, tab)
                    return (
                        <Link
                            key={href}
                            href={href}
                            prefetch={mode === "personal" && !onlySettings ? undefined : false}
                            aria-current={active ? "page" : undefined}
                            className={`flex min-h-12 flex-1 flex-col items-center justify-center gap-1 rounded-control text-caption font-semibold whitespace-nowrap transition-colors ${
                                onlySettings ? "max-w-20" : ""
                            } ${active ? "text-brand" : "text-ink-2 hover:bg-surface hover:text-ink"}`}
                        >
                            <Icon className="size-[22px]" strokeWidth={active ? 2.5 : 1.8} aria-hidden />
                            {label}
                        </Link>
                    )
                })}
            </div>
        </nav>
    )
}
