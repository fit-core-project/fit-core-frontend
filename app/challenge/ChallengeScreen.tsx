"use client"

import { useEffect, useState, type ReactNode } from "react"
import { RefreshCw, Users } from "lucide-react"
import { toast } from "sonner"
import { SignInAgain } from "@/app/trainer/members/SignInAgain"
import { Button, ButtonLink, EmptyState, Notice, Sheet, Skeleton, ToggleChip } from "@/components/ui"
import { useLoginKey } from "@/hooks/useLogin"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { isCanceledError } from "@/lib/axios/requestPolicy"
import { useAuthStore } from "@/store/authStore"
import { isDemoMode } from "@/utils/demoMode"
import challengeApi from "./challengeApi"
import { DeltaNotice, DeltaSection, MyProgress, RankingSection } from "./ChallengeViews"
import ProfileForm from "./ProfileForm"
import {
    EMPTY_PROFILE,
    challengeErrorMessage,
    profileFrom,
    type ChallengeBoard,
    type ChallengeEntry,
    type ChallengeGroup,
} from "./challengeModel"

export default function ChallengeScreen() {
    const login = useLoginKey()
    const isLoading = useAuthStore((state) => state.isLoading)

    return (
        <main className="page-width page-body">
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-7">
                <header className="flex flex-col gap-2">
                    <h1 className="page-title">주간 챌린지</h1>
                    <p className="text-body-sm text-ink-2">내가 정한 주간 목표를 얼마나 채웠는지 같은 트레이너의 회원끼리 봐요.</p>
                </header>
                {isLoading ? (
                    <LoadingRows />
                ) : isDemoMode() ? (
                    <SignInAgain returnPath="/challenge" />
                ) : !login ? (
                    <EmptyState
                        icon={<Users aria-hidden />}
                        title="로그인이 필요해요"
                        action={
                            <ButtonLink href={buildLoginUrl("/challenge")} variant="primary">
                                로그인하기
                            </ButtonLink>
                        }
                    />
                ) : (
                    // Keyed by login so one account's board can never stay on screen for the next one.
                    <ChallengeGroups key={login} />
                )}
            </div>
        </main>
    )
}

function LoadingRows() {
    return (
        <div className="flex flex-col gap-3" aria-busy="true">
            <Skeleton className="h-36 rounded-panel" />
            <Skeleton className="h-20 rounded-panel" />
        </div>
    )
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
    return (
        <Notice tone="danger" title="챌린지를 불러오지 못했어요">
            <p>{message}</p>
            <Button className="mt-2" onClick={onRetry}>
                다시 불러오기
            </Button>
        </Notice>
    )
}

function ChallengeGroups() {
    const [groups, setGroups] = useState<ChallengeGroup[] | null>(null)
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [attempt, setAttempt] = useState(0)
    const reload = () => setAttempt((n) => n + 1)

    useEffect(() => {
        const controller = new AbortController()
        challengeApi
            .groups(controller.signal)
            .then((list) => {
                setGroups(list ?? [])
                setError(null)
            })
            .catch((cause) => {
                if (isCanceledError(cause)) return
                setGroups(null)
                setError(challengeErrorMessage(cause))
            })
        return () => controller.abort()
    }, [attempt])

    if (error) return <LoadError message={error} onRetry={reload} />
    if (!groups) return <LoadingRows />

    const selected = groups.find((group) => group.linkId === selectedId) ?? groups[0]
    if (!selected) {
        return (
            <EmptyState
                icon={<Users aria-hidden />}
                title="연결된 트레이너가 없어요"
                body="참여 코드로 회원 신청을 하고 승인받으면 그 트레이너의 챌린지에 참가할 수 있어요."
            />
        )
    }
    return (
        <>
            {groups.length > 1 && (
                <div role="group" aria-label="트레이너 선택" className="flex flex-wrap gap-2">
                    {groups.map((group) => (
                        <ToggleChip key={group.linkId} pressed={group.linkId === selected.linkId} onClick={() => setSelectedId(group.linkId)}>
                            {group.partnerAlias}
                        </ToggleChip>
                    ))}
                </div>
            )}
            <GroupBoard key={selected.linkId} group={selected} onLinkLost={reload} />
        </>
    )
}

type OpenSheet = { kind: "join" | "edit" | "leave" | "delta" } | { kind: "report"; entry: ChallengeEntry }

function GroupBoard({ group, onLinkLost }: { group: ChallengeGroup; onLinkLost: () => void }) {
    const [board, setBoard] = useState<ChallengeBoard | null>(null)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [attempt, setAttempt] = useState(0)
    const [sheet, setSheet] = useState<OpenSheet | null>(null)
    const [busy, setBusy] = useState(false)
    const [sheetError, setSheetError] = useState<string | null>(null)
    const [deltaConfirmed, setDeltaConfirmed] = useState(false)
    const { linkId, partnerAlias } = group
    const reload = () => setAttempt((n) => n + 1)

    useEffect(() => {
        const controller = new AbortController()
        challengeApi
            .board(linkId, controller.signal)
            .then((next) => {
                setBoard(next)
                setLoadError(null)
            })
            .catch((cause) => {
                if (isCanceledError(cause)) return
                // Access may just have been revoked: drop what is on screen instead of keeping it stale.
                setBoard(null)
                setSheet(null)
                setLoadError(challengeErrorMessage(cause))
            })
        return () => controller.abort()
    }, [linkId, attempt])

    // Coming back to the tab re-checks access, so a revoked group does not stay visible.
    useEffect(() => {
        const onVisible = () => {
            if (document.visibilityState === "visible") setAttempt((n) => n + 1)
        }
        document.addEventListener("visibilitychange", onVisible)
        return () => document.removeEventListener("visibilitychange", onVisible)
    }, [])

    const open = (next: OpenSheet) => {
        setSheetError(null)
        setDeltaConfirmed(false)
        setSheet(next)
    }

    const run = async (action: () => Promise<void>, done: string) => {
        if (busy) return
        setBusy(true)
        setSheetError(null)
        try {
            await action()
            setSheet(null)
            toast.success(done)
            reload()
        } catch (cause) {
            setSheetError(challengeErrorMessage(cause))
        } finally {
            setBusy(false)
        }
    }

    if (loadError) {
        return (
            <LoadError
                message={loadError}
                onRetry={() => {
                    setLoadError(null)
                    onLinkLost()
                    reload()
                }}
            />
        )
    }
    if (!board) return <LoadingRows />

    const { me, delta } = board
    const kind = sheet?.kind
    return (
        <>
            {me ? (
                <>
                    <MyProgress me={me} board={board} onEdit={() => open({ kind: "edit" })} />
                    <RankingSection board={board} onReport={(entry) => open({ kind: "report", entry })} />
                    {delta && (
                        <DeltaSection
                            delta={delta}
                            isPublic={me.visibility === "GROUP"}
                            onShare={() => open({ kind: "delta" })}
                            onStop={() => run(() => challengeApi.stopDelta(linkId), "변화량 공유를 중지했어요.")}
                        />
                    )}
                    {sheetError && !sheet && <Notice tone="danger">{sheetError}</Notice>}
                    <div className="flex flex-wrap justify-between gap-2 border-t border-hairline pt-4">
                        <Button variant="ghost" icon={<RefreshCw className="size-4" aria-hidden />} onClick={reload}>
                            새로고침
                        </Button>
                        <Button variant="danger-ghost" onClick={() => open({ kind: "leave" })}>
                            참가 취소
                        </Button>
                    </div>
                </>
            ) : (
                <EmptyState
                    icon={<Users aria-hidden />}
                    title={`${partnerAlias} 트레이너의 챌린지`}
                    body="직접 참가해야 시작돼요. 별칭과 공개 범위는 내가 정해요."
                    action={
                        <Button variant="primary" onClick={() => open({ kind: "join" })}>
                            참가 내용 확인하기
                        </Button>
                    }
                />
            )}

            <Sheet
                open={kind === "join" || kind === "edit"}
                onClose={() => setSheet(null)}
                title={kind === "edit" ? "참가 정보 바꾸기" : "챌린지 참가하기"}
                description={`${partnerAlias} 트레이너`}
            >
                {(kind === "join" || kind === "edit") && (
                    <ProfileForm
                        mode={kind}
                        groupName={partnerAlias}
                        initial={kind === "edit" && me ? profileFrom(me) : EMPTY_PROFILE}
                        busy={busy}
                        serverError={sheetError}
                        onSubmit={(profile) =>
                            kind === "join"
                                ? run(() => challengeApi.join(linkId, profile), "챌린지에 참가했어요.")
                                : run(() => challengeApi.update(linkId, profile), "참가 정보를 바꿨어요.")
                        }
                    />
                )}
            </Sheet>

            <ConfirmSheet
                open={kind === "leave"}
                title="챌린지 참가를 취소할까요?"
                action="참가 취소하기"
                danger
                busy={busy}
                error={sheetError}
                onClose={() => setSheet(null)}
                onConfirm={() => run(() => challengeApi.leave(linkId), "챌린지 참가를 취소했어요.")}
            >
                <p>순위에서 바로 빠지고 별칭, 소개, 목표, 변화량 공유가 지워져요. 내 운동 기록은 그대로 남아요.</p>
            </ConfirmSheet>

            <ConfirmSheet
                open={sheet?.kind === "report"}
                title={sheet?.kind === "report" ? `${sheet.entry.alias} 님을 신고할까요?` : "신고할까요?"}
                action="신고하기"
                danger
                busy={busy}
                error={sheetError}
                onClose={() => setSheet(null)}
                onConfirm={() => {
                    if (sheet?.kind !== "report") return
                    const { entryId } = sheet.entry
                    void run(() => challengeApi.report(linkId, entryId), "신고했어요. 내 화면에서는 바로 가려져요.")
                }}
            >
                <p>별칭과 소개가 내 화면에서 바로 가려져요. 신고한 사람은 상대에게 알리지 않아요.</p>
            </ConfirmSheet>

            <ConfirmSheet
                open={kind === "delta"}
                title="변화량을 공유할까요?"
                action="동의하고 공유하기"
                disabled={!deltaConfirmed}
                busy={busy}
                error={sheetError}
                onClose={() => setSheet(null)}
                onConfirm={() => run(() => challengeApi.shareDelta(linkId), "변화량을 공유했어요.")}
            >
                {me && delta && <DeltaNotice groupName={partnerAlias} me={me} delta={delta} />}
                <label className="mt-4 flex min-h-11 items-start gap-3 py-2 text-body-sm text-ink">
                    <input
                        type="checkbox"
                        className="mt-0.5 size-5 shrink-0 accent-brand"
                        checked={deltaConfirmed}
                        onChange={(event) => setDeltaConfirmed(event.target.checked)}
                    />
                    민감정보인 점수 변화량을 위 회원들에게 제공하는 데 동의해요. (선택)
                </label>
            </ConfirmSheet>
        </>
    )
}

type ConfirmSheetProps = {
    open: boolean
    title: string
    action: string
    danger?: boolean
    disabled?: boolean
    busy: boolean
    error: string | null
    onClose: () => void
    onConfirm: () => void
    children: ReactNode
}

function ConfirmSheet({ open, title, action, danger, disabled, busy, error, onClose, onConfirm, children }: ConfirmSheetProps) {
    return (
        <Sheet
            open={open}
            onClose={onClose}
            title={title}
            footer={
                <div className="grid grid-cols-2 gap-2">
                    <Button onClick={onClose}>닫기</Button>
                    <Button variant={danger ? "danger" : "primary"} disabled={disabled} loading={busy} onClick={onConfirm}>
                        {action}
                    </Button>
                </div>
            }
        >
            {open && (
                <div className="flex flex-col gap-3 text-body-sm text-ink-2">
                    <div>{children}</div>
                    {error && <Notice tone="danger">{error}</Notice>}
                </div>
            )}
        </Sheet>
    )
}
