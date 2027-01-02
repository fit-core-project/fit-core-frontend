"use client"

import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { Button, ButtonLink, EmptyState, Notice, Skeleton, ToggleChip } from "@/components/ui"
import { useLoginKey } from "@/hooks/useLogin"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { isDemoMode } from "@/utils/demoMode"
import { SignInAgain } from "../members/SignInAgain"
import { ScreenHeader } from "../ScreenHeader"
import { TRAINER_HOME, TrainerTabs } from "../TrainerTabs"
import { requestedCareLink, careHref } from "@/lib/careNavigation"
import { memberWeightHref, WEIGHT_PATH } from "../weight/weightModel"
import AssistantSharing from "./AssistantSharing"
import MemberShares from "./MemberShares"
import ReceivedShares from "./ReceivedShares"
import { sharesApi, type TrainerLink, type TrainerMe } from "./sharesApi"
import { shareErrorText } from "./shareText"

const subscribeNever = () => () => {}

export default function SharesClient() {
    const login = useLoginKey()
    // Token and demo flag live in localStorage, so the first render must match the server's.
    const mounted = useSyncExternalStore(subscribeNever, () => true, () => false)

    return (
        <main className="page-width page-body">
            <ScreenHeader title="트레이너와 기록 공유" back={TRAINER_HOME} body="처음에는 아무 기록도 공유하지 않아요. 직접 고른 항목만 보여요." />
            <div className="page-stack max-w-3xl">
                {!mounted ? (
                    <Skeleton className="h-40 rounded-panel" />
                ) : !login ? (
                    <EmptyState
                        title="로그인이 필요해요"
                        action={<ButtonLink href={buildLoginUrl("/trainer/shares")}>로그인하기</ButtonLink>}
                    />
                ) : isDemoMode() ? (
                    <SignInAgain returnPath="/trainer/shares" />
                ) : (
                    // A different account starts from a clean screen.
                    <AccountShares key={login} />
                )}
            </div>
        </main>
    )
}

/**
 * Withdrawing the whole consent for a trainer also ends the coach assistant's options, but not the other way round.
 * Mounting the options again drops what was read or ticked before, together with answers still on their way.
 */
function MemberSharing({ link }: { link: TrainerLink }) {
    const [reads, setReads] = useState(0)
    const [assistantBusy, setAssistantBusy] = useState(false)
    const onAssistantStale = useCallback(() => setReads((n) => n + 1), [])
    return (
        <>
            <MemberShares link={link} assistantBusy={assistantBusy} onAssistantStale={onAssistantStale} />
            <AssistantSharing key={reads} link={link} onBusy={setAssistantBusy} />
        </>
    )
}

type Account = { role: TrainerMe["role"]; links: TrainerLink[] }

function AccountShares() {
    // Kept while the role is asked again, so that the menu does not come and go each time the tab gets the focus.
    const [trainer, setTrainer] = useState(false)
    return (
        <>
            {trainer && <TrainerTabs current="shares" />}
            <LinkedShares onTrainer={setTrainer} />
        </>
    )
}

/** `onTrainer` must be stable. It hears what the server says about the role, each time it is asked. */
function LinkedShares({ onTrainer }: { onTrainer: (trainer: boolean) => void }) {
    const [account, setAccount] = useState<Account | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [attempt, setAttempt] = useState(0)
    const [picked, setLinkId] = useState<string | null>(null)
    const [initial] = useState(requestedCareLink)

    // Unmount the selected member, including open sheets and pending detail requests,
    // before trusting the role and link again. Keep only the in-memory selection.
    useEffect(() => {
        const reset = () => {
            setAccount(null)
            setError(null)
            setAttempt((n) => n + 1)
        }
        const restored = (event: PageTransitionEvent) => {
            if (event.persisted) reset()
        }
        document.addEventListener("visibilitychange", reset)
        window.addEventListener("focus", reset)
        window.addEventListener("pageshow", restored)
        return () => {
            document.removeEventListener("visibilitychange", reset)
            window.removeEventListener("focus", reset)
            window.removeEventListener("pageshow", restored)
        }
    }, [])

    useEffect(() => {
        if (document.hidden) return
        let cancelled = false
        sharesApi
            .actingMe()
            .then(async ({ role }) => ({ role, links: cancelled || role === "ADMIN" ? [] : await sharesApi.links() }))
            .then((loaded) => {
                if (cancelled) return
                onTrainer(loaded.role === "TRAINER")
                setAccount(loaded)
                setError(null)
            })
            .catch((cause) => {
                if (!cancelled) setError(shareErrorText(cause))
            })
        return () => {
            cancelled = true
        }
    }, [attempt, onTrainer])

    if (error) {
        return (
            <Notice tone="danger" title="연결을 불러오지 못했어요">
                <p>{error}</p>
                <Button
                    className="mt-2"
                    onClick={() => {
                        setError(null)
                        setAccount(null)
                        setAttempt((n) => n + 1)
                    }}
                >
                    다시 불러오기
                </Button>
            </Notice>
        )
    }
    if (!account) return <Skeleton className="h-40 rounded-panel" />
    if (account.role !== "MEMBER" && account.role !== "TRAINER") {
        return <EmptyState title="이 계정으로는 볼 수 없어요" body="공유한 회원과 그 트레이너만 볼 수 있어요." />
    }

    const isTrainer = account.role === "TRAINER"
    const linkId = picked ?? (isTrainer ? initial : null)
    const link = account.links.find((item) => item.linkId === linkId)
    if (account.links.length === 0) {
        return isTrainer ? (
            <EmptyState title="연결된 회원이 없어요" body="회원 신청을 승인하면 여기에 보여요." />
        ) : (
            <EmptyState title="연결된 트레이너가 없어요" body="회원 신청이 승인된 뒤 공유할 기록을 따로 고를 수 있어요." />
        )
    }
    return (
        <>
            {isTrainer && link && (
                <ButtonLink href={careHref(link.linkId)} variant="ghost">회원 기록으로 돌아가기</ButtonLink>
            )}
            <div className="flex flex-wrap gap-2" role="group" aria-label={isTrainer ? "회원 고르기" : "트레이너 고르기"}>
                {account.links.map((item) => (
                    <ToggleChip key={item.linkId} pressed={item.linkId === linkId} onClick={() => setLinkId(item.linkId)}>
                        {item.partnerAlias}
                    </ToggleChip>
                ))}
            </div>
            {!link ? (
                <p className="text-body-sm text-ink-2">
                    {isTrainer ? "기록을 볼 회원을 고르세요." : "기록을 공유할 트레이너를 고르세요."}
                </p>
            ) : isTrainer ? (
                <ReceivedShares key={link.linkId} link={link} />
            ) : (
                <MemberSharing key={link.linkId} link={link} />
            )}
            <div className="border-t border-hairline pt-5">
                <p className="text-body-sm text-ink-2">
                    {isTrainer ? "무게 처방과 실제 무게 기록은 따로 볼 수 있어요." : "추천 무게와 실제 무게 기록은 따로 골라 공유해요. 처음에는 꺼져 있어요."}
                </p>
                <ButtonLink href={isTrainer && link ? memberWeightHref(link.linkId) : WEIGHT_PATH} className="mt-2">
                    {isTrainer ? "회원별 무게 처방" : "무게 공유 관리하기"}
                </ButtonLink>
            </div>
        </>
    )
}
