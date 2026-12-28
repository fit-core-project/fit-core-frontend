import { Info, TriangleAlert } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"
import { cx } from "./cx"

export function Skeleton({ className, ...rest }: ComponentProps<"div">) {
    return <div aria-hidden className={cx("animate-pulse rounded-control bg-hairline/80 motion-reduce:animate-none", className)} {...rest} />
}

type EmptyStateProps = {
    icon?: ReactNode
    title: string
    body?: string
    action?: ReactNode
    className?: string
}

/** Empty screens teach the next step: a headline naming the space, one line of why, one action. */
export function EmptyState({ icon, title, body, action, className }: EmptyStateProps) {
    return (
        <div className={cx("flex flex-col items-center gap-2 rounded-panel bg-surface px-5 py-10 text-center", className)}>
            {icon && <div className="mb-2 text-brand [&_svg]:size-7">{icon}</div>}
            <p className="text-title-sm font-bold text-ink">{title}</p>
            {body && <p className="max-w-[28ch] text-body-sm text-ink-2">{body}</p>}
            {action && <div className="mt-3">{action}</div>}
        </div>
    )
}

type NoticeProps = ComponentProps<"div"> & { tone?: "info" | "danger"; title?: string }

export function Notice({ tone = "info", title, className, children, ...rest }: NoticeProps) {
    const Icon = tone === "danger" ? TriangleAlert : Info
    return (
        <div
            role={tone === "danger" ? "alert" : "status"}
            className={cx(
                "flex gap-3 rounded-control border px-4 py-3 text-body-sm",
                tone === "danger" ? "border-danger/30 bg-danger-bg text-danger-ink" : "border-transparent bg-tint text-ink",
                className,
            )}
            {...rest}
        >
            <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
                {title && <p className="font-bold">{title}</p>}
                {children}
            </div>
        </div>
    )
}
