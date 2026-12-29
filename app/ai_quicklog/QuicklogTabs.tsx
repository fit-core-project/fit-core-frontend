import { Dumbbell, Utensils } from "lucide-react"
import { ButtonLink } from "@/components/ui"

const TABS = [
    { href: "/ai_quicklog", label: "식단 분석", Icon: Utensils },
    { href: "/ai_quicklog/workout", label: "운동 문장 분석", Icon: Dumbbell },
] as const

/** The two kinds of sentences the AI can read, one screen each. */
export default function QuicklogTabs({ current }: { current: (typeof TABS)[number]["href"] }) {
    return (
        <nav aria-label="분석할 기록 고르기" className="grid shrink-0 grid-cols-2 gap-2 border-b border-hairline px-4 py-2">
            {TABS.map(({ href, label, Icon }) => (
                <ButtonLink
                    key={href}
                    href={href}
                    variant={href === current ? "primary" : "secondary"}
                    aria-current={href === current ? "page" : undefined}
                    icon={<Icon className="size-4" aria-hidden />}
                >
                    {label}
                </ButtonLink>
            ))}
        </nav>
    )
}
