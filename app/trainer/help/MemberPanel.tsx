"use client"

import { useEffect, useRef, useState } from "react"
import { Check } from "lucide-react"
import { HelpSessions } from "@/app/pt-calendar/PtSessionBridge"
import { Button, TextField } from "@/components/ui"
import { cx } from "@/components/ui/cx"
import type { TrainerLink } from "../contract"
import { MemberChoices } from "./HelpAnswer"
import { availableTopics } from "./helpRoutes"
import type { HelpSession, HelpState } from "./helpSession"
import { memberLabels, SWITCH_TEXT, TOPIC_LABEL } from "./helpText"

/** Up to here the whole list is quicker to read than a search box is to fill in. */
const SHORT_LIST = 6

/** Who the questions are about, and what can be read about them without the assistant. `onDone`: something was chosen. */
export function MemberPanel({ state, session, className, onDone }: { state: HelpState; session: HelpSession; className?: string; onDone: () => void }) {
    const { links, member } = state
    const pick = (linkId: string) => {
        session.pickMember(linkId)
        onDone()
    }
    return (
        <section aria-labelledby="help-members" className={cx("flex min-w-0 flex-col gap-3", className)}>
            <div>
                <h2 id="help-members" className="text-title-sm font-bold text-ink">
                    담당 회원{links && links.length > 0 && <span className="ml-1.5 text-body font-medium text-ink-2 tabular-nums">{links.length}명</span>}
                </h2>
                <p className="mt-0.5 text-caption text-ink-2">
                    {member && state.turns.length > 0 ? SWITCH_TEXT : "고른 회원에 대해 물어봐요. 다른 회원으로 바꾸면 대화가 새로 시작돼요."}
                </p>
            </div>
            {links && links.length > 0 ? (
                // Typed search words can name a member as well, so they go whenever the words of the questions have to.
                <MemberList key={state.wordsEpoch} links={links} selected={member?.linkId ?? null} onPick={pick} />
            ) : state.accessError ? (
                <p className="text-body-sm text-ink-2">목록을 다시 확인하면 고를 수 있어요.</p>
            ) : (
                <MemberChoices links={links} selected={null} onPick={pick} />
            )}
            {links && links.length > 0 && (
                <div role="group" aria-label="확인할 기록" className="flex flex-col gap-2">
                    <p className="text-body-sm font-bold text-ink">바로 확인하기</p>
                    {availableTopics().map((topic) => (
                        <Button
                            key={topic}
                            variant="secondary"
                            disabled={!member}
                            onClick={() => {
                                if (!member) return
                                session.askMember(topic, member.linkId)
                                onDone()
                            }}
                        >
                            {TOPIC_LABEL[topic]}
                        </Button>
                    ))}
                    <p className="text-caption text-ink-2">여기서 연 기록은 화면을 보는 동안 연결과 공유 상태를 계속 다시 확인해요. 비서의 답변은 물어본 때의 기록이에요.</p>
                </div>
            )}
            <HelpSessions state={state} session={session} />
        </section>
    )
}

const plain = (text: string): string => text.normalize("NFC").replace(/\s+/g, "").toLowerCase()

function MemberList({ links, selected, onPick }: { links: TrainerLink[]; selected: string | null; onPick: (linkId: string) => void }) {
    /** Only compared here. It is never sent. */
    const [search, setSearch] = useState("")
    const list = useRef<HTMLDivElement>(null)
    const picked = useRef<HTMLButtonElement>(null)
    // Picked from outside, by the address or in an answer: their row may be out of sight. Only the list moves, not what is
    // being read next to it.
    useEffect(() => {
        const [box, row] = [list.current, picked.current]
        if (!selected || !box || !row) return
        const seen = row.offsetTop >= box.scrollTop && row.offsetTop + row.offsetHeight <= box.scrollTop + box.clientHeight
        if (!seen) box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2
    }, [selected])
    const labels = memberLabels(links)
    const found = links.filter(({ partnerAlias }) => plain(partnerAlias).includes(plain(search)))
    const long = links.length > SHORT_LIST
    /** Not among what was searched for, but the next question is still about them. */
    const unseen = selected !== null && !found.some(({ linkId }) => linkId === selected) ? labels.get(selected) : undefined
    return (
        <>
            {long && (
                <TextField
                    label="별명으로 찾기"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                />
            )}
            {unseen && (
                <p className="text-body-sm break-words text-ink-2">
                    지금 질문 대상은 <b className="font-semibold text-ink">{unseen}</b>이에요.
                </p>
            )}
            <div
                ref={list}
                role="group"
                aria-label="회원 고르기"
                className={cx("relative flex flex-col gap-1 rounded-panel border border-hairline p-1.5", long && "lg:max-h-80 lg:overflow-y-auto lg:overscroll-contain")}
            >
                {found.map(({ linkId, partnerAlias }) => {
                    const pressed = linkId === selected
                    return (
                        <button
                            key={linkId}
                            ref={pressed ? picked : undefined}
                            type="button"
                            aria-pressed={pressed}
                            onClick={() => onPick(linkId)}
                            className={cx(
                                "flex min-h-12 w-full min-w-0 shrink-0 items-center gap-2 rounded-control px-3 py-1.5 text-left transition-colors duration-150",
                                pressed ? "bg-tint" : "hover:bg-surface active:bg-hairline",
                            )}
                        >
                            <span className="min-w-0 flex-1">
                                <span className={cx("block text-body-sm font-bold break-words", pressed ? "text-brand" : "text-ink")}>{partnerAlias}</span>
                                <span className="sr-only"> · </span>
                                {/* Nicknames repeat, so the rest of the label always stays with it. */}
                                <span className="block text-caption text-ink-2 tabular-nums">{labels.get(linkId)?.slice(partnerAlias.length + 3)}</span>
                            </span>
                            {pressed && <Check className="size-5 shrink-0 text-brand" aria-hidden />}
                        </button>
                    )
                })}
                {found.length === 0 && (
                    <p role="status" className="px-3 py-4 text-body-sm text-ink-2">
                        맞는 별명이 없어요.
                    </p>
                )}
            </div>
        </>
    )
}
