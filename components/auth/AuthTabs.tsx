import Link from "next/link"
import { cx } from "@/components/ui"
import { LOGIN_PATH, SIGNUP_PATH } from "@/lib/axios/authRedirect"

const TABS = [
    { id: "login", label: "로그인", href: LOGIN_PATH },
    { id: "signup", label: "초대로 가입", href: SIGNUP_PATH },
] as const

/** Links and not buttons: both are pages with an address of their own, and Back works between them. */
export default function AuthTabs({ current }: { current: (typeof TABS)[number]["id"] }) {
    return (
        <nav aria-label="시작 방법" className="grid grid-cols-2 gap-1 rounded-control bg-surface p-1">
            {TABS.map(({ id, label, href }) => (
                <Link
                    key={id}
                    href={href}
                    aria-current={current === id ? "page" : undefined}
                    className={cx(
                        "inline-flex min-h-11 items-center justify-center rounded-control text-body-sm font-bold",
                        current === id ? "bg-ground text-ink shadow-sm" : "text-ink-2 hover:text-ink",
                    )}
                >
                    {label}
                </Link>
            ))}
        </nav>
    )
}
