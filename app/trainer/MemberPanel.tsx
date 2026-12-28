"use client"

import { useEffect, useReducer, useRef, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { PenLine, Play } from "lucide-react"
import type { RoutineFinalResponse } from "@/types/routine"
import { OVERWRITE_CONFIRM_COPY } from "@/utils/activeWorkout"
import { PLAYER_PATH } from "@/utils/routinePlay"
import { Button, ButtonLink, Notice, Section, Sheet, Surface, TextField } from "@/components/ui"
import trainerApi from "./api"
import type { InvitePreview } from "./contract"
import { classifyTrainerError, trainerErrorMessage } from "./errors"
import { formatKstDateTime, INVITE_CODE_MAX_LENGTH, normalizeInviteCode } from "./format"
import { INITIAL_MEMBER_FLOW, memberFlowReducer } from "./memberFlow"
import { ApprovalNeededNotice, ManualRecordNotice, MembershipEntry } from "./members/MembershipGuide"
import { ConfirmSheet, RoutinePreviewList } from "./shared"
import { type StartKind, startOwnedRoutine } from "./startRoutine"

const SAVED_ROUTINES_PATH = "/workout#saved"

export function MemberPanel({
    accountId,
    applicationPending,
    onForbidden,
}: {
    accountId: string
    applicationPending: boolean
    onForbidden: () => void
}) {
    const router = useRouter()
    const [flow, dispatch] = useReducer(memberFlowReducer, INITIAL_MEMBER_FLOW)
    const [input, setInput] = useState("")
    const [busy, setBusy] = useState(false)
    const [approvalNeeded, setApprovalNeeded] = useState(false)
    const [confirmOpen, setConfirmOpen] = useState(false)
    const [starting, setStarting] = useState<StartKind | null>(null)
    const [startError, setStartError] = useState<string | null>(null)
    /** A start waiting for the member to agree to replace their unfinished workout. */
    const [pendingStart, setPendingStart] = useState<StartKind | null>(null)

    const mounted = useRef(true)
    const stepRef = useRef<HTMLDivElement>(null)

    const code = normalizeInviteCode(input)

    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
        }
    }, [])

    // Each step replaces the control that had focus, so move focus to the new content (not on first render).
    const shownStep = useRef(flow.step)
    useEffect(() => {
        if (shownStep.current === flow.step) return
        shownStep.current = flow.step
        stepRef.current?.focus()
    }, [flow.step])

    /** A 403 on an invite means either a lost role or a trainer who has not approved this member. */
    const handleRefusal = async () => {
        const lostRole = await trainerApi.getMe(accountId).then(
            (me) => me.role !== "MEMBER",
            (cause: unknown) => classifyTrainerError(cause) === "forbidden",
        )
        if (lostRole) {
            onForbidden()
            return
        }
        dispatch({ type: "reset" })
        setApprovalNeeded(true)
    }

    const submitCode = async (event: FormEvent) => {
        event.preventDefault()
        if (!code || busy) return
        setBusy(true)
        setApprovalNeeded(false)
        try {
            const preview = await trainerApi.previewInvite(accountId, code)
            setInput("")
            dispatch({ type: "previewed", code, preview })
        } catch (cause) {
            const kind = classifyTrainerError(cause)
            if (kind === "forbidden") await handleRefusal()
            else dispatch({ type: "previewFailed", kind })
        } finally {
            setBusy(false)
        }
    }

    const accept = async () => {
        if (flow.step !== "preview" || busy) return
        setBusy(true)
        try {
            // The code and invite that were previewed, not whatever the input holds now.
            const accepted = await trainerApi.acceptInvite(accountId, { code: flow.code, inviteId: flow.preview.inviteId })
            dispatch({ type: "accepted", accepted })
        } catch (cause) {
            const kind = classifyTrainerError(cause)
            if (kind === "forbidden") await handleRefusal()
            else dispatch({ type: "acceptFailed", kind })
        } finally {
            setBusy(false)
            setConfirmOpen(false)
        }
    }

    const start = async (kind: StartKind, routine: RoutineFinalResponse, confirmed: boolean) => {
        if (starting) return
        setStarting(kind)
        setStartError(null)
        try {
            const result = await startOwnedRoutine(accountId, kind, routine, { confirmed, isCurrent: () => mounted.current })
            setPendingStart(result.status === "needsConfirm" ? kind : null)
            if (result.status === "ready") router.push(result.path)
        } catch (cause) {
            setPendingStart(null)
            setStartError(trainerErrorMessage("start", classifyTrainerError(cause)))
        } finally {
            setStarting(null)
        }
    }

    const savedRoutine = flow.step === "saved" ? flow.accepted.routine : null

    return (
        <div className="page-grid">
            <div ref={stepRef} tabIndex={-1} className="page-stack outline-none">
                {applicationPending && (
                    <Notice title="트레이너 신청을 검토하고 있어요">승인되기 전에는 회원 기능만 쓸 수 있어요.</Notice>
                )}

                {approvalNeeded && flow.step === "enter" && <ApprovalNeededNotice />}

                {flow.step === "enter" && (
                    <Section title="루틴 초대 코드 입력">
                        <Surface>
                            <form className="flex flex-col gap-4" onSubmit={(event) => void submitCode(event)}>
                                <TextField
                                    label="루틴 초대 코드"
                                    hint="나를 승인한 트레이너가 보낸 루틴 코드를 넣으세요. 회원 신청용 참여 코드는 여기에 쓸 수 없어요."
                                    error={flow.message ?? undefined}
                                    value={input}
                                    onChange={(event) => setInput(event.target.value)}
                                    maxLength={INVITE_CODE_MAX_LENGTH}
                                    readOnly={busy}
                                    autoComplete="off"
                                    autoCapitalize="none"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    enterKeyHint="go"
                                />
                                <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={!code}>
                                    루틴 미리보기
                                </Button>
                            </form>
                        </Surface>
                    </Section>
                )}

                {flow.step === "preview" && (
                    <InvitePreviewCard
                        preview={flow.preview}
                        message={flow.message}
                        busy={busy}
                        onAccept={() => setConfirmOpen(true)}
                        onReset={() => dispatch({ type: "reset" })}
                    />
                )}

                {savedRoutine && (
                    <SavedRoutineCard
                        routine={savedRoutine}
                        starting={starting}
                        error={startError}
                        onStart={(kind) => void start(kind, savedRoutine, false)}
                        onReset={() => {
                            setStartError(null)
                            dispatch({ type: "reset" })
                        }}
                    />
                )}

                {flow.step === "unverified" && (
                    <Notice tone="danger" title="저장 결과를 확인하지 못했어요">
                        <p>루틴은 이미 저장됐을 수 있어요. 저장 루틴에서 확인해 주세요.</p>
                        <div className="mt-3 flex flex-wrap gap-2">
                            <ButtonLink href={SAVED_ROUTINES_PATH} variant="primary">
                                저장 루틴 보기
                            </ButtonLink>
                            <Button variant="secondary" onClick={() => dispatch({ type: "reset" })}>
                                다른 코드 입력
                            </Button>
                        </div>
                    </Notice>
                )}
            </div>

            <div className="page-stack">
                <MembershipEntry viewer="MEMBER" />
                <ManualRecordNotice />
            </div>

            <ConfirmSheet
                open={confirmOpen && flow.step === "preview"}
                title="이 루틴을 저장할까요?"
                description={flow.step === "preview" ? `나를 승인한 트레이너(${flow.preview.trainerAlias})가 보낸 루틴이에요.` : ""}
                confirmLabel="내 루틴으로 저장"
                busy={busy}
                onConfirm={() => void accept()}
                onClose={() => {
                    if (!busy) setConfirmOpen(false)
                }}
            >
                <AcceptTerms />
            </ConfirmSheet>

            <Sheet
                open={pendingStart !== null}
                onClose={() => {
                    // Once "replace" is running, closing the sheet would look like a cancel but not be one.
                    if (starting === null) setPendingStart(null)
                }}
                title={OVERWRITE_CONFIRM_COPY.title}
                description={OVERWRITE_CONFIRM_COPY.description}
                footer={
                    <div className="grid grid-cols-2 gap-2">
                        <Button variant="primary" size="lg" disabled={starting !== null} onClick={() => router.push(PLAYER_PATH)}>
                            {OVERWRITE_CONFIRM_COPY.resume}
                        </Button>
                        <Button
                            variant="secondary"
                            size="lg"
                            loading={starting !== null}
                            onClick={() => {
                                if (pendingStart && savedRoutine) void start(pendingStart, savedRoutine, true)
                            }}
                        >
                            {pendingStart === "edit" ? "새 루틴 편집" : OVERWRITE_CONFIRM_COPY.replace}
                        </Button>
                    </div>
                }
            >
                <p className="text-body-sm text-ink-2">받은 루틴은 이미 저장돼 있어서 나중에 시작해도 돼요.</p>
            </Sheet>
        </div>
    )
}

/** What the member agrees to. Sharing records is a separate choice and starts off. */
export function AcceptTerms() {
    return (
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-body-sm text-ink">
            <li>루틴이 내 저장 루틴에 복사돼요. 트레이너가 원본을 바꿔도 내 루틴은 그대로예요.</li>
            <li>무게는 들어 있지 않아요. 저장한 뒤 내 무게를 정해 주세요.</li>
            <li>루틴을 저장해도 내 운동·식단 기록은 공유되지 않아요. 공유는 따로 직접 골라야 해요.</li>
            <li>트레이너와의 연결은 회원 신청 화면에서 언제든지 끊을 수 있어요.</li>
        </ul>
    )
}

export function InvitePreviewCard({
    preview,
    message,
    busy,
    onAccept,
    onReset,
}: {
    preview: InvitePreview
    message: string | null
    busy: boolean
    onAccept: () => void
    onReset: () => void
}) {
    const summary = [
        `${preview.blocks.length}개 운동`,
        preview.totalEstimatedTime > 0 ? `약 ${preview.totalEstimatedTime}분` : null,
        `${formatKstDateTime(preview.expiresAt)}까지 저장 가능`,
    ].filter(Boolean)

    return (
        <Section title="받은 루틴 미리보기">
            <Surface className="flex flex-col gap-4">
                <div>
                    <p className="text-body font-bold break-words text-ink">보낸 트레이너: {preview.trainerAlias}</p>
                    <p className="mt-0.5 text-body-sm text-ink-2 tabular-nums">{summary.join(" · ")}</p>
                </div>
                <RoutinePreviewList blocks={preview.blocks} label="받은 루틴의 운동" />
                {message && <Notice tone="danger">{message}</Notice>}
                <div className="grid grid-cols-2 gap-2">
                    <Button variant="secondary" size="lg" disabled={busy} onClick={onReset}>
                        다른 코드 입력
                    </Button>
                    <Button variant="primary" size="lg" loading={busy} onClick={onAccept}>
                        내 루틴으로 저장
                    </Button>
                </div>
            </Surface>
        </Section>
    )
}

export function SavedRoutineCard({
    routine,
    starting,
    error,
    onStart,
    onReset,
}: {
    routine: RoutineFinalResponse
    starting: StartKind | null
    error: string | null
    onStart: (kind: StartKind) => void
    onReset: () => void
}) {
    const payload = routine.finalRoutinePayload
    // Keep an unspecified target distinct from a bodyweight exercise.
    const noWeights = payload.routineBlocks.every((block) => block.prescription.every((set) => set.targetWeightKg === null))
    return (
        <Section title="내 루틴에 저장했어요">
            <Surface className="flex flex-col gap-4">
                <div role="status">
                    <p className="text-body font-bold break-words text-ink">{payload.summaryTitle}</p>
                    <p className="mt-0.5 text-body-sm text-ink-2 tabular-nums">
                        {payload.routineBlocks.length}개 운동 · 운동 탭의 저장 루틴에서도 볼 수 있어요.
                    </p>
                </div>
                {noWeights && (
                    <p className="text-body-sm text-ink">
                        목표 무게는 미지정 상태예요. 편집하거나 운동할 때 내 무게를 정해 주세요.
                    </p>
                )}
                {error && <Notice tone="danger">{error}</Notice>}
                <div className="grid grid-cols-2 gap-2">
                    <Button
                        variant="secondary"
                        size="lg"
                        loading={starting === "edit"}
                        disabled={starting !== null}
                        icon={<PenLine className="size-4" aria-hidden />}
                        onClick={() => onStart("edit")}
                    >
                        편집하기
                    </Button>
                    <Button
                        variant="primary"
                        size="lg"
                        loading={starting === "play"}
                        disabled={starting !== null}
                        icon={<Play className="size-4" aria-hidden />}
                        onClick={() => onStart("play")}
                    >
                        운동 시작
                    </Button>
                </div>
                <p className="text-caption text-ink-2">편집한 내용은 새 루틴으로 저장되고, 받은 루틴은 그대로 남아요.</p>
                <div className="flex flex-wrap gap-2">
                    <ButtonLink href={SAVED_ROUTINES_PATH} variant="ghost">
                        저장 루틴 보기
                    </ButtonLink>
                    {/* Leaving this step while a start is pending would let it replace the active routine later. */}
                    <Button variant="ghost" disabled={starting !== null} onClick={onReset}>
                        다른 코드 입력
                    </Button>
                </div>
            </Surface>
        </Section>
    )
}
