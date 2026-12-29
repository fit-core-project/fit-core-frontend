"use client"

import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { BookOpen, ChevronLeft, Send, X } from "lucide-react"
import { Button, ButtonLink, Notice, Skeleton } from "@/components/ui"
import { cx } from "@/components/ui/cx"
import { trainerErrorMessage } from "../errors"
import { TRAINER_PATH } from "../flag"
import { isGuideLink, subscribeHash } from "./GuideLibrary"
import { Answer } from "./HelpAnswer"
import { MAX_QUESTION_LENGTH } from "./helpContract"
import { type HelpSession, type HelpState, isAsking, type Turn } from "./helpSession"
import { CLEARED_TEXT, COACH_NAME, followUpText, memberLabels, starters, TOPIC_LABEL } from "./helpText"
import { type HelpView, ShowView } from "./helpView"
import { MemberPanel } from "./MemberPanel"

type Props = { state: HelpState; session: HelpSession }

/** `library`: the guide documents. They stay mounted in every view, because answers link into them. */
export function HelpChat({ state, session, library }: Props & { library?: ReactNode }) {
    const [view, setView] = useState<HelpView>(() => (isGuideLink() ? "guides" : "chat"))
    const chat = useRef<HTMLElement>(null)
    const side = useRef<HTMLElement>(null)
    const shown = useRef(view)

    // What had the focus is hidden in the other view. Members and guides share a scroller, so each starts at its top. A link
    // to one guide scrolls there after this.
    useEffect(() => {
        if (shown.current === view) return
        shown.current = view
        if (view !== "chat" && side.current) side.current.scrollTop = 0
        const now = view === "chat" ? chat.current : side.current
        now?.focus({ preventScroll: true })
    }, [view])

    // The back button of the phone leaves a guide the way it was opened.
    useEffect(() => subscribeHash(() => setView(isGuideLink() ? "guides" : "chat")), [])

    const toChat = () => setView("chat")
    return (
        <ShowView value={setView}>
            <HelpHeader>
                {state.turns.length > 0 && (
                    <Button variant="ghost" onClick={session.clear}>
                        대화 지우기
                    </Button>
                )}
                <Button variant="ghost" className="-mr-3 lg:hidden" icon={<BookOpen className="size-4" aria-hidden />} onClick={() => setView("guides")}>
                    안내
                </Button>
            </HelpHeader>
            {/* Above both columns, so that it is there in every view. */}
            {state.accessError && (
                <Notice tone="danger" title="연결된 회원을 확인하지 못했어요" className="shrink-0">
                    <p>{trainerErrorMessage("load", state.accessError)}</p>
                    <Button variant="secondary" className="mt-2" onClick={session.recheck}>
                        다시 확인
                    </Button>
                </Notice>
            )}
            <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-6">
                <section
                    ref={chat}
                    tabIndex={-1}
                    aria-label="비서와 대화"
                    className={cx(
                        "flex min-h-0 min-w-0 flex-col outline-none lg:overflow-hidden lg:rounded-panel lg:border lg:border-hairline",
                        view !== "chat" && "max-lg:hidden",
                    )}
                >
                    <Conversation state={state} session={session} />
                    <div className="flex shrink-0 flex-col gap-2 border-t border-hairline bg-ground pt-2 pb-2 max-lg:-mx-4 max-lg:px-4 lg:p-4">
                        <Target state={state} session={session} onChange={() => setView("members")} />
                        <Composer key={JSON.stringify([session.accountId, state.member?.linkId, state.member?.createdAt])} state={state} session={session} />
                    </div>
                </section>
                <aside
                    ref={side}
                    tabIndex={-1}
                    aria-label="회원과 안내"
                    className={cx("relative -mx-2 flex min-h-0 min-w-0 flex-col gap-7 overflow-y-auto overscroll-contain px-2 pb-4 outline-none", view === "chat" && "max-lg:hidden")}
                >
                    <div className="sticky top-0 z-10 -mx-2 -mb-4 border-b border-hairline bg-ground lg:hidden">
                        <Button variant="ghost" icon={<ChevronLeft className="size-4" aria-hidden />} onClick={toChat}>
                            대화로 돌아가기
                        </Button>
                    </div>
                    <MemberPanel state={state} session={session} onDone={toChat} className={view === "guides" ? "max-lg:hidden" : undefined} />
                    <div className={cx("flex min-w-0 flex-col gap-7", view === "members" && "max-lg:hidden")}>
                        <GuideTopics state={state} session={session} onDone={toChat} />
                        {library}
                    </div>
                </aside>
            </div>
        </ShowView>
    )
}

export function HelpHeader({ children }: { children?: ReactNode }) {
    return (
        <header className="flex shrink-0 items-center gap-1">
            <ButtonLink
                href={TRAINER_PATH}
                variant="ghost"
                aria-label="트레이너 홈"
                className="-ml-3 max-lg:min-w-11"
                icon={<ChevronLeft className="size-5" aria-hidden />}
            >
                <span className="max-lg:hidden">트레이너 홈</span>
            </ButtonLink>
            <div className="min-w-0 flex-1">
                <h1 className="text-title-sm font-extrabold text-ink lg:text-title">{COACH_NAME}</h1>
                <p className="text-body-sm text-ink-2 max-lg:hidden">등록된 안내와 볼 수 있도록 허용된 회원 기록에서만 답을 찾아요.</p>
            </div>
            {children}
        </header>
    )
}

/** Still growing: the answer is not there yet. */
const isOpen = ({ reply }: Turn): boolean =>
    reply.kind === "asking" ||
    (reply.kind === "guide" && reply.status === "loading" && reply.error === null) ||
    (reply.kind === "insight" && reply.insight === null && reply.error === null)

function Conversation({ state, session }: Props) {
    const scroller = useRef<HTMLDivElement>(null)
    const newest = useRef<HTMLLIElement>(null)
    const seenId = useRef(0)
    /** Where the conversation stood when the newest question went out, until its answer is there. */
    const waitingAt = useRef<number | null>(null)
    const last = state.turns.at(-1)
    const newestId = last?.id ?? 0
    const open = last !== undefined && isOpen(last)

    // Only a new turn moves the conversation. When turns are removed, an older one becomes the last and must not.
    useEffect(() => {
        // A new conversation, which starts at its top.
        if (newestId === 0 && scroller.current) scroller.current.scrollTop = 0
        if (newestId > seenId.current) {
            seenId.current = newestId
            newest.current?.scrollIntoView({ block: "start" })
            waitingAt.current = open ? (scroller.current?.scrollTop ?? null) : null
            // Choosing a member replaces the turn that held the button, and the focus would be lost with it.
            if (document.activeElement === document.body) newest.current?.focus({ preventScroll: true })
        } else if (newestId === seenId.current && !open && waitingAt.current !== null) {
            // The answer grew below the edge. Whoever scrolled meanwhile is reading something else.
            if (scroller.current?.scrollTop === waitingAt.current) newest.current?.scrollIntoView({ block: "start" })
            waitingAt.current = null
        }
    }, [newestId, open])

    return (
        // Positioned: text for screen readers only would otherwise add its height to the page.
        <div ref={scroller} className="relative flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain py-4 max-lg:-mx-4 max-lg:px-4 lg:px-6 lg:py-6">
            {state.turns.length === 0 && <Intro scoped={state.member !== null} />}
            <div role="log" aria-label="대화" className={state.turns.length === 0 ? "sr-only" : undefined}>
                <ol className="flex min-w-0 flex-col gap-8">
                    {state.turns.map((turn) => (
                        <li
                            key={turn.id}
                            ref={turn.id === newestId ? newest : undefined}
                            tabIndex={-1}
                            className="flex min-w-0 scroll-mt-4 flex-col gap-4 outline-none"
                        >
                            <p className="max-w-[85%] self-end rounded-panel rounded-br-md bg-brand px-4 py-2.5 text-body break-words text-white">
                                <span className="sr-only">내 질문: </span>
                                {askedText(turn, state)}
                            </p>
                            <div className="flex min-w-0 flex-col gap-3 text-body text-ink">
                                <span className="sr-only">{COACH_NAME}: </span>
                                <Answer turnId={turn.id} reply={turn.reply} state={state} session={session} />
                            </div>
                        </li>
                    ))}
                </ol>
            </div>
            {state.ended && <Notice title="연결이 끝났어요">고른 회원과의 연결이 끝났거나 바뀌어서 그 회원의 답변을 지웠어요.</Notice>}
            {state.cleared && !state.ended && <Notice title="대화 일부를 지웠어요">{CLEARED_TEXT}</Notice>}
            {state.unlisted && <Notice title="열려던 회원을 목록에서 찾지 못했어요">지금 연결된 회원 가운데 없어서 아무도 고르지 않았어요. 회원을 직접 골라 주세요.</Notice>}
            <Starters state={state} session={session} />
        </div>
    )
}

/** Names come from the confirmed list only, so a name leaves the conversation together with its link. */
function askedText({ question, reply }: Turn, { guides, links, member }: HelpState): string {
    if (question !== null) return question
    if (reply.kind === "guide") return guides?.find((guide) => guide.id === reply.guideId)?.title ?? "기능 사용법"
    if (reply.kind !== "insight") return "직접 입력한 질문"
    const name = links && member ? memberLabels(links).get(member.linkId) : undefined
    return name ? `${name} · ${TOPIC_LABEL[reply.topic]}` : TOPIC_LABEL[reply.topic]
}

function Intro({ scoped }: { scoped: boolean }) {
    return (
        <div className="mt-auto">
            <h2 className="text-title font-extrabold text-ink">{scoped ? "이 회원의 무엇이 궁금한가요?" : "무엇을 확인할까요?"}</h2>
            <p className="mt-2 max-w-[52ch] text-body-sm text-ink-2">
                회원이 공유한 기록과 PT 일정, 기능 안내에서 찾아 드려요. 근거가 없으면 추측하지 않고, 승인이나 예약, 변경은 대신 하지 않아요.
            </p>
            <p className="mt-2 max-w-[52ch] text-body-sm text-ink-2">
                편하게 이어서 물어보세요. 두 기간을 한 번에 물어도 결과를 따로 보여 드리고, 답변마다 AI가 찾을 기록을 골랐는지 표시해요.
            </p>
        </div>
    )
}

/** Until the assistant has something to follow up on: at the start, and for a member nobody has asked about yet. */
function Starters({ state, session }: Props) {
    const scoped = state.member !== null
    const started = scoped ? state.turns.some(({ reply }) => (reply.kind === "coach" || reply.kind === "asking") && reply.scoped) : state.turns.length > 0
    // A question that waits for its member comes first.
    if (started || state.turns.at(-1)?.reply.kind === "who") return null
    const first = state.turns.length === 0
    return (
        <div role="group" aria-label="질문 예시" className={cx("flex flex-col gap-2", first && "mb-auto")}>
            {!first && <h3 className="text-body-sm font-bold text-ink">이 회원에 대해 물어보기</h3>}
            <div className={first ? "grid gap-2 sm:grid-cols-2" : "flex flex-wrap gap-2"}>
                {starters(scoped).map((text) => (
                    <Button
                        key={text}
                        variant="secondary"
                        className={first ? "min-h-13 justify-start px-4 text-left" : undefined}
                        disabled={isAsking(state) || !state.links}
                        onClick={() => session.ask(text)}
                    >
                        {text}
                    </Button>
                ))}
            </div>
        </div>
    )
}

/** What the next question is about, right above the box: the answer depends on it. */
function Target({ state: { links, member, followUp }, session, onChange }: Props & { onChange: () => void }) {
    const name = links && member ? memberLabels(links).get(member.linkId) : undefined
    const topic = followUp && followUpText(followUp.context)
    return (
        <div className={cx("rounded-control py-0.5", name ? "bg-tint" : "bg-surface")}>
            <div className="flex items-center gap-1 pl-3">
                <p role="status" className="min-w-0 flex-1 py-1 text-body-sm break-words text-ink">
                    <span className="text-ink-2 max-lg:block max-lg:text-caption">질문 대상 </span>
                    <strong>{name ?? "고른 회원 없음"}</strong>
                </p>
                {links !== null && links.length > 0 && (
                    <Button variant="ghost" className="shrink-0 lg:hidden" onClick={onChange}>
                        {name ? "회원 변경" : "회원 고르기"}
                    </Button>
                )}
                {name && (
                    <Button variant="ghost" className="shrink-0 max-lg:min-w-11" aria-label="선택 해제" onClick={session.leaveMember}>
                        <X className="size-4 lg:hidden" aria-hidden />
                        <span className="max-lg:hidden">선택 해제</span>
                    </Button>
                )}
            </div>
            {topic && (
                <button
                    type="button"
                    aria-label={`이어서 묻는 주제 ${topic}, 새 주제로 묻기`}
                    onClick={session.dropFollowUp}
                    className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-caption text-ink-2 hover:text-ink"
                >
                    <span className="min-w-0 flex-1">
                        이어서 묻는 주제 <b className="font-semibold text-ink">{topic}</b>
                    </span>
                    {/* In words: the cross above it ends the whole conversation. */}
                    <span className="shrink-0 font-semibold underline underline-offset-4">새 주제로</span>
                </button>
            )}
        </div>
    )
}

/** From here on the trainer should see how much is left. */
const NEARLY_FULL = MAX_QUESTION_LENGTH - 60

/**
 * The browser may keep form history or send text to a spelling service, so both are switched off here. Its undo history
 * and an open IME composition cannot be switched off or emptied. They belong to the input element, so expired words
 * only go for good when the element goes: `box` numbers the elements, and nothing else may change it.
 *
 * Words expire here when the session drops those of the sent questions (`wordsEpoch`): a member left or was renamed, or
 * the list is not confirmed. Someone who joined, or another order, changes no name.
 */
function Composer({ state, session }: Props) {
    const [draft, setDraft] = useState({ box: 0, words: "", focused: false })
    const [seenEpoch, setSeenEpoch] = useState(state.wordsEpoch)
    const [form, setForm] = useState<HTMLFormElement | null>(null)
    const hintId = useId()
    // While rendering, not in an effect: the old words never reach the screen next to the new names.
    if (seenEpoch !== state.wordsEpoch) {
        setSeenEpoch(state.wordsEpoch)
        // Also when the box is empty: words that were sent or deleted are still in its undo history.
        const active = document.activeElement
        setDraft({ box: draft.box + 1, words: "", focused: active?.tagName !== "BUTTON" && Boolean(form?.contains(active)) })
    }
    /** A late event of a box that is gone changes nothing. */
    const write = (words: string) => setDraft((now) => (now.box === draft.box ? { ...now, words } : now))
    const disabled = isAsking(state)
    const submit = () => {
        // The box shows several lines, but a question is one: names are read, and the server is asked, without breaks.
        const words = draft.words.replace(/\s*\n\s*/g, " ")
        if (disabled || !words.trim()) return
        session.ask(words)
        write("")
    }
    return (
        <form
            ref={setForm}
            autoComplete="off"
            onSubmit={(event) => {
                event.preventDefault()
                submit()
            }}
        >
            {/* The ring is around the whole box. The one that every field gets by itself would be a second frame inside it. */}
            <div className="chat-composer focus-within:ring-1 focus-within:ring-brand">
                <textarea
                    key={draft.box}
                    // Only for a box that replaces the one being typed in. React reads it once, when the element is made.
                    autoFocus={draft.focused}
                    aria-label="질문"
                    aria-describedby={hintId}
                    rows={1}
                    placeholder={
                        state.member
                            ? state.followUp
                                ? "이 회원에 대해 이어서 물어보세요"
                                : "이 회원에 대해 물어보세요"
                            : "전체 회원이나 내 일정을 물어보세요"
                    }
                    value={draft.words}
                    onChange={(event) => write(event.target.value)}
                    onKeyDown={(event) => {
                        // Enter also ends a Korean syllable. Safari reports that one only as key 229.
                        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
                        event.preventDefault()
                        submit()
                    }}
                    maxLength={MAX_QUESTION_LENGTH}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="send"
                    className="field-sizing-content max-h-32 min-h-11 min-w-0 flex-1 resize-none overflow-y-auto py-2.5 text-body leading-6 text-ink focus-visible:shadow-none! focus-visible:outline-none!"
                />
                <Button
                    type="submit"
                    variant="primary"
                    className="size-11 shrink-0"
                    disabled={disabled || !draft.words.trim()}
                    icon={<Send className="size-4" aria-hidden />}
                >
                    <span className="sr-only">질문하기</span>
                </Button>
            </div>
            <p id={hintId} className="mt-1.5 flex justify-between gap-3 px-1 text-caption text-ink-2">
                <span>보낼 때만 전송해요. 실명이나 연락처는 적지 마세요.</span>
                {draft.words.length > NEARLY_FULL && (
                    <span className="shrink-0 tabular-nums">
                        {draft.words.length}/{MAX_QUESTION_LENGTH}
                    </span>
                )}
            </p>
        </form>
    )
}

const FIRST_TOPICS = 5

function GuideTopics({ state, session, onDone }: Props & { onDone: () => void }) {
    const [all, setAll] = useState(false)
    const guides = state.guides ?? []
    const more = all ? 0 : guides.length - FIRST_TOPICS
    return (
        <section aria-labelledby="help-topics" className="flex min-w-0 flex-col gap-3">
            <h2 id="help-topics" className="text-title-sm font-bold text-ink">
                기능 사용법
            </h2>
            {state.guidesError && (
                <Notice tone="danger" title={state.guides ? "최신 안내인지 확인하지 못했어요" : "안내를 불러오지 못했어요"}>
                    <p>{trainerErrorMessage("load", state.guidesError)}</p>
                    <Button variant="secondary" className="mt-2" onClick={session.reloadGuides}>
                        다시 불러오기
                    </Button>
                </Notice>
            )}
            {state.guides ? (
                <div className="flex flex-wrap gap-2">
                    {(more > 0 ? guides.slice(0, FIRST_TOPICS) : guides).map((guide) => (
                        <Button
                            key={guide.id}
                            variant="secondary"
                            className="text-left"
                            onClick={() => {
                                session.askGuide(guide.id)
                                onDone()
                            }}
                        >
                            {guide.title}
                        </Button>
                    ))}
                    {more > 0 && (
                        <Button variant="ghost" onClick={() => setAll(true)}>
                            안내 {more}개 더 보기
                        </Button>
                    )}
                </div>
            ) : (
                !state.guidesError && <Skeleton className="h-11 w-full" />
            )}
        </section>
    )
}
