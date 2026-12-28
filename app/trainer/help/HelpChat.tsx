"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { BookOpen, Send } from "lucide-react"
import { HelpSessions } from "@/app/pt-calendar/PtSessionBridge"
import { Button, Notice, Section, Skeleton, Surface, TextField } from "@/components/ui"
import { trainerErrorMessage } from "../errors"
import { Answer, MemberChoices } from "./HelpAnswer"
import { availableTopics } from "./helpRoutes"
import { type HelpSession, type HelpState, MAX_QUESTION_LENGTH, type Turn } from "./helpSession"
import { memberLabels, TOPIC_LABEL } from "./helpText"

type Props = { state: HelpState; session: HelpSession }

export function HelpChat({ state, session }: Props) {
    const newest = useRef<HTMLLIElement>(null)
    const seenId = useRef(0)
    const newestId = state.turns.at(-1)?.id ?? 0

    // Only a new turn moves the page. When turns are removed, an older one becomes the last and must not.
    useEffect(() => {
        if (newestId <= seenId.current) return
        seenId.current = newestId
        newest.current?.scrollIntoView({ block: "nearest" })
        // Choosing a member replaces the turn that held the button, and the focus would be lost with it.
        if (document.activeElement === document.body) newest.current?.focus({ preventScroll: true })
    }, [newestId])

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
                                <p>기능 사용법과 담당 회원의 공유 기록을 찾아 드려요. 등록된 안내나 공유된 근거가 없으면 답하지 않아요.</p>
                            </Bubble>
                        </li>
                        {state.turns.map((turn) => (
                            <li
                                key={turn.id}
                                ref={turn.id === newestId ? newest : undefined}
                                tabIndex={-1}
                                className="flex min-w-0 flex-col gap-3 outline-none"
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

                <Composer key={session.accountId} state={state} session={session} />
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
    if (reply.kind === "offer") return "직접 입력한 질문"
    const name = links && member ? memberLabels(links).get(member.linkId) : undefined
    return name ? `${name} · ${TOPIC_LABEL[reply.topic]}` : TOPIC_LABEL[reply.topic]
}

function Bubble({ children }: { children: ReactNode }) {
    return (
        <div className="flex min-w-0 items-start gap-2">
            <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-tint text-ink">
                <BookOpen className="size-4" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-3 rounded-panel border border-hairline bg-ground p-4 text-body text-ink">
                <span className="sr-only">코치 도우미: </span>
                {children}
            </div>
        </div>
    )
}

/**
 * True when the session would drop the words of a sent question, so the unsent one has to go as well: a member left or
 * was renamed, or the list is not confirmed. Someone who joined, or another order, changes no name.
 */
function wordsExpired(before: HelpState, now: HelpState): boolean {
    if (before.links && now.links) {
        const { links } = now
        return !before.links.every((link) =>
            links.some((next) => next.linkId === link.linkId && next.createdAt === link.createdAt && next.partnerAlias === link.partnerAlias),
        )
    }
    if (before.links || now.links) return true
    // Still no list. Only a new check or a hidden tab renews the turns and leaves every reply as it was.
    return now.turns !== before.turns && now.turns.length === before.turns.length && now.turns.every((turn, i) => turn.reply === before.turns[i].reply)
}

/**
 * The browser may keep form history or send text to a spelling service, so both are switched off here. Its undo history
 * and an open IME composition cannot be switched off or emptied. They belong to the input element, so expired words
 * only go for good when the element goes: `box` numbers the elements, and nothing else may change it.
 */
function Composer({ state, session }: Props) {
    const [draft, setDraft] = useState({ box: 0, words: "", focused: false })
    const [seen, setSeen] = useState(state)
    const [form, setForm] = useState<HTMLFormElement | null>(null)
    // While rendering, not in an effect: the old words never reach the screen next to the new names.
    if (seen !== state) {
        setSeen(state)
        // Also when the box is empty: words that were sent or deleted are still in its undo history.
        if (wordsExpired(seen, state)) {
            const active = document.activeElement
            setDraft({ box: draft.box + 1, words: "", focused: active?.tagName !== "BUTTON" && Boolean(form?.contains(active)) })
        }
    }
    /** A late event of a box that is gone changes nothing. */
    const write = (words: string) => setDraft((now) => (now.box === draft.box ? { ...now, words } : now))
    const disabled = state.guides === null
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
                hint="입력한 문장은 이 기기에서 주제를 찾는 데만 써요. 보내거나 저장하지 않아요."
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
                    <Button variant="secondary" className="mt-2" onClick={session.recheck}>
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
            <div>
                <h3 className="text-body-sm font-bold text-ink">담당 회원의 공유 기록</h3>
                <p className="mt-0.5 text-caption text-ink-2">회원을 먼저 고르세요. 화면을 보는 동안 연결과 공유 상태를 계속 다시 확인해요.</p>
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
