"use client"

import { useContext, useId, useState } from "react"
import { dateLabel } from "@/app/coaching/coachingLogic"
import { Button, Notice, Skeleton, Tag, ToggleChip } from "@/components/ui"
import { cx } from "@/components/ui/cx"
import type { TrainerLink } from "../contract"
import { trainerErrorMessage } from "../errors"
import { type CoachAnswer, type Guide, type Insight, type InsightTopic, isCompound } from "./helpContract"
import { readNames } from "./helpNames"
import { type HelpSession, type HelpState, isAsking, type Reply, type Turn } from "./helpSession"
import {
    basisLabel,
    CLARIFY_TEXT,
    coachBasis,
    coachErrorText,
    type CoachPart,
    coachSources,
    describeInsight,
    EMPTY_PART_TEXT,
    followUpText,
    HIDDEN_TEXT,
    insightErrorText,
    isPlainGuide,
    isUnanswered,
    leadOf,
    LOST_QUESTION_TEXT,
    mayNeedMember,
    memberLabels,
    MISSING_GUIDE_TEXT,
    MODE_LABEL,
    modeLabel,
    nextQuestions,
    NO_SOURCE_TEXT,
    OFFER_TEXT,
    partsOf,
    partTitle,
    rangeLabel,
    scopeOf,
    sourceView,
    starters,
    STOPPED_BY_TRAINER_TEXT,
    STOPPED_TEXT,
    SWITCH_TEXT,
    TOPIC_LABEL,
    UNANSWERED_TEXT,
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

/**
 * The label of the member an answer was asked about. Only while exactly that one is still selected and listed: under any
 * other name the same words would be about somebody else.
 */
function ownerOf(turn: Turn | undefined, { links, member }: HelpState): string | undefined {
    if (!links || !member || turn?.sent?.linkId !== member.linkId) return undefined
    return memberLabels(links).get(member.linkId)
}

/**
 * The server's words as plain text. Its addresses become links only when this app knows them. An answer to several things
 * shows every result by itself, each with its own topic, period, owner and evidence.
 */
function CoachReply({ turnId, reply: { answer, scoped, at }, state, session }: AnswerProps<"coach">) {
    const turn = state.turns.find(({ id }) => id === turnId)
    const owner = ownerOf(turn, state)
    const guides = state.guides ?? []
    const parts = partsOf(answer)
    const results: CoachPart[] = parts.length > 0 ? parts : [answer]
    // The words of a question go when names moved or are not confirmed. Then only guides may stay, whatever the answer ends with.
    const unsure = !turn || turn.question === null || (scoped && !owner)
    const shown = unsure ? results.filter(isPlainGuide) : results
    if (shown.length < results.length) {
        return (
            <>
                {shown.length > 0 && <Results results={shown} scoped={scoped} owner={owner} at={at} guides={guides} />}
                <p>{HIDDEN_TEXT}</p>
                {/* Without a member it would go out as a question about nobody. */}
                {state.member && <AskAgain turnId={turnId} state={state} session={session} />}
            </>
        )
    }

    // Only the individual guides are safe after their original scope disappears.
    const lead = unsure ? "" : leadOf(answer, parts)
    const followed = !unsure && state.followUp?.turnId === turnId ? followUpText(state.followUp.context) : null
    return (
        <>
            {parts.length === 0 ? (
                <Result part={answer} several={isCompound(answer)} scoped={scoped} owner={owner} at={at} guides={guides} />
            ) : (
                <>
                    {lead && scoped && <About scope="member" owner={owner} several />}
                    <p className="max-w-[60ch] break-words whitespace-pre-line">{lead || `답을 ${parts.length}가지로 나눠 정리했어요.`}</p>
                    <Results results={parts} scoped={scoped} owner={owner} at={at} guides={guides} />
                    {followed && (
                        <p className="text-body-sm text-ink-2">
                            이어서 물으면 <b className="font-semibold text-ink">{followed}</b> 기준으로 찾아요. 다른 항목은 주제와 기간을 함께 적어 주세요.
                        </p>
                    )}
                </>
            )}
            {!unsure && <NextStep turnId={turnId} answer={answer} results={results} scoped={scoped} state={state} session={session} />}
        </>
    )
}

type ResultProps = { scoped: boolean; owner: string | undefined; at: string; guides: Guide[] }

/** Several results, one below the other. The screens to check them on come once, as two periods are often on the same one. */
function Results({ results, ...rest }: ResultProps & { results: CoachPart[] }) {
    const screens = [...new Set(results.flatMap(({ sources }) => coachSources(sources, rest.guides).screens))]
    return (
        <>
            <ul aria-label="항목별 답변" className="flex min-w-0 flex-col gap-3">
                {results.map((part, index) => (
                    <li key={index} className="flex min-w-0 flex-col gap-3 rounded-panel border border-hairline p-4">
                        <Result part={part} listed {...rest} />
                    </li>
                ))}
            </ul>
            <ScreenLinks paths={screens} />
        </>
    )
}

/** `listed`: one of several, with a title of its own. `several`: speaks of more than one thing, but came without parts. */
function Result({ part, listed = false, several = false, scoped, owner, at, guides }: ResultProps & { part: CoachPart; listed?: boolean; several?: boolean }) {
    const { cited, screens, withheld } = coachSources(part.sources, guides)
    const mixed = several && part.mode !== "GUIDE" && part.mode !== "CLARIFY"
    // Nothing was looked up for a question that has to be asked more clearly. The topic of several answers is only that of the last.
    const basis = part.mode === "CLARIFY" ? null : mixed ? "여러 항목" : coachBasis(part)
    const scope = mixed ? (scoped ? "member" : "nobody") : scopeOf(part, scoped)
    const mode = <ModeTag ai={part.mode === "AI"}>{mixed ? MODE_LABEL[part.mode] : modeLabel(part)}</ModeTag>
    // Two guides are told apart by their names. That one is a guide is already in the tag next to it.
    const title = part.topic === "GUIDE" && cited.length === 1 ? cited[0].title : partTitle(part)
    return (
        <>
            {listed && (
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                    <h3 className="min-w-0 text-body font-bold break-words text-ink">{title}</h3>
                    {mode}
                </div>
            )}
            {scope && <About scope={scope} owner={owner} several={mixed} />}
            <p className="max-w-[60ch] break-words whitespace-pre-line">{part.text || EMPTY_PART_TEXT}</p>
            <Rows rows={part.rows} of={listed ? title : undefined} />
            {/* How it was found, when, and where to check it: one block, the same under every result. */}
            <div
                className={cx(
                    "flex flex-col gap-2 text-body-sm text-ink-2 empty:hidden",
                    listed ? "border-t border-hairline pt-3" : "rounded-control border border-hairline px-4 py-3",
                )}
            >
                {(!listed || basis) && (
                    <p className="flex flex-wrap items-center gap-2 tabular-nums">
                        {!listed && mode}
                        {basis && (
                            <span>
                                {!listed && `${basis} · `}
                                {at} 조회
                            </span>
                        )}
                    </p>
                )}
                {cited.length > 0 && (
                    <ul aria-label={listed ? `${title} 근거` : "근거"} className="flex flex-col gap-1">
                        {cited.map(({ title: source, guide }, index) => (
                            <li key={index} className="flex flex-wrap items-center gap-x-3">
                                <span className="min-w-0 break-words text-ink">출처: {source}</span>
                                {guide && <Tag>버전 {guide.version}</Tag>}
                                {guide && <GuideSourceLink guide={guide} />}
                            </li>
                        ))}
                    </ul>
                )}
                {withheld > 0 && <p>이 앱에서 확인할 수 없는 출처 {withheld}개는 보여 드리지 않아요.</p>}
                {part.sources.length === 0 && part.mode !== "CLARIFY" && (basis || part.topic === "GUIDE") && <p>{NO_SOURCE_TEXT}</p>}
                {!mixed && isUnanswered(part) && <p>{UNANSWERED_TEXT}</p>}
                {!listed && <ScreenLinks paths={screens} />}
            </div>
        </>
    )
}

/** In words as well as in color: a model chose what to look up, or none was asked. */
function ModeTag({ ai, children }: { ai: boolean; children: string }) {
    if (!ai) return <Tag>{children}</Tag>
    return <span className="inline-flex items-center rounded-lg bg-tint px-2 py-1 text-caption font-bold text-brand">{children}</span>
}

/** Whose records a result is from. Those of all members stay on the screen while one of them is selected, so they say so. */
function About({ scope, owner, several }: { scope: "member" | "everyone" | "nobody"; owner: string | undefined; several: boolean }) {
    if (scope !== "member") {
        return <p className="text-body-sm font-medium text-ink-2">{scope === "everyone" ? "전체 회원 기준" : "회원을 고르지 않고 물어본 답변"}</p>
    }
    return (
        <p className="text-body-sm font-bold break-words text-brand">
            {/* One part may be about all members, so this names who was selected and not whom the text is about. */}
            {several && <span className="font-medium text-ink-2">고른 회원 </span>}
            {owner}
        </p>
    )
}

const FIRST_ROWS = 8

/** `of`: the result these belong to, for the button of one list among several. */
function Rows({ rows, of }: { rows: CoachPart["rows"]; of?: string }) {
    const [all, setAll] = useState(false)
    if (rows.length === 0) return null
    const shown = all ? rows : rows.slice(0, FIRST_ROWS)
    const hidden = rows.length - shown.length
    return (
        <>
            <dl className="flex flex-col divide-y divide-hairline rounded-control bg-surface px-4">
                {shown.map(({ label, value }, index) => (
                    <div key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5">
                        <dt className="min-w-0 text-body-sm break-words text-ink-2">{label}</dt>
                        <dd className="min-w-0 text-body-sm font-bold break-words text-ink tabular-nums">{value || "값 없음"}</dd>
                    </div>
                ))}
            </dl>
            {hidden > 0 && (
                <Button variant="ghost" className="self-start" onClick={() => setAll(true)}>
                    {of && <span className="sr-only">{of} </span>}
                    나머지 {hidden}개 보기
                </Button>
            )}
        </>
    )
}

function ScreenLinks({ paths }: { paths: string[] }) {
    if (paths.length === 0) return null
    return (
        <div className="flex flex-wrap gap-2">
            {paths.map((path) => (
                <ScreenLink key={path} path={path} />
            ))}
        </div>
    )
}

/** What to do after an answer. One that found nothing never ends without something to press. */
function NextStep({
    turnId,
    answer,
    results,
    scoped,
    state,
    session,
}: {
    turnId: number
    answer: CoachAnswer
    results: CoachPart[]
    scoped: boolean
    state: HelpState
    session: HelpSession
}) {
    const asking = isAsking(state)
    // Next to other results, one that found nothing does not say that a member is missing.
    const needsMember = !scoped && results.some((part) => mayNeedMember(part) && (results.length === 1 || !isUnanswered(part)))
    const unclear = results.some((part) => part.mode === "CLARIFY" && !isUnanswered(part))
    const { texts, follows } = nextQuestions(answer)
    const offTopic = results.every(isUnanswered)
    const nothingFound = results.every((part) => part.mode === "CLARIFY" || isUnanswered(part))
    // A member who was selected since then has questions of their own below the conversation. To pick one is the next step
    // where only that was missing, but not after a question that no choice of a member would answer.
    const lost = nothingFound && scoped === (state.member !== null) && (!needsMember || offTopic)
    const examples = texts.length === 0 && lost ? starters(scoped) : []
    const selected = state.links && state.member ? memberLabels(state.links).get(state.member.linkId) : undefined
    const ask = (text: string) => {
        if (!follows) session.dropFollowUp()
        session.ask(text)
    }
    return (
        <>
            {needsMember &&
                (state.member ? (
                    <div className="flex flex-col gap-2 border-t border-hairline pt-3">
                        <p className="text-body-sm break-words text-ink-2">지금 고른 회원({selected ?? "확인 중"})에 대한 답이 아니에요.</p>
                        <Button
                            variant="secondary"
                            className="self-start"
                            disabled={asking || !selected}
                            onClick={() => state.member && session.askAbout(state.member.linkId, turnId)}
                        >
                            지금 고른 회원으로 다시 물어보기
                        </Button>
                    </div>
                ) : (
                    <div className="flex flex-col gap-2 border-t border-hairline pt-3">
                        <p className="text-body-sm text-ink-2">한 회원의 기록을 묻는 질문이면 회원을 골라 주세요. 같은 질문을 그 회원으로 다시 물어봐요.</p>
                        <MemberPicker turnId={turnId} state={state} disabled={asking} onPick={(linkId) => session.askAbout(linkId, turnId)} />
                    </div>
                ))}
            {unclear && !needsMember && <p className="text-body-sm text-ink-2">{CLARIFY_TEXT}</p>}
            {/* Under an older answer they would follow up on the newest one instead. */}
            {state.turns.at(-1)?.id === turnId && (
                <Questions
                    title={
                        examples.length > 0 || offTopic
                            ? "이런 내용은 찾아 드릴 수 있어요"
                            : unclear
                              ? "이 중에 찾는 질문이 있나요?"
                              : "이어서 물어보기"
                    }
                    texts={examples.length > 0 ? examples : texts}
                    disabled={asking || !state.links}
                    onAsk={ask}
                />
            )}
        </>
    )
}

function Questions({ title, texts, disabled, onAsk }: { title: string; texts: string[]; disabled: boolean; onAsk: (text: string) => void }) {
    const titleId = useId()
    if (texts.length === 0) return null
    return (
        <div role="group" aria-labelledby={titleId} className="flex flex-col gap-2">
            <p id={titleId} className="text-body-sm font-bold text-ink">
                {title}
            </p>
            <div className="flex flex-wrap gap-2">
                {texts.map((text) => (
                    <Button key={text} variant="secondary" className="text-left" disabled={disabled} onClick={() => onAsk(text)}>
                        {text}
                    </Button>
                ))}
            </div>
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
    const show = useContext(ShowView)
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
    if (reply.status === "missing" || !guide) {
        return (
            <>
                <p>{MISSING_GUIDE_TEXT}</p>
                <div className="flex flex-wrap gap-2">
                    {guide && (
                        <Button variant="secondary" onClick={() => session.askGuide(guide.id)}>
                            다시 찾기
                        </Button>
                    )}
                    {/* On a wide screen the guides are next to the conversation. */}
                    <Button variant="ghost" className="lg:hidden" onClick={() => show("guides")}>
                        다른 안내 보기
                    </Button>
                </div>
            </>
        )
    }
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
            {state.links && !questionOf(state, turnId) && <p className="text-body-sm text-ink-2">{LOST_QUESTION_TEXT}</p>}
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
                    {state.member && <p className="text-body-sm text-ink-2">{SWITCH_TEXT}</p>}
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
    if (links.length === 0) {
        return (
            <>
                <Notice title="연결된 회원이 없어요">회원 신청을 승인하면 여기에서 고를 수 있어요.</Notice>
                <ScreenLink path="/trainer/members" />
            </>
        )
    }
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
