"use client"

import { useContext, useState } from "react"
import { dateLabel } from "@/app/coaching/coachingLogic"
import { Button, Notice, Skeleton, Tag, ToggleChip } from "@/components/ui"
import type { TrainerLink } from "../contract"
import { trainerErrorMessage } from "../errors"
import { type Guide, type Insight, type InsightTopic, isCompound } from "./helpContract"
import { readNames } from "./helpNames"
import { type HelpSession, type HelpState, isAsking, type Reply } from "./helpSession"
import {
    basisLabel,
    coachBasis,
    coachErrorText,
    coachSources,
    describeInsight,
    insightErrorText,
    isRoster,
    mayNeedMember,
    memberLabels,
    MISSING_GUIDE_TEXT,
    MODE_LABEL,
    NO_SOURCE_TEXT,
    OFFER_TEXT,
    rangeLabel,
    sourceView,
    STOPPED_BY_TRAINER_TEXT,
    STOPPED_TEXT,
    TOPIC_LABEL,
    whoText,
} from "./helpText"
import { GuideText, openGuide, ScreenLink } from "./GuideLibrary"
import { ShowView } from "./helpView"

/** The notice with the retry button is above the conversation. */
const RECHECK_TEXT = "연결을 다시 확인해야 볼 수 있어요. 위에서 다시 확인해 주세요."

type ReplyOf<K extends Reply["kind"]> = Extract<Reply, { kind: K }>
type AnswerProps<K extends Reply["kind"]> = { turnId: number; reply: ReplyOf<K>; state: HelpState; session: HelpSession }

export function Answer({ turnId, reply, state, session }: { turnId: number; reply: Reply; state: HelpState; session: HelpSession }) {
    switch (reply.kind) {
        case "private":
            return <p>질문을 보내지 않았어요. 연락처나 주민등록번호 등 개인정보를 제외하고 다시 적어 주세요. 회원은 목록에서 선택해 주세요.</p>
        case "guide":
            return <GuideAnswer turnId={turnId} reply={reply} state={state} session={session} />
        case "insight":
            return <InsightAnswer turnId={turnId} reply={reply} state={state} session={session} />
        case "offer":
            return <Offer turnId={turnId} reply={reply} state={state} session={session} />
        case "coach":
            return <CoachReply turnId={turnId} reply={reply} state={state} session={session} />
        case "asking":
            return <Asking session={session} />
        case "stopped":
            return (
                <>
                    <p>{reply.byTrainer ? STOPPED_BY_TRAINER_TEXT : STOPPED_TEXT}</p>
                    <AskAgain turnId={turnId} state={state} session={session} />
                </>
            )
        case "who":
            return <Who turnId={turnId} state={state} session={session} />
    }
}

const questionOf = (state: HelpState, turnId: number): string => state.turns.find((turn) => turn.id === turnId)?.question ?? ""

function Who({ turnId, state, session }: Omit<AnswerProps<"who">, "reply">) {
    const names = readNames(questionOf(state, turnId), state.links ?? [])
    const asking = isAsking(state)
    return (
        <>
            {whoText(names, state.member !== null).map((text) => (
                <p key={text}>{text}</p>
            ))}
            <MemberPicker turnId={turnId} state={state} disabled={asking} onPick={(linkId) => session.askAbout(linkId, turnId)} />
            {names.guesses.length > 0 && (
                <Button variant="secondary" className="self-start" disabled={asking} onClick={() => session.askAsTyped(turnId)}>
                    이름이 아니에요. 적은 그대로 물어보기
                </Button>
            )}
            {!names.certain && (
                <Button variant="ghost" className="self-start" disabled={asking} onClick={() => session.askAboutNobody(turnId)}>
                    회원을 고르지 않고 물어보기
                </Button>
            )}
        </>
    )
}

/**
 * Who a question is about. Members it may name come first, and the others only after a press, so that a wrong one is not
 * a tap away. Without a name in it, all of them are equal.
 */
function MemberPicker({ turnId, state, disabled, onPick }: { turnId: number; state: HelpState; disabled?: boolean; onPick: (linkId: string) => void }) {
    const [all, setAll] = useState(false)
    const links = state.links ?? []
    const names = readNames(questionOf(state, turnId), links)
    // Nobody is marked as chosen, also not the selected member: this question still waits for a press.
    const choices = { links: state.links, selected: null, disabled, onPick }
    if (links.length === 0 || !names.named) return <MemberChoices {...choices} />
    const matched = [...names.same, ...names.similar]
    const current = matched.length > 0 ? [] : links.filter(({ linkId }) => linkId === state.member?.linkId)
    const others = links.filter((link) => !matched.includes(link) && !current.includes(link))
    return (
        <>
            {names.same.length > 0 && <MemberChoices {...choices} title="이름이 맞는 회원" only={names.same} />}
            {names.similar.length > 0 && <MemberChoices {...choices} title="비슷한 이름의 회원" only={names.similar} />}
            {current.length > 0 && <MemberChoices {...choices} title="지금 고른 회원" only={current} />}
            {others.length > 0 &&
                (all ? (
                    <MemberChoices {...choices} title="다른 회원" only={others} />
                ) : (
                    <Button variant="ghost" className="self-start" disabled={disabled} onClick={() => setAll(true)}>
                        다른 회원 {others.length}명 보기
                    </Button>
                ))}
        </>
    )
}

function Waiting({ label }: { label: string }) {
    return (
        <div aria-busy="true" className="flex flex-col gap-2">
            <span className="sr-only">{label}</span>
            <Skeleton className="h-16 w-full" />
        </div>
    )
}

/** The way to give up is here and not in place of the send button, where the second tap of a double tap would press it. */
function Asking({ session }: { session: HelpSession }) {
    return (
        <div aria-busy="true" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
                <span className="text-body-sm text-ink-2">답을 찾고 있어요…</span>
                <Button variant="ghost" onClick={session.stopAsking}>
                    그만 받기
                </Button>
            </div>
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-2/3" />
        </div>
    )
}

/** The only way a question goes out again. Without its words there is nothing left to send. */
function AskAgain({ turnId, state, session }: { turnId: number; state: HelpState; session: HelpSession }) {
    if (!state.links || !state.turns.find((turn) => turn.id === turnId)?.question) return null
    return (
        <Button variant="secondary" className="self-start" disabled={isAsking(state)} onClick={() => session.retry(turnId)}>
            다시 물어보기
        </Button>
    )
}

const FIRST_ROWS = 8

/** The server's words as plain text. Its addresses become links only when this app knows them. */
function CoachReply({ turnId, reply: { answer, scoped, at }, state, session }: AnswerProps<"coach">) {
    const [all, setAll] = useState(false)
    const guides = state.guides ?? []
    const { cited, screens, withheld } = coachSources(answer.sources, guides)
    const compound = isCompound(answer)
    // Nothing was looked up for a question that has to be asked more clearly. The topic of several answers is only that of the last.
    const basis = answer.mode === "CLARIFY" ? null : compound && answer.mode !== "GUIDE" ? "여러 항목" : coachBasis(answer)
    const aboutMember = scoped && basis !== null && (compound || !isRoster(answer.topic))
    const about = aboutMember && state.links && state.member ? memberLabels(state.links).get(state.member.linkId) : undefined
    const rows = all ? answer.rows : answer.rows.slice(0, FIRST_ROWS)
    const hidden = answer.rows.length - rows.length
    const asking = isAsking(state)
    const newest = state.turns.at(-1)?.id === turnId
    return (
        <>
            {about && (
                <p className="text-body-sm font-bold break-words text-brand">
                    {/* One part may be about all members, so this names who was selected and not whom the text is about. */}
                    {compound && <span className="font-medium text-ink-2">고른 회원 </span>}
                    {about}
                </p>
            )}
            <p className="max-w-[60ch] break-words whitespace-pre-line">{answer.text}</p>
            {rows.length > 0 && (
                <dl className="flex flex-col divide-y divide-hairline rounded-control bg-surface px-4">
                    {rows.map(({ label, value }, index) => (
                        <div key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5">
                            <dt className="min-w-0 text-body-sm break-words text-ink-2">{label}</dt>
                            <dd className="min-w-0 text-body-sm font-bold break-words text-ink tabular-nums">{value || "값 없음"}</dd>
                        </div>
                    ))}
                </dl>
            )}
            {hidden > 0 && (
                <Button variant="ghost" className="self-start" onClick={() => setAll(true)}>
                    나머지 {hidden}개 보기
                </Button>
            )}
            {/* How it was found, when, and where to check it: one block, the same under every answer. */}
            <div className="flex flex-col gap-2 rounded-control border border-hairline px-4 py-3 text-body-sm text-ink-2">
                <p className="flex flex-wrap items-center gap-2 tabular-nums">
                    <Tag>{MODE_LABEL[answer.mode]}</Tag>
                    {basis && (
                        <span>
                            {basis} · {at} 조회
                        </span>
                    )}
                </p>
                {cited.length > 0 && (
                    <ul aria-label="근거" className="flex flex-col gap-1">
                        {cited.map(({ title, guide }, index) => (
                            <li key={index} className="flex flex-wrap items-center gap-x-3">
                                <span className="min-w-0 break-words text-ink">출처: {title}</span>
                                {guide && <Tag>버전 {guide.version}</Tag>}
                                {guide && <GuideSourceLink guide={guide} />}
                            </li>
                        ))}
                    </ul>
                )}
                {withheld > 0 && <p>이 앱에서 확인할 수 없는 출처 {withheld}개는 보여 드리지 않아요.</p>}
                {answer.sources.length === 0 && answer.mode !== "CLARIFY" && (basis || answer.topic === "GUIDE") && <p>{NO_SOURCE_TEXT}</p>}
                {screens.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                        {screens.map((path) => (
                            <ScreenLink key={path} path={path} />
                        ))}
                    </div>
                )}
            </div>
            {!scoped && !state.member && mayNeedMember(answer) && (
                <div className="flex flex-col gap-2 border-t border-hairline pt-3">
                    <p className="text-body-sm text-ink-2">한 회원의 기록을 묻는 질문이면 회원을 골라 주세요. 같은 질문을 그 회원으로 다시 물어봐요.</p>
                    <MemberPicker turnId={turnId} state={state} disabled={asking} onPick={(linkId) => session.askAbout(linkId, turnId)} />
                </div>
            )}
            {/* Under an older answer they would follow up on the newest one instead. */}
            {newest && answer.suggestions.length > 0 && (
                <div role="group" aria-label="이어서 물어보기" className="flex flex-wrap gap-2">
                    {answer.suggestions.map((text) => (
                        <Button key={text} variant="secondary" disabled={asking} onClick={() => session.ask(text)}>
                            {text}
                        </Button>
                    ))}
                </div>
            )}
        </>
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
    const show = useContext(ShowView)
    return (
        <a
            href={guide.source}
            onClick={() => {
                // Both before the browser scrolls: it cannot scroll to something hidden or closed.
                show("guides")
                openGuide(guide.id)
            }}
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
            <p>{coachErrorText(reply.error, state.member !== null)}</p>
            <AskAgain turnId={turnId} state={state} session={session} />
            {reply.reason !== "none" && <p>{OFFER_TEXT[reply.reason]}</p>}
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
                        <MemberPicker turnId={turnId} state={state} onPick={(linkId) => session.askMember(topic, linkId, turnId)} />
                    )}
                </div>
            )}
        </>
    )
}

/** `only`: some of the `links`. The labels always come from the whole list, so a member is called the same everywhere. */
export function MemberChoices({
    links,
    only = links ?? [],
    title,
    selected,
    disabled,
    onPick,
}: {
    links: TrainerLink[] | null
    only?: TrainerLink[]
    title?: string
    selected: string | null
    disabled?: boolean
    onPick: (linkId: string) => void
}) {
    if (links === null) return <Waiting label="연결된 회원을 확인하는 중…" />
    if (links.length === 0) return <Notice title="연결된 회원이 없어요">회원 신청을 승인하면 여기에서 고를 수 있어요.</Notice>
    const labels = memberLabels(links)
    return (
        <div className="flex flex-col gap-2">
            {title && <p className="text-body-sm font-bold text-ink">{title}</p>}
            <div role="group" aria-label={title ?? "회원 고르기"} className="flex flex-wrap gap-2">
                {only.map(({ linkId }) => (
                    <ToggleChip key={linkId} pressed={linkId === selected} disabled={disabled} onClick={() => onPick(linkId)}>
                        {labels.get(linkId)}
                    </ToggleChip>
                ))}
            </div>
        </div>
    )
}
