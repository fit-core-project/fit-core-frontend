"use client"

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { isActive, isWithin, navItems } from "./modes"
import { useViewMode } from "./useViewMode"

/** The menu of the current mode: a row in the header from tablet width on, and the bar at the bottom below it. */
export default function BottomNav({ desktop }: { desktop: boolean }) {
    const pathname = usePathname()
    const tab = useSearchParams().get("tab")
    const { mode, view } = useViewMode()
    // Personal tabs under an admin screen would look like a part of it. Before the role is known there are none.
    if (!desktop && mode !== "admin" && isWithin(pathname, "/admin")) return null

    return (
        <nav
            aria-label="주요 메뉴"
            className={
                desktop
                    ? "hidden items-center gap-1 md:flex lg:gap-2"
                    : "flex w-full shrink-0 border-t border-hairline bg-ground px-1 pt-1.5 pb-[max(.375rem,env(safe-area-inset-bottom))] md:hidden"
            }
        >
            {navItems(mode).filter(({ href }) => href !== "/admin/ai-budget" || view?.owner === true).map((item) => {
                const { href, label, icon: Icon } = item
                const active = isActive(item, mode, pathname, tab)
                return (
                    <Link
                        key={href}
                        href={href}
                        prefetch={mode === "personal" ? undefined : false}
                        aria-current={active ? "page" : undefined}
                        className={`flex min-h-12 flex-1 items-center justify-center rounded-control font-semibold whitespace-nowrap transition-colors ${
                            desktop ? "gap-2 px-3 text-body lg:px-5" : "flex-col gap-1 text-caption"
                        } ${active ? "text-brand md:bg-tint" : "text-ink-2 hover:bg-surface hover:text-ink"}`}
                    >
                        <Icon className={desktop ? "hidden size-5 lg:block" : "size-[22px]"} strokeWidth={active ? 2.5 : 1.8} aria-hidden />
                        {label}
                    </Link>
                )
            })}
        </nav>
    )
}
