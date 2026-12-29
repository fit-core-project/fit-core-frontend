"use client"

import Link from "next/link"
import Image from "next/image"
import { isEntryPath } from "@/lib/axios/authRedirect"
import { usePathname } from "next/navigation"
import { Suspense } from "react"
import Wordmark from "./Wordmark"
import BottomNav from "./BottomNav"
import ModeSwitch from "./ModeSwitch"
import { User } from "lucide-react"
import { useAuthStore } from "@/store/authStore"
import { isSandboxPath, isTrainerEnabled } from "@/app/trainer/flag"
import AiStatusIndicator from "@/components/AiStatusIndicator"

function shouldHideHeader(pathname: string): boolean {
    return (
        isEntryPath(pathname) ||
        pathname.startsWith("/ai_routine") ||
        pathname.startsWith("/ai_quicklog") ||
        pathname.startsWith("/ai_supplement") ||
        pathname.startsWith("/routine") ||
        pathname.startsWith("/oauth2") ||
        pathname.startsWith("/onboarding") ||
        // Its links and AI status belong to the real account.
        isSandboxPath(pathname)
    )
}

export default function Header() {
    const pathname = usePathname()
    const signedIn = useAuthStore((state) => Boolean(state.token))
    const user = useAuthStore((state) => state.user)

    if (shouldHideHeader(pathname)) return null

    return (
        <header className="relative z-40 shrink-0 border-b border-hairline bg-ground">
            <div className="page-width flex min-h-16 items-center justify-between gap-2 md:min-h-20">
                {/* On a narrow phone the tag goes below the name, so that the AI status keeps its one line. */}
                <div className="flex flex-wrap items-center gap-x-1.5">
                    <Link href="/" className="inline-flex min-h-11 items-center text-ink [&_svg]:text-brand" aria-label="fit-core 홈">
                        <Wordmark />
                    </Link>
                    <span className="rounded-md bg-tint px-1.5 py-0.5 text-caption font-bold whitespace-nowrap text-brand">베타</span>
                </div>
                {signedIn && (
                    <Suspense>
                        <BottomNav desktop />
                    </Suspense>
                )}
                <div className="flex shrink-0 items-center gap-2">
                    {isTrainerEnabled() && user && <AiStatusIndicator />}
                    <Link
                        href={user ? "/my" : "/login"}
                        aria-label={user ? "마이 페이지" : "로그인"}
                        className="flex size-11 items-center justify-center overflow-hidden rounded-full hover:bg-surface"
                    >
                        {user?.profileImage ? (
                            <Image src={user.profileImage} alt="" width={32} height={32} className="size-8 rounded-full object-cover" />
                        ) : (
                            <span className="flex size-8 items-center justify-center rounded-full bg-tint text-brand">
                                <User className="size-5" aria-hidden />
                            </span>
                        )}
                    </Link>
                </div>
            </div>
            {signedIn && <ModeSwitch />}
        </header>
    )
}
