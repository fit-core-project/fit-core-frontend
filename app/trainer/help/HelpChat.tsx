"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { BookOpen, Send } from "lucide-react"
import { HelpSessions } from "@/app/pt-calendar/PtSessionBridge"
import { Button, Notice, Section, Skeleton, Surface, TextField } from "@/components/ui"
import { trainerErrorMessage } from "../errors"
import { Answer, MemberChoices } from "./HelpAnswer"
import { MAX_QUESTION_LENGTH } from "./helpContract"
import { availableTopics } from "./helpRoutes"
import { type HelpSession, type HelpState, isAsking, type Turn } from "./helpSession"
import { CLEARED_TEXT, COACH_NAME, memberLabels, starters, TOPIC_LABEL } from "./helpText"

type Props = { state: HelpState; session: HelpSession }

export function HelpChat({ state, session }: Props) {
    const newest = useRef<HTMLLIElement>(null)
    const seenId = useRef(0)
    const newestId = state.turns.at(-1)?.id ?? 0
    const asking = isAsking(state)

    // Only a new turn moves the page. When turns are removed, an older one becomes the last and must not.
    useEffect(() => {
        if (newestId <= seenId.current) return
        seenId.current = newestId
        // An answer that is still to come grows downwards, so its question goes to the top. The page does not move again.
        newest.current?.scrollIntoView({ block: asking ? "start" : "nearest" })
        // Choosing a member replaces the turn that held the button, and the focus would be lost with it.
        if (document.activeElement === document.body) newest.current?.focus({ preventScroll: true })
    }, [newestId, asking])

    return (
        <Section
            title="물어보기"
            action={
                state.turns.length > 0 && (
                    <Button variant="ghost" className="-mr-2" onClick={session.clear}>
                        대화 지우기
                    </Button>
                )
            }
        >
            <Surface className="flex flex-col gap-5">
                <div role="log" aria-label="대화">
                    <ol className="flex min-w-0 flex-col gap-4">
                        <li>
                            <Bubble>
                                <p>
                                    기능 사용법, 담당 회원이 공유한 기록과 PT 일정을 찾아 드려요. 근거가 없으면 추측하지 않고, 승인이나 예약, 변경은 대신
                                    하지 않아요.
                                </p>
                            </Bubble>
                        </li>
                        {state.turns.map((turn) => (
                            <li
                                key={turn.id}
                                ref={turn.id === newestId ? newest : undefined}
                                tabIndex={-1}
                                className="flex min-w-0 scroll-mt-20 flex-col gap-3 outline-none"
                            >
                                <p className="ml-8 max-w-full self-end rounded-panel bg-tint px-4 py-3 text-body break-words text-ink">
                                    <span className="sr-only">내 질문: </span>
                                    {askedText(turn, state)}
                                </p>
                                <Bubble>
                                    <Answer turnId={turn.id} reply={turn.reply} state={state} session={session} />
                                </Bubble>
                            </li>
                        ))}
                    </ol>
                </div>

                {state.ended && <Notice title="연결이 끝났어요">고른 회원과의 연결이 끝났거나 바뀌어서 그 회원의 답변을 지웠어요.</Notice>}
                {state.cleared && !state.ended && <Notice title="대화 일부를 지웠어요">{CLEARED_TEXT}</Notice>}

                <Target state={state} session={session} />
                <Composer key={session.accountId} state={state} session={session} />
                <Starters state={state} session={session} />
                <GuideTopics state={state} session={session} />
                <MemberTopics state={state} session={session} />
            </Surface>
        </Section>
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

const MEMBER_LIST_ID = "help-members"

/** Who the next question is about, right above the box: the answer depends on it, and the list is further down. */
function Target({ state: { links, member }, session }: Props) {
    const name = links && member ? memberLabels(links).get(member.linkId) : undefined
    const showList = () => {
        const list = document.getElementById(MEMBER_LIST_ID)
        list?.scrollIntoView({ block: "start" })
        list?.focus({ preventScroll: true })
    }
    return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-surface px-3 py-2">
            <p role="status" className="min-w-0 flex-1 basis-40 text-body-sm break-words text-ink">
                <span className="text-ink-2">질문 대상 </span>
                <strong>{name ?? "고른 회원 없음"}</strong>
            </p>
            {name ? (
                <Button variant="ghost" onClick={session.leaveMember}>
                    선택 해제
                </Button>
            ) : (
                links !== null &&
                links.length > 0 && (
                    <Button variant="ghost" onClick={showList}>
                        회원 고르러 가기
                    </Button>
                )
            )}
        </div>
    )
}

/** Until the assistant has something to follow up on: at the start, and for a member nobody has asked about yet. */
function Starters({ state, session }: Props) {
    const scoped = state.member !== null
    const started = scoped ? state.turns.some(({ reply }) => (reply.kind === "coach" || reply.kind === "asking") && reply.scoped) : state.turns.length > 0
    if (started) return null
    return (
        <div role="group" aria-label="질문 예시" className="flex flex-col gap-2">
            <h3 className="text-body-sm font-bold text-ink">{scoped ? "이 회원에 대해 물어보기" : "이렇게 물어보세요"}</h3>
            <div className="flex flex-wrap gap-2">
                {starters(scoped).map((text) => (
                    <Button key={text} variant="secondary" disabled={isAsking(state) || !state.links} onClick={() => session.ask(text)}>
                        {text}
                    </Button>
                ))}
            </div>
        </div>
    )
}

function Bubble({ children }: { children: ReactNode }) {
    return (
        <div className="flex min-w-0 items-start gap-2">
            <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-tint text-ink">
                <BookOpen className="size-4" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-3 rounded-panel border border-hairline bg-ground p-4 text-body text-ink">
                <span className="sr-only">{COACH_NAME}: </span>
                {children}
            </div>
        </div>
    )
}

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
    return (
        <form
            ref={setForm}
            className="flex flex-col gap-3"
            autoComplete="off"
            onSubmit={(event) => {
                event.preventDefault()
                if (disabled || !draft.words.trim()) return
                session.ask(draft.words)
                write("")
            }}
        >
            <TextField
                key={draft.box}
                // Only for a box that replaces the one being typed in. React reads it once, when the element is made.
                autoFocus={draft.focused}
                label="질문"
                hint="질문하기를 누를 때만 보내고, 이 기기에 저장하지 않아요. 회원 별명을 적으면 누구인지 먼저 확인하고, 별명은 빼고 물어봐요. 연결된 별명이 아닌 실명이나 연락처는 적지 마세요."
                value={draft.words}
                onChange={(event) => write(event.target.value)}
                maxLength={MAX_QUESTION_LENGTH}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="send"
            />
            <Button type="submit" variant="primary" size="lg" block disabled={disabled || !draft.words.trim()} icon={<Send className="size-4" aria-hidden />}>
                질문하기
            </Button>
        </form>
    )
}

const FIRST_TOPICS = 5

function GuideTopics({ state, session }: Props) {
    const [all, setAll] = useState(false)
    const guides = state.guides ?? []
    const more = all ? 0 : guides.length - FIRST_TOPICS
    return (
        <div className="flex flex-col gap-2">
            <h3 className="text-body-sm font-bold text-ink">기능 사용법</h3>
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
                        <Button key={guide.id} variant="secondary" onClick={() => session.askGuide(guide.id)}>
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
        </div>
    )
}

function MemberTopics({ state, session }: Props) {
    const { links, member } = state
    return (
        <div className="flex flex-col gap-3">
            <div id={MEMBER_LIST_ID} tabIndex={-1} className="scroll-mt-20 outline-none">
                <h3 className="text-body-sm font-bold text-ink">담당 회원의 공유 기록</h3>
                <p className="mt-0.5 text-caption text-ink-2">
                    회원을 먼저 고르세요. 아래 버튼으로 연 기록은 화면을 보는 동안 연결과 공유 상태를 계속 다시 확인해요. 비서의 답변은 물어본 때의
                    기록이에요.
                </p>
            </div>
            {state.accessError ? (
                <Notice tone="danger" title="연결된 회원을 확인하지 못했어요">
                    <p>{trainerErrorMessage("load", state.accessError)}</p>
                    <Button variant="secondary" className="mt-2" onClick={session.recheck}>
                        다시 확인
                    </Button>
                </Notice>
            ) : (
                <MemberChoices links={links} selected={member?.linkId ?? null} onPick={session.pickMember} />
            )}
            {links && links.length > 0 && (
                <div role="group" aria-label="확인할 기록" className="grid gap-2 sm:grid-cols-3">
                    {availableTopics().map((topic) => (
                        <Button key={topic} variant="secondary" disabled={!member} onClick={() => member && session.askMember(topic, member.linkId)}>
                            {TOPIC_LABEL[topic]}
                        </Button>
                    ))}
                </div>
            )}
            <HelpSessions state={state} session={session} />
        </div>
    )
}
