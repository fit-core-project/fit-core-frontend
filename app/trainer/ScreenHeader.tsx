"use client"

import Link from "next/link"
import { useId, useRef, useState, type ReactNode } from "react"
import { ArrowLeft, ChevronDown } from "lucide-react"
import { cx } from "@/components/ui/cx"

export interface NavEntry {
    href: string
    label: string
}

type ScreenHeaderProps = {
    title: string
    /** The screen one level up, not the one before: a screen opened directly has the same way out. */
    back: NavEntry
    body?: ReactNode
    action?: ReactNode
    className?: string
}

/** One line on top of every trainer and admin screen below a start screen: the way back, the name, and at most one action. */
export function ScreenHeader({ title, back, body, action, className = "mb-4" }: ScreenHeaderProps) {
    return (
        <header className={className}>
            <div className="flex min-h-11 items-center gap-1">
                <Link
                    href={back.href}
                    className="-ml-3 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-control px-3 text-body-sm font-bold text-ink-2 hover:bg-surface hover:text-ink"
                >
                    <ArrowLeft className="size-5" aria-hidden />
                    {/* Beside the title there is no room for it on a phone, but it stays the name of the link. */}
                    <span className="max-lg:sr-only">{back.label}</span>
                </Link>
                <h1 className="min-w-0 flex-1 text-title-sm font-extrabold break-words text-ink lg:text-title">{title}</h1>
                {action}
            </div>
            {body && <div className="mt-1 max-w-[60ch] text-body-sm text-ink-2">{body}</div>}
        </header>
    )
}

type SubNavProps = {
    label: string
    /** Always in view. At most three, so that each stays wide enough for a thumb next to "더보기". */
    tabs: readonly NavEntry[]
    /** Behind "더보기". Nothing may be in both lists. */
    more: readonly NavEntry[]
    /** The path of the open screen. */
    current: string | null
    className?: string
}

/** The menu of the trainer and of the admin screens. Both look and work the same. */
export function SubNav({ label, tabs, more, current, className }: SubNavProps) {
    const [open, setOpen] = useState(false)
    const id = useId()
    const toggle = useRef<HTMLButtonElement>(null)
    const within = more.some(({ href }) => href === current)
    const item = "flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-control px-1 text-center text-body-sm font-bold sm:flex-none sm:px-5"
    const look = (active: boolean) => (active ? "bg-ground text-brand" : "text-ink-2 hover:text-ink")

    return (
        <nav
            aria-label={label}
            className={cx("rounded-panel bg-surface p-1 sm:w-fit sm:max-w-full", className)}
            onKeyDown={(event) => {
                if (event.key !== "Escape" || !open) return
                setOpen(false)
                toggle.current?.focus()
            }}
        >
            <div className="flex gap-1">
                {tabs.map(({ href, label: name }) => (
                    <Link key={href} href={href} aria-current={href === current ? "page" : undefined} className={cx(item, look(href === current))}>
                        {name}
                    </Link>
                ))}
                {more.length > 0 && (
                    <button ref={toggle} type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className={cx(item, look(within))}>
                        더보기
                        <ChevronDown className={cx("size-4 shrink-0", open && "rotate-180")} aria-hidden />
                    </button>
                )}
            </div>
            {more.length > 0 && (
                <ul id={id} hidden={!open} className={open ? "mt-1 grid grid-cols-2 gap-1 border-t border-hairline pt-1 sm:grid-cols-3" : undefined}>
                    {more.map(({ href, label: name }) => (
                        <li key={href} className="min-w-0">
                            {/* The menu stays mounted between the admin screens, so it closes itself. */}
                            <Link
                                href={href}
                                aria-current={href === current ? "page" : undefined}
                                onClick={() => setOpen(false)}
                                className={cx("flex min-h-11 items-center rounded-control px-3 text-body-sm font-bold", look(href === current))}
                            >
                                {name}
                            </Link>
                        </li>
                    ))}
                </ul>
            )}
        </nav>
    )
}
