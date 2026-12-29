import Link from "next/link"
import { ChevronRight } from "lucide-react"
import { Section } from "@/components/ui"

export interface PanelLink {
    href: string
    label: string
    hint: string
}

/** The same rows as the role menu above it, each with a line that says what is behind it. */
export default function LinkPanel({ title, links }: { title: string; links: readonly PanelLink[] }) {
    return (
        <Section title={title}>
            <nav aria-label={title} className="divide-y divide-hairline rounded-panel border border-hairline bg-ground">
                {links.map(({ href, label, hint }) => (
                    <Link
                        key={href}
                        href={href}
                        prefetch={false}
                        className="flex min-h-14 items-center justify-between gap-4 px-4 py-3 text-ink hover:bg-surface"
                    >
                        <span className="min-w-0">
                            <span className="block text-body font-medium">{label}</span>
                            <span className="block text-body-sm text-ink-2">{hint}</span>
                        </span>
                        <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
                    </Link>
                ))}
            </nav>
        </Section>
    )
}
