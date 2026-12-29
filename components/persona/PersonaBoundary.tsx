"use client"

import type { ReactNode } from "react"
import { usePathname } from "next/navigation"
import { Button, ButtonLink } from "@/components/ui"
import { leavePersona, returnToOwner } from "@/lib/persona/page"
import { PERSONA_LABEL, personaHome } from "@/lib/persona/persona"
import { ENDED } from "./personaCopy"
import { usePersonaPage } from "./usePersonaPage"

/** Screens about the owner's own account or login. The server refuses them to a role as well. */
const OWNER_AREAS = ["/admin", "/login", "/signup", "/password-reset", "/invite", "/delegation", "/oauth2", "/dev"]

export const isOwnerArea = (pathname: string): boolean => OWNER_AREAS.some((area) => pathname === area || pathname.startsWith(`${area}/`))

/**
 * Everything of the app below the banner. A role that has ended leaves nothing on screen, and the page never goes on as the
 * owner: only the button, or the page load that is already on its way, leads back.
 */
export default function PersonaBoundary({ children }: { children: ReactNode }) {
    const page = usePersonaPage()
    const pathname = usePathname()

    if (page.mode === "ended") {
        return (
            <Stop {...ENDED[page.reason]}>
                <Button variant="primary" size="lg" block onClick={returnToOwner}>
                    소유자 화면으로
                </Button>
            </Stop>
        )
    }
    if (page.mode === "active" && isOwnerArea(pathname)) {
        const { persona } = page.entry
        return (
            <Stop
                title="테스트 역할로는 열 수 없는 화면이에요"
                body={`지금은 ${PERSONA_LABEL[persona]} 역할이에요. 관리와 로그인 화면은 소유자로 돌아간 뒤에 열 수 있어요.`}
            >
                <Button variant="primary" size="lg" block onClick={leavePersona}>
                    소유자로 돌아가기
                </Button>
                <ButtonLink href={personaHome(persona)} variant="ghost" size="lg" block>
                    {PERSONA_LABEL[persona]} 첫 화면으로
                </ButtonLink>
            </Stop>
        )
    }
    return <>{children}</>
}

function Stop({ title, body, children }: { title: string; body: string; children: ReactNode }) {
    return (
        <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-6 bg-ground px-4 py-10">
            <div role="alert">
                <h1 className="text-title font-bold text-ink">{title}</h1>
                <p className="mt-1 text-body-sm text-ink-2">{body}</p>
            </div>
            <div className="flex flex-col gap-2">{children}</div>
        </main>
    )
}
