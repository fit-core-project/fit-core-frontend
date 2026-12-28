"use client"

/**
 * The one place where the PT session panel and the helper card meet their host screens: the PT calendar, the
 * trainer's member list and the trainer helper. Each host says which account it was drawn for and which link its user
 * picked. The server still authorizes every request; what is decided here is only when nothing may be mounted.
 */
import { useEffect, useState, useSyncExternalStore } from "react"
import { PtSessionHelpCard, PtSessionPanel, type PtSessionProps } from "@/app/pt-sessions"
import { isPtSessionsAvailable } from "@/app/pt-sessions/ptSessionApi"
import { formatKstDateTime } from "@/app/trainer/format"
import type { HelpSession, HelpState } from "@/app/trainer/help/helpSession"
import { memberLabels } from "@/app/trainer/help/helpText"
import type { Membership } from "@/app/trainer/members/membersApi"
import { readRequestAccountId, subscribeAccount } from "@/app/trainer/session"
import { Button, ButtonLink } from "@/components/ui"
import { PT_CALENDAR_PATH } from "./flag"

/**
 * The host's account, or null when the feature is off or the next request would be sent as someone else. The panel
 * takes its account from storage when it mounts, so without this check it could open as a login the host has not seen.
 */
function useActor(accountId: string): string | null {
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    return isPtSessionsAvailable() && requestAccountId === accountId ? accountId : null
}

/** As often as the helper checks its links. */
const RECHECK_MS = 30_000

type PanelProps = Omit<PtSessionProps, "revision"> & {
    /** What the host shows next to the panel. Undefined while the host is still loading it. */
    revision: string | undefined
}

/**
 * Nothing tells an open screen that the other person ended the link, that a lesson finished or that a new week began,
 * so the panel is read again at intervals. The store skips this in a hidden tab and after access was lost.
 */
function LivePanel({ revision, ...panel }: PanelProps) {
    const [round, setRound] = useState(0)
    useEffect(() => {
        const timer = setInterval(() => setRound((current) => current + 1), RECHECK_MS)
        return () => clearInterval(timer)
    }, [])
    return <PtSessionPanel {...panel} revision={revision === undefined ? undefined : `${round}:${revision}`} />
}

/**
 * PT calendar: the link on screen. The trainer manages it, the member reads their own. While the calendar is covered,
 * nothing on the page says whose lessons these are, so the panel is out of sight too. It stays mounted, because it may
 * hold an unanswered write.
 */
export function LinkSessions({ accountId, covered, ...panel }: Omit<PanelProps, "actorKey"> & { accountId: string; covered: boolean }) {
    const actor = useActor(accountId)
    return (
        actor && (
            <div hidden={covered}>
                <LivePanel actorKey={actor} {...panel} />
            </div>
        )
    )
}

/** Member list: closed until the trainer opens this member, so the list itself reads nobody's lessons. */
export function MemberSessions({ accountId, member, onAccessLost }: { accountId: string; member: Membership; onAccessLost: () => void }) {
    const actor = useActor(accountId)
    const [open, setOpen] = useState(false)
    const { status, linkId, partnerAlias, createdAt } = member
    if (!actor || status !== "ACTIVE" || linkId === null) return null

    /** Nicknames repeat, so the time tells two members apart, as in the row above. */
    const name = `${partnerAlias}, ${formatKstDateTime(createdAt)} 신청`
    const action = open ? "PT 수업 닫기" : "PT 수업 보기"
    return (
        <div role="group" aria-label={`${name}, PT 수업`} className="flex min-w-0 basis-full flex-col gap-3">
            <Button variant="ghost" className="self-start" aria-expanded={open} aria-label={`${name}, ${action}`} onClick={() => setOpen(!open)}>
                {action}
            </Button>
            {open && <LivePanel linkId={linkId} actorKey={actor} role="TRAINER" revision="" onAccessLost={onAccessLost} />}
        </div>
    )
}

/** Helper: figures only, for the member the trainer picked, and only while the helper has that link confirmed. */
export function HelpSessions({ state: { access, links, member }, session }: { state: HelpState; session: HelpSession }) {
    const actor = useActor(session.accountId)
    if (!actor || access !== "ready" || !links || !member) return null
    return (
        <div className="flex min-w-0 flex-col gap-2">
            <p className="text-body-sm font-bold break-words text-ink">{memberLabels(links).get(member.linkId)}</p>
            {/* Every check of the links brings a new list, so the figures are as recent as the link itself. */}
            <PtSessionHelpCard linkId={member.linkId} actorKey={actor} role="TRAINER" revision={links} onAccessLost={session.recheck} />
            <ButtonLink href={PT_CALENDAR_PATH} prefetch={false} variant="secondary" className="self-start">
                PT 캘린더 화면 열기
            </ButtonLink>
        </div>
    )
}
