"use client"

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { BarChart2, Dumbbell, Home, Utensils, User } from "lucide-react"

const navItems = [
    { label: "홈", href: "/", icon: Home },
    { label: "운동", href: "/workout", icon: Dumbbell },
    { label: "식단", href: "/nutrition", icon: Utensils },
    { label: "통계", href: "/my?tab=stats", icon: BarChart2 },
    { label: "마이", href: "/my", icon: User },
]

function isActive(pathname: string, searchParams: URLSearchParams, href: string): boolean {
    if (href === "/") return pathname === "/"
    if (href === "/my?tab=stats") return pathname === "/my" && searchParams.get("tab") === "stats"
    if (href === "/my") return pathname === "/my" && searchParams.get("tab") !== "stats"
    return pathname === href || pathname.startsWith(href + "/")
}

export default function BottomNav({ desktop }: { desktop: boolean }) {
    const pathname = usePathname()
    const searchParams = useSearchParams()
    return (
        <nav
            aria-label="주요 메뉴"
            className={
                desktop
                    ? "hidden items-center gap-2 md:flex"
                    : "flex w-full shrink-0 border-t border-hairline bg-ground px-1 pt-1.5 pb-[max(.375rem,env(safe-area-inset-bottom))] md:hidden"
            }
        >
            {navItems.map(({ href, label, icon: Icon }) => {
                const active = isActive(pathname, searchParams, href)
                return (
                    <Link
                        key={href}
                        href={href}
                        aria-current={active ? "page" : undefined}
                        className={`flex min-h-12 flex-1 items-center justify-center rounded-control font-semibold whitespace-nowrap transition-colors ${
                            desktop ? "gap-2 px-3 text-body lg:px-5" : "flex-col gap-1 text-caption"
                        } ${active ? "text-brand md:bg-tint" : "text-ink-2 hover:bg-surface hover:text-ink"}`}
                    >
                        <Icon className="size-[22px] md:size-5" strokeWidth={active ? 2.5 : 1.8} aria-hidden />
                        {label}
                    </Link>
                )
            })}
        </nav>
    )
}
