"use client"

import { useState } from "react"
import { dateLabel } from "@/app/coaching/coachingLogic"
import { Button, Notice, Skeleton, Tag, ToggleChip } from "@/components/ui"
import type { TrainerLink } from "../contract"
import { trainerErrorMessage } from "../errors"
import type { Guide, Insight, InsightTopic } from "./helpContract"
import type { HelpSession, HelpState, Reply } from "./helpSession"
import {
    basisLabel,
    describeInsight,
    insightErrorText,
    memberLabels,
    MISSING_GUIDE_TEXT,
    OFFER_TEXT,
    rangeLabel,
    sourceView,
    TOPIC_LABEL,
} from "./helpText"
import { GuideText, openGuide, ScreenLink } from "./GuideLibrary"

/** The member list has its own notice with the retry button. */
const RECHECK_TEXT = "연결을 다시 확인해야 볼 수 있어요. 아래에서 다시 확인해 주세요."

type ReplyOf<K extends Reply["kind"]> = Extract<Reply, { kind: K }>
type AnswerProps<K extends Reply["kind"]> = { turnId: number; reply: ReplyOf<K>; state: HelpState; session: HelpSession }

export function Answer({ turnId, reply, state, session }: { turnId: number; reply: Reply; state: HelpState; session: HelpSession }) {
    switch (reply.kind) {
        case "guide":
            return <GuideAnswer turnId={turnId} reply={reply} state={state} session={session} />
        case "insight":
            return <InsightAnswer turnId={turnId} reply={reply} state={state} session={session} />
        case "offer":
            return <Offer turnId={turnId} reply={reply} state={state} session={session} />
    }
}

function Waiting({ label }: { label: string }) {
    return (
        <div aria-busy="true">
            <span className="sr-only">{label}</span>
            <Skeleton className="h-16 w-full" />
        </div>
    )
}

function GuideButtons({ guides, session }: { guides: Guide[]; session: HelpSession }) {
    return (
        <div className="flex flex-wrap gap-2">
            {guides.map((guide) => (
                <Button key={guide.id} variant="secondary" onClick={() => session.askGuide(guide.id)}>
                    {guide.title}
                </Button>
            ))}
        </div>
    )
}

/** A plain anchor, not a router link: the browser then scrolls and fires hashchange without leaving the page. */
function GuideSourceLink({ guide }: { guide: Guide }) {
    return (
        <a
            href={guide.source}
            onClick={() => openGuide(guide.id)}
            className="inline-flex min-h-11 items-center font-bold text-ink underline underline-offset-4"
        >
            원문에서 보기
        </a>
    )
}

const pick = (guides: Guide[] | null, ids: string[]): Guide[] => ids.flatMap((id) => guides?.find((guide) => guide.id === id) ?? [])

function GuideAnswer({ reply, state, session }: AnswerProps<"guide">) {
    const [guide] = pick(state.guides, [reply.guideId])
    const related = pick(state.guides, reply.relatedIds)

    if (reply.error) {
        return (
            <>
                <p>{trainerErrorMessage("load", reply.error)}</p>
                {guide && (
                    <Button variant="secondary" className="self-start" onClick={() => session.askGuide(guide.id)}>
                        다시 찾기
                    </Button>
                )}
            </>
        )
    }
    if (reply.status === "loading" || (state.guides === null && state.guidesError === null)) return <Waiting label="안내를 찾는 중…" />
    if (reply.status === "missing" || !guide) return <p>{MISSING_GUIDE_TEXT}</p>
    return (
        <>
            <p>
                <strong>{guide.title}</strong> 안내를 원문 그대로 옮겼어요.
            </p>
            <blockquote cite={guide.source} className="rounded-control border-l-4 border-brand bg-surface p-3">
                <GuideText guide={guide} />
            </blockquote>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-ink-2">
                <span>출처: {guide.title}</span>
                <Tag>버전 {guide.version}</Tag>
                <GuideSourceLink guide={guide} />
            </p>
            <ScreenLink path={guide.path} />
            {related.length > 0 && (
                <div className="flex flex-col gap-2 border-t border-hairline pt-3">
                    <p className="text-body-sm text-ink-2">함께 찾은 안내</p>
                    <GuideButtons guides={related} session={session} />
                </div>
            )}
        </>
    )
}

function InsightAnswer({ reply, state, session }: AnswerProps<"insight">) {
    const { member, links } = state
    const retry = member && links && (
        <Button variant="secondary" className="self-start" onClick={() => session.askMember(reply.topic, member.linkId)}>
            다시 확인
        </Button>
    )
    if (reply.error) {
        return (
            <>
                <p>{insightErrorText(reply.error)}</p>
                {retry}
            </>
        )
    }
    if (reply.insight) return <InsightCard insight={reply.insight} guides={state.guides ?? []} />
    if (state.accessError) return <p>{RECHECK_TEXT}</p>
    return <Waiting label="기록을 확인하는 중…" />
}

export function InsightCard({ insight, guides }: { insight: Insight; guides: Guide[] }) {
    const view = describeInsight(insight)
    const source = sourceView(insight.source, guides)
    const cited = guides.find((guide) => guide.source === insight.source)
    return (
        <>
            <p className="flex flex-wrap items-center gap-2 text-body-sm text-ink-2 tabular-nums">
                <Tag>{basisLabel(insight)}</Tag>
                <span>{rangeLabel(insight.from, insight.to)} · 한국 시간</span>
            </p>
            <dl className="grid grid-cols-2 gap-2">
                {view.figures.map(({ label, value }) => (
                    <div key={label} className={view.figures.length === 1 ? "col-span-2 rounded-control bg-surface p-3" : "rounded-control bg-surface p-3"}>
                        <dt className="text-caption text-ink-2">{label}</dt>
                        <dd className={view.unavailable ? "mt-1 text-body font-bold text-ink" : "mt-1 text-title-sm font-bold text-ink tabular-nums"}>{value}</dd>
                    </div>
                ))}
            </dl>
            {insight.available && insight.dates.length > 0 && (
                <ul aria-label="근거 날짜" className="flex flex-wrap gap-2">
                    {insight.dates.map((date) => (
                        <li key={date} className="rounded-lg bg-tint px-2 py-1 text-body-sm text-ink tabular-nums">
                            {dateLabel(date)}
                        </li>
                    ))}
                </ul>
            )}
            <ul className="flex flex-col gap-1 text-body-sm text-ink-2">
                {view.notes.map((note) => (
                    <li key={note} className="break-words">
                        {note}
                    </li>
                ))}
            </ul>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-ink-2">
                <span className="break-words">출처: {source.text}</span>
                {cited ? <GuideSourceLink guide={cited} /> : source.href && <ScreenLink path={source.href} />}
            </div>
        </>
    )
}

function Offer({ turnId, reply, state, session }: AnswerProps<"offer">) {
    const [chosen, setChosen] = useState<InsightTopic | null>(null)
    const topic = reply.topics.length === 1 ? reply.topics[0] : chosen
    const guides = pick(state.guides, reply.guideIds)
    return (
        <>
            <p>{OFFER_TEXT[reply.reason]}</p>
            {guides.length > 0 && (
                <div className="flex flex-col gap-2">
                    <p className="text-body-sm text-ink-2">혹시 이 안내인가요?</p>
                    <GuideButtons guides={guides} session={session} />
                </div>
            )}
            {reply.topics.length > 1 && (
                <div role="group" aria-label="확인할 내용" className="flex flex-wrap gap-2">
                    {reply.topics.map((item) => (
                        <ToggleChip key={item} pressed={item === topic} onClick={() => setChosen(item)}>
                            {TOPIC_LABEL[item]}
                        </ToggleChip>
                    ))}
                </div>
            )}
            {topic && (
                <div className="flex flex-col gap-2">
                    <p className="text-body-sm font-bold text-ink">확인할 회원 · {TOPIC_LABEL[topic]}</p>
                    {state.accessError ? (
                        <p>{RECHECK_TEXT}</p>
                    ) : (
                        <MemberChoices links={state.links} selected={null} onPick={(linkId) => session.askMember(topic, linkId, turnId)} />
                    )}
                </div>
            )}
        </>
    )
}

export function MemberChoices({
    links,
    selected,
    onPick,
}: {
    links: TrainerLink[] | null
    selected: string | null
    onPick: (linkId: string) => void
}) {
    if (links === null) return <Waiting label="연결된 회원을 확인하는 중…" />
    if (links.length === 0) return <Notice title="연결된 회원이 없어요">회원 신청을 승인하면 여기에서 고를 수 있어요.</Notice>
    const labels = memberLabels(links)
    return (
        <div role="group" aria-label="회원 고르기" className="flex flex-wrap gap-2">
            {links.map(({ linkId }) => (
                <ToggleChip key={linkId} pressed={linkId === selected} onClick={() => onPick(linkId)}>
                    {labels.get(linkId)}
                </ToggleChip>
            ))}
        </div>
    )
}
