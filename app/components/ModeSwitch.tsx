"use client"

import Link from "next/link"
import { cx } from "@/components/ui"
import { MODE_HOME, MODE_LABEL } from "./modes"
import { useViewMode } from "./useViewMode"

/** First on the settings tab. Not there for an account with nothing to switch to, which is every ordinary member. */
export default function ModeSwitch() {
    const { mode, view, choose } = useViewMode()
    if (!view || view.modes.length < 2) return null

    return (
        // Each one opens the first screen of its mode, so these are links and have no role="tab".
        <nav aria-label="모드 전환" className="flex gap-1 rounded-panel bg-surface p-1">
            {view.modes.map((name) => {
                const isCurrent = name === mode
                return (
                    <Link
                        key={name}
                        href={MODE_HOME[name]}
                        prefetch={false}
                        onNavigate={() => choose(name)}
                        aria-current={isCurrent ? "true" : undefined}
                        className={cx(
                            "flex min-h-11 flex-1 items-center justify-center rounded-control px-2 text-body-sm whitespace-nowrap transition-colors",
                            isCurrent ? "bg-ground font-bold text-ink shadow-sm" : "font-medium text-ink-2 hover:text-ink",
                        )}
                    >
                        {MODE_LABEL[name]}
                    </Link>
                )
            })}
        </nav>
    )
}
