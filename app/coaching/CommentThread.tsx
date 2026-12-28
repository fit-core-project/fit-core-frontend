"use client"

import { useCallback, useRef, useState } from "react"
import { MessageCircle } from "lucide-react"
import coachingApi from "@/app/coaching/coachingApi"
import {
    coachingErrorMessage,
    groupComments,
    isAccessLost,
    isCoachingEnabled,
    MAX_COMMENT_LENGTH,
    requestFor,
    statusOf,
    timeLabel,
    type PendingRequest,
} from "@/app/coaching/coachingLogic"
import type { CoachingComment } from "@/app/coaching/coachingTypes"
import { useCoachingResource } from "@/app/coaching/useCoachingResource"
import { Button, EmptyState, Notice, Skeleton, Surface, Tag, TextAreaField } from "@/components/ui"

type CommentThreadProps = { linkId: string; shareId: string }

/** Comments on one shared item. The shared item screen can embed it with `key={shareId}`. */
export default function CommentThread(props: CommentThreadProps) {
    return isCoachingEnabled() ? <Thread {...props} /> : null
}

function Thread({ linkId, shareId }: CommentThreadProps) {
    const load = useCallback((signal: AbortSignal) => coachingApi.comments(linkId, shareId, signal), [linkId, shareId])
    const { status, data, message, reload } = useCoachingResource(load)
    const [draft, setDraft] = useState("")
    const [replyTo, setReplyTo] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [actionError, setActionError] = useState<string | null>(null)
    const pending = useRef<PendingRequest | null>(null)
    const replyTarget = data?.find((comment) => comment.commentId === replyTo && !comment.deleted) ?? null

    const run = async (action: () => Promise<unknown>, onDone?: () => void) => {
        if (busy) return
        setBusy(true)
        setActionError(null)
        try {
            await action()
            onDone?.()
            reload()
        } catch (error) {
            setActionError(coachingErrorMessage(error))
            // A conflicting id can never succeed again, so the next try needs a new one.
            if (statusOf(error) === 409) pending.current = null
            if (isAccessLost(error) || statusOf(error) === 409) reload()
        } finally {
            setBusy(false)
        }
    }

    const send = () => {
        const body = draft.trim()
        if (!body) return
        const parentId = replyTarget?.commentId ?? null
        pending.current = requestFor(pending.current, JSON.stringify([parentId, body]))
        const { requestId } = pending.current
        void run(
            () => coachingApi.addComment(linkId, shareId, { requestId, parentId, body }),
            () => {
                pending.current = null
                setDraft("")
                setReplyTo(null)
            },
        )
    }

    if (status === "loading") return <Skeleton className="h-32 rounded-panel" />
    if (status === "error" || !data) {
        return (
            <Notice tone="danger" title="코멘트를 불러오지 못했어요">
                <p>{message}</p>
                <Button className="mt-2" onClick={reload}>다시 불러오기</Button>
            </Notice>
        )
    }

    return (
        <div className="flex min-w-0 flex-col gap-4">
            <CommentList
                comments={data}
                busy={busy}
                onReply={setReplyTo}
                onDelete={(commentId) => {
                    if (!window.confirm("이 코멘트를 삭제할까요? 내용은 되돌릴 수 없어요.")) return
                    void run(() => coachingApi.deleteComment(linkId, shareId, commentId))
                }}
            />
            {actionError && <Notice tone="danger">{actionError}</Notice>}
            <form
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                    event.preventDefault()
                    send()
                }}
            >
                {replyTarget && (
                    <div className="flex items-center justify-between gap-2 rounded-control bg-surface px-3 py-1">
                        <p className="min-w-0 truncate text-body-sm text-ink-2">답글 대상: {replyTarget.body}</p>
                        <Button variant="ghost" onClick={() => setReplyTo(null)}>답글 취소</Button>
                    </div>
                )}
                <TextAreaField
                    label={replyTarget ? "답글" : "코멘트"}
                    hint={`연결된 상대에게 보여요. ${draft.length}/${MAX_COMMENT_LENGTH}자`}
                    maxLength={MAX_COMMENT_LENGTH}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                />
                <Button type="submit" variant="primary" loading={busy} disabled={!draft.trim()}>
                    {replyTarget ? "답글 남기기" : "코멘트 남기기"}
                </Button>
            </form>
        </div>
    )
}

type CommentListProps = {
    comments: CoachingComment[]
    busy: boolean
    onReply: (commentId: string) => void
    onDelete: (commentId: string) => void
}

export function CommentList({ comments, busy, onReply, onDelete }: CommentListProps) {
    if (comments.length === 0) {
        return <EmptyState icon={<MessageCircle aria-hidden />} title="아직 코멘트가 없어요" body="이 항목에 대해 궁금한 점이나 의견을 남겨 보세요." />
    }
    return (
        <ul className="flex flex-col gap-3">
            {groupComments(comments).map(({ root, replies }) => (
                <li key={root.commentId}>
                    <Surface className="flex flex-col gap-3">
                        <CommentItem comment={root} busy={busy} onReply={onReply} onDelete={onDelete} />
                        {replies.length > 0 && (
                            <ul className="flex flex-col gap-3 border-t border-hairline pl-4 pt-3" aria-label="답글">
                                {replies.map((reply) => (
                                    <li key={reply.commentId}>
                                        <CommentItem comment={reply} busy={busy} onDelete={onDelete} />
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Surface>
                </li>
            ))}
        </ul>
    )
}

type CommentItemProps = {
    comment: CoachingComment
    busy: boolean
    onReply?: (commentId: string) => void
    onDelete: (commentId: string) => void
}

function CommentItem({ comment, busy, onReply, onDelete }: CommentItemProps) {
    return (
        <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2 text-caption text-ink-2">
                <Tag>{comment.mine ? "나" : comment.authorRole === "TRAINER" ? "트레이너" : "회원"}</Tag>
                <time dateTime={comment.createdAt}>{timeLabel(comment.createdAt)}</time>
            </div>
            <p className={`whitespace-pre-wrap break-words text-body ${comment.deleted ? "text-ink-2" : "text-ink"}`}>
                {comment.deleted ? "삭제된 코멘트예요." : comment.body}
            </p>
            {!comment.deleted && (onReply || comment.mine) && (
                <div className="flex gap-1">
                    {onReply && <Button variant="ghost" disabled={busy} onClick={() => onReply(comment.commentId)}>답글</Button>}
                    {comment.mine && <Button variant="danger-ghost" disabled={busy} onClick={() => onDelete(comment.commentId)}>삭제</Button>}
                </div>
            )}
        </div>
    )
}
