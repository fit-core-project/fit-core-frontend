"use client"

import { useCallback, useState, useSyncExternalStore } from "react"
import { Bell, ChevronRight, Link2, MessageCircle } from "lucide-react"
import coachingApi from "@/app/coaching/coachingApi"
import CommentThread from "@/app/coaching/CommentThread"
import ReportPanel from "@/app/coaching/ReportPanel"
import SchedulePanel from "@/app/coaching/SchedulePanel"
import { noticeLabel, parseThreadHash, timeLabel } from "@/app/coaching/coachingLogic"
import type { CoachingNotice, CoachingRole, TrainerLink } from "@/app/coaching/coachingTypes"
import { useCoachingResource } from "@/app/coaching/useCoachingResource"
import { SharedHeader } from "@/app/trainer/SharedHeader"
import { SignInAgain } from "@/app/trainer/members/SignInAgain"
import { Button, ButtonLink, EmptyState, Notice, Section, Skeleton, Tag, ToggleChip } from "@/components/ui"
import { useLoginKey } from "@/hooks/useLogin"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"

type Tab = "notices" | "comments" | "schedule" | "report"
type Thread = { linkId: string; shareId: string }

const TAB_LABEL: Record<Tab, string> = { notices: "알림", comments: "코멘트", schedule: "일정", report: "내 리포트" }

function subscribeHash(onChange: () => void): () => void {
    window.addEventListener("hashchange", onChange)
    return () => window.removeEventListener("hashchange", onChange)
}

export default function CoachingHome() {
    const login = useLoginKey()
    const isLoading = useAuthStore((state) => state.isLoading)

    return (
        <main className="page-width page-body page-stack">
            <SharedHeader title="코칭" current="coaching" />
            {isLoading ? (
                <Skeleton className="h-40 rounded-panel" />
            ) : !login ? (
                <EmptyState
                    title="로그인이 필요해요"
                    body="로그인하면 연결된 상대와 코칭 내용을 볼 수 있어요."
                    action={<ButtonLink href={buildLoginUrl("/coaching")} variant="primary">로그인하기</ButtonLink>}
                />
            ) : isDemoMode() ? (
                <SignInAgain returnPath="/coaching" />
            ) : (
                // Remounting on a new login drops the previous account's content.
                <CoachingContent key={login} />
            )}
        </main>
    )
}

function CoachingContent() {
    const load = useCallback(async (signal: AbortSignal) => {
        const me = await coachingApi.me(signal)
        const links = me.role === "ADMIN" ? [] : await coachingApi.links(signal)
        return { role: me.role, links }
    }, [])
    const { status, data, message, reload } = useCoachingResource(load, true)
    const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => "")

    if (status === "loading") return <Skeleton className="h-40 rounded-panel" />
    if (status === "error" || !data) {
        return (
            <Notice tone="danger" title="코칭을 불러오지 못했어요">
                <p>{message}</p>
                <Button className="mt-2" onClick={reload}>다시 불러오기</Button>
            </Notice>
        )
    }
    if (data.role === "ADMIN") return <Notice title="관리자 계정으로는 볼 수 없어요">코칭 내용은 연결된 회원과 트레이너만 볼 수 있어요.</Notice>
    // A new deep link remounts the tabs so it always opens its own thread.
    return <CoachingTabs key={hash} role={data.role} links={data.links} initialThread={parseThreadHash(hash)} />
}

type CoachingTabsProps = { role: CoachingRole; links: TrainerLink[]; initialThread: Thread | null }

function CoachingTabs({ role, links, initialThread }: CoachingTabsProps) {
    const [tab, setTab] = useState<Tab>(initialThread ? "comments" : "notices")
    const [pickedLinkId, setPickedLinkId] = useState<string | null>(initialThread?.linkId ?? null)
    const [thread, setThread] = useState<Thread | null>(initialThread)
    // A link that ended disappears from `links`, and its panels unmount with it.
    const link = links.find((item) => item.linkId === pickedLinkId) ?? (pickedLinkId === null ? links[0] : undefined)
    const tabs: Tab[] = role === "MEMBER" ? ["notices", "comments", "schedule", "report"] : ["notices", "comments", "schedule"]

    const openNotice = (notice: CoachingNotice) => {
        setPickedLinkId(notice.linkId)
        if (notice.kind === "COMMENT") {
            setThread({ linkId: notice.linkId, shareId: notice.targetId })
            setTab("comments")
        } else {
            setTab("schedule")
        }
    }

    return (
        <>
            <div role="group" aria-label="코칭 메뉴" className="flex flex-wrap gap-2">
                {tabs.map((item) => (
                    <ToggleChip key={item} pressed={tab === item} onClick={() => setTab(item)}>{TAB_LABEL[item]}</ToggleChip>
                ))}
            </div>

            {(tab === "comments" || tab === "schedule") && links.length > 0 && (
                <div role="group" aria-label="연결된 상대" className="flex flex-wrap gap-2">
                    {links.map((item) => (
                        <ToggleChip
                            key={item.linkId}
                            pressed={item.linkId === link?.linkId}
                            onClick={() => {
                                setPickedLinkId(item.linkId)
                                setThread(null)
                            }}
                        >
                            {item.partnerAlias}
                        </ToggleChip>
                    ))}
                </div>
            )}

            {tab === "notices" && <NoticePanel onOpen={openNotice} />}
            {tab === "report" && role === "MEMBER" && <ReportPanel />}
            {(tab === "comments" || tab === "schedule") &&
                (!link ? (
                    <EmptyState
                        icon={<Link2 aria-hidden />}
                        title={links.length === 0 ? "아직 연결된 상대가 없어요" : "이 연결은 끝났어요"}
                        body={links.length === 0 ? "회원 신청이 승인되면 여기에서 코칭을 주고받을 수 있어요." : "다른 상대를 선택해 주세요."}
                    />
                ) : tab === "schedule" ? (
                    <SchedulePanel key={link.linkId} linkId={link.linkId} role={role} />
                ) : thread?.linkId === link.linkId ? (
                    <Section title="코멘트" action={<Button variant="ghost" onClick={() => setThread(null)}>목록으로</Button>}>
                        <CommentThread key={thread.shareId} linkId={thread.linkId} shareId={thread.shareId} />
                    </Section>
                ) : (
                    <ThreadPanel key={link.linkId} linkId={link.linkId} onOpen={(shareId) => setThread({ linkId: link.linkId, shareId })} />
                ))}
        </>
    )
}

function ThreadPanel({ linkId, onOpen }: { linkId: string; onOpen: (shareId: string) => void }) {
    const load = useCallback((signal: AbortSignal) => coachingApi.threads(linkId, signal), [linkId])
    const { status, data, message, reload } = useCoachingResource(load)
    if (status === "loading") return <Skeleton className="h-32 rounded-panel" />
    if (status === "error" || !data) {
        return (
            <Notice tone="danger" title="코멘트를 불러오지 못했어요">
                <p>{message}</p>
                <Button className="mt-2" onClick={reload}>다시 불러오기</Button>
            </Notice>
        )
    }
    if (data.length === 0) {
        return (
            <EmptyState
                icon={<MessageCircle aria-hidden />}
                title="아직 코멘트가 없어요"
                body="회원이 공유한 항목을 열면 그 항목에 코멘트를 남길 수 있어요."
            />
        )
    }
    return (
        <ul className="flex flex-col gap-2">
            {data.map((item, index) => (
                <li key={item.shareId}>
                    <RowButton onClick={() => onOpen(item.shareId)}>
                        <span className="block font-bold">공유 항목 {index + 1}</span>
                        <span className="block text-body-sm text-ink-2">코멘트 {item.commentCount}개 · {timeLabel(item.lastCommentAt)}</span>
                    </RowButton>
                </li>
            ))}
        </ul>
    )
}

function NoticePanel({ onOpen }: { onOpen: (notice: CoachingNotice) => void }) {
    const load = useCallback((signal: AbortSignal) => coachingApi.notices(signal), [])
    const { status, data, message, reload } = useCoachingResource(load)
    if (status === "loading") return <Skeleton className="h-32 rounded-panel" />
    if (status === "error" || !data) {
        return (
            <Notice tone="danger" title="알림을 불러오지 못했어요">
                <p>{message}</p>
                <Button className="mt-2" onClick={reload}>다시 불러오기</Button>
            </Notice>
        )
    }
    if (data.items.length === 0) {
        return <EmptyState icon={<Bell aria-hidden />} title="새 알림이 없어요" body="코멘트나 일정 제안이 오면 여기에 표시돼요." />
    }
    return (
        <Section title={data.unread > 0 ? `읽지 않은 알림 ${data.unread}개` : "알림"}>
            <ul className="flex flex-col gap-2">
                {data.items.map((notice) => (
                    <li key={notice.noticeId}>
                        <RowButton
                            onClick={() => {
                                // Opening must work even if marking as read fails; the notice then simply stays unread.
                                if (!notice.read) coachingApi.readNotice(notice.noticeId).catch(() => {})
                                onOpen(notice)
                            }}
                        >
                            <span className={notice.read ? "block" : "block font-bold"}>{noticeLabel(notice.kind)}</span>
                            <span className="mt-1 flex items-center gap-2 text-body-sm text-ink-2">
                                {!notice.read && <Tag>안 읽음</Tag>}
                                {timeLabel(notice.createdAt)}
                            </span>
                        </RowButton>
                    </li>
                ))}
            </ul>
        </Section>
    )
}

function RowButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="flex min-h-14 w-full items-center gap-3 rounded-panel border border-hairline bg-ground p-4 text-left text-body text-ink hover:bg-surface"
        >
            <span className="min-w-0 flex-1">{children}</span>
            <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
        </button>
    )
}
