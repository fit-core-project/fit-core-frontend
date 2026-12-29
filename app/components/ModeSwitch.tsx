"use client"

import Link from "next/link"
import { FlaskConical } from "lucide-react"
import { SANDBOX_PATH } from "@/app/trainer/flag"
import { cx } from "@/components/ui"
import { MODE_HOME, MODE_LABEL } from "./modes"
import { useViewMode } from "./useViewMode"

/** The owner has four of them. With this padding they are equally wide side by side from 320px on. */
const ITEM = "flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-control px-2 text-body-sm whitespace-nowrap transition-colors md:flex-none md:px-5"
const OTHER = "font-medium text-ink-2 hover:text-ink"

/** Not there for an account with nothing to switch to, which is every ordinary member. */
export default function ModeSwitch() {
    const { mode, view, choose } = useViewMode()
    if (!view || (view.modes.length < 2 && !view.owner)) return null

    return (
        <nav aria-label="모드 전환" className="page-width pb-2 md:pb-3">
            <div className="flex gap-1 rounded-panel bg-surface p-1 md:w-fit">
                {view.modes.map((name) => {
                    const isCurrent = name === mode
                    return (
                        <Link
                            key={name}
                            href={MODE_HOME[name]}
                            prefetch={false}
                            onNavigate={() => choose(name)}
                            aria-current={isCurrent ? "true" : undefined}
                            className={cx(ITEM, isCurrent ? "bg-ground font-bold text-ink shadow-sm" : OTHER)}
                        >
                            {MODE_LABEL[name]}
                        </Link>
                    )
                })}
                {/* A place with test accounts of its own, so it is never the current mode. */}
                {view.owner && (
                    <Link href={SANDBOX_PATH} prefetch={false} className={cx(ITEM, OTHER)}>
                        <FlaskConical className="size-4" aria-hidden />
                        체험
                    </Link>
                )}
            </div>
        </nav>
    )
}
