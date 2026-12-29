"use client"

import { useCallback, useEffect, useId, useState, useSyncExternalStore } from "react"
import { Button, ButtonLink, Notice, Section, Skeleton, Surface, Tag } from "@/components/ui"
import { useSignedIn } from "@/hooks/useLogin"
import { type Outcome, OutcomeNotice } from "../members/useMembershipAction"
import { readRequestAccountId, subscribeAccount } from "../session"
import { useLiveRead } from "../weight/useLiveRead"
import { useOneAtATime } from "../weight/useOneAtATime"
import { classifyWeightError, isDenied, isUnanswered, weightErrorText } from "../weight/weightModel"
import assistantSharingApi, { type AssistantChoices, type AssistantSharing as Sharing } from "./assistantSharingApi"
import { whenNextExpires } from "./ReceivedShares"
import type { TrainerLink } from "./sharesApi"
import { instantDayText } from "./shareText"

const OFF: AssistantChoices = { bodyTrend: false, nutritionTargets: false }

/** What the member agrees to. ASSISTANT_SHARING_VERSION names this wording, so keep both in step. */
const ITEMS = [
    {
        key: "bodyTrend",
        title: "최근 90일 몸 변화 보여주기",
        detail: "측정일과 체중, 골격근, 체지방률의 변화만 보여요. 건강과 관련된 정보예요. 사진 원본과 메모는 보이지 않아요.",
    },
    {
        key: "nutritionTargets",
        title: "하루 칼로리·단백질 목표 보여주기",
        detail: "지금 정해 둔 하루 목표만 보여요. 지난 기록이나 실제 칼로리 적자는 들어 있지 않아요. 먹은 내용은 따로 공유한 식단만 보여요.",
    },
] as const satisfies readonly { key: keyof AssistantChoices; title: string; detail: string }[]

interface Seen {
    answer: Sharing
    /** What counts as on. Past its end nothing does, whatever the answer says. */
    on: AssistantChoices
    seenAt: number
}

function seen(answer: Sharing): Seen {
    const seenAt = Date.now()
    const live = answer.expiresAt !== null && Date.parse(answer.expiresAt) > seenAt
    return { answer, on: live ? { bodyTrend: answer.bodyTrend, nutritionTargets: answer.nutritionTargets } : OFF, seenAt }
}

const ALL_OFF = "모두 껐어요. 이제 코치 AI 비서로 새로 조회할 수 없어요. 기록 공유는 그대로예요."

const anyOn = (choices: AssistantChoices) => choices.bodyTrend || choices.nutritionTargets

/** Whether the answer is what was asked for. An expired "on" is not on, but it is not a confirmed "off" either. */
const isDone = ({ answer, on }: Seen, asked: AssistantChoices) => ITEMS.every(({ key }) => (asked[key] ? on[key] : !answer[key]))

/**
 * The member's two optional choices for one trainer's coach assistant. Not part of MemberShares: it has to stay reachable
 * when the shared records cannot be read. Shows nothing once the next request would be sent as someone else.
 * `onBusy` says when a choice is on its way to the server.
 */
export default function AssistantSharing({ link, onBusy }: { link: TrainerLink; onBusy: (busy: boolean) => void }) {
    const signedIn = useSignedIn()
    const requestAccountId = useSyncExternalStore(subscribeAccount, readRequestAccountId, () => null)
    if (!signedIn || signedIn.demo || signedIn.accountId !== requestAccountId) return null
    return <LinkSharing key={`${signedIn.accountId}:${link.linkId}`} accountId={signedIn.accountId} link={link} onBusy={onBusy} />
}

type LinkSharingProps = { accountId: string; link: TrainerLink; onBusy: (busy: boolean) => void }

function LinkSharing({ accountId, link: { linkId, partnerAlias: alias }, onBusy }: LinkSharingProps) {
    const load = useCallback(async () => seen(await assistantSharingApi.read(accountId, linkId)), [accountId, linkId])
    const { status, data, error, reload, refresh, apply } = useLiveRead(load)
    const { busy, run } = useOneAtATime()
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const [refused, setRefused] = useState(false)
    const [answered, setAnswered] = useState(0)
    /** 409: nothing can be on without the consent to sensitive data. */
    const needsConsent = refused || error === "conflict"

    const write = (job: () => Promise<void>) =>
        void run(async () => {
            setOutcome(null)
            setRefused(false)
            onBusy(true)
            try {
                await job()
            } finally {
                onBusy(false)
            }
        })

    /** Every answered write starts the form over: a box must not stay ticked when the server kept something else. */
    const show = (saved: Seen) => {
        apply(() => saved)
        setAnswered((n) => n + 1)
    }

    // At the end everything goes off at once, and only then the server is asked. An answer that still says "on" is asked
    // for again without taking the screen away.
    useEffect(() => {
        if (!data || !anyOn(data.answer) || data.answer.expiresAt === null) return
        return whenNextExpires([{ expiresAt: data.answer.expiresAt }], data.seenAt, () => {
            if (!anyOn(data.on)) return refresh()
            setOutcome(null)
            reload()
        })
    }, [data, refresh, reload])

    const save = (choices: AssistantChoices) =>
        write(async () => {
            try {
                const saved = seen(await assistantSharingApi.save(accountId, linkId, choices))
                show(saved)
                setOutcome(
                    !isDone(saved, choices)
                        ? { tone: "danger", text: "선택한 대로 저장되지 않았어요. 아래에서 지금 상태를 확인해 주세요." }
                        : anyOn(saved.on) && saved.answer.expiresAt !== null
                          ? { tone: "info", text: `저장했어요. 켠 항목은 ${instantDayText(saved.answer.expiresAt)}까지 볼 수 있어요.` }
                          : { tone: "info", text: ALL_OFF },
                )
            } catch (cause) {
                const kind = classifyWeightError(cause)
                const consentMissing = kind === "conflict" && anyOn(choices)
                setRefused(consentMissing)
                setOutcome({
                    tone: "danger",
                    text: isUnanswered(kind)
                        ? "저장됐는지 확인하지 못했어요. 이미 반영됐을 수 있으니 아래에서 지금 상태를 확인해 주세요."
                        : `저장하지 못했어요. ${
                              consentMissing
                                  ? "아래 동의를 먼저 확인해 주세요."
                                  : isDenied(kind)
                                    ? "연결이 끝났거나 지금은 쓸 수 없는 기능이에요."
                                    : weightErrorText(kind)
                          }`,
                })
                reload()
            }
        })

    /** One tap. It works from any state, also when the state could not be read, and never sends an unsaved choice. */
    const stop = () =>
        write(async () => {
            try {
                const saved = seen(await assistantSharingApi.save(accountId, linkId, OFF))
                show(saved)
                setOutcome(
                    isDone(saved, OFF)
                        ? { tone: "info", text: ALL_OFF }
                        : { tone: "danger", text: "아직 켜져 있는 항목이 있어요. 다시 꺼 주세요." },
                )
            } catch {
                setOutcome({ tone: "danger", text: "꺼졌는지 확인하지 못했어요. 아직 트레이너에게 보일 수 있어요. 잠시 뒤 다시 꺼 주세요." })
                reload()
            }
        })

    const stopButton = (
        <Button block variant="danger-ghost" disabled={busy} onClick={stop}>
            코치 AI 비서 공유 모두 끄기
        </Button>
    )

    return (
        <Section title="코치 AI 비서에 보여줄 정보 (선택)">
            <p className="text-body-sm break-words text-ink-2">
                {alias} 트레이너가 코치 AI 비서로 확인할 수 있는 정보예요. 처음에는 모두 꺼져 있고, 하나만 켜도 돼요. 기록 공유에는 들어 있지 않아 따로 골라요.
                여기서 꺼도 기록 공유는 그대로지만, 이 트레이너에 대한 동의를 전체 철회하면 여기서 켠 항목도 함께 꺼져요.
            </p>
            <OutcomeNotice outcome={outcome} />
            {needsConsent && (
                <Notice title="민감정보 처리 동의와 최신 안내를 확인해 주세요">
                    <p>몸 변화와 영양 목표는 건강과 관련될 수 있어 이 동의가 있어야 켤 수 있어요. 이미 동의했다면 새로고침하고 바뀐 안내를 확인해 주세요.</p>
                    <ButtonLink className="mt-2" href="/privacy/trainer">
                        동의 관리로 이동
                    </ButtonLink>
                </Notice>
            )}
            {status === "loading" ? (
                <Skeleton className="h-60 rounded-panel" />
            ) : status !== "ready" ? (
                <Surface className="flex flex-col gap-4">
                    {error !== "conflict" && (
                        <Notice title="지금은 고를 수 없어요">
                            <p>켜져 있는지 확인하지 못했어요. 확인되기 전에는 켤 수 없어요. 켜 둔 적이 있으면 아래에서 바로 끌 수 있어요.</p>
                            <Button className="mt-2" disabled={busy} onClick={reload}>
                                코치 AI 비서 상태 다시 확인
                            </Button>
                        </Notice>
                    )}
                    <ChoiceList choices={OFF} saved={null} disabled />
                    {stopButton}
                </Surface>
            ) : (
                <Surface className="flex flex-col gap-4">
                    {anyOn(data.answer) && !anyOn(data.on) && <Notice>30일이 지나 꺼졌어요. 계속 보여주려면 다시 켜고 저장해 주세요.</Notice>}
                    {/* What is ticked but not saved belongs to the state it was ticked on. */}
                    <ChoiceForm key={`${answered}:${data.on.bodyTrend}:${data.on.nutritionTargets}`} alias={alias} saved={data.on} busy={busy} onSave={save} />
                    {anyOn(data.on) && data.answer.expiresAt !== null && (
                        <p className="text-caption text-ink-2 tabular-nums">지금 켜진 항목은 {instantDayText(data.answer.expiresAt)}까지 볼 수 있어요.</p>
                    )}
                    {anyOn(data.answer) && stopButton}
                </Surface>
            )}
        </Section>
    )
}

type ChoiceFormProps = {
    alias: string
    saved: AssistantChoices
    busy: boolean
    onSave: (choices: AssistantChoices) => void
}

/** Ticking a box sends nothing. Mount it with a key per saved state, so it always starts from what is saved. */
function ChoiceForm({ alias, saved, busy, onSave }: ChoiceFormProps) {
    const [choices, setChoices] = useState(saved)
    const changed = ITEMS.some(({ key }) => choices[key] !== saved[key])

    return (
        <>
            <ChoiceList choices={choices} saved={saved} disabled={busy} onChange={(key, on) => setChoices((current) => ({ ...current, [key]: on }))} />
            <p className="text-caption break-words text-ink-2">
                저장하면 그때부터 30일 동안, 켜 둔 항목을 {alias} 트레이너가 볼 수 있어요. 이미 켜져 있던 항목의 기간도 새로 시작돼요. 끄고 저장한 항목은
                바로 조회가 중단돼요.
            </p>
            {changed && (
                <p role="status" className="text-body-sm font-medium text-ink">
                    아직 저장하지 않았어요.
                </p>
            )}
            <Button variant="primary" size="lg" block disabled={!changed} loading={busy} onClick={() => onSave(choices)}>
                코치 AI 비서 선택 저장하기
            </Button>
        </>
    )
}

type ChoiceListProps = {
    choices: AssistantChoices
    /** null: not known. */
    saved: AssistantChoices | null
    disabled: boolean
    onChange?: (key: keyof AssistantChoices, on: boolean) => void
}

function ChoiceList({ choices, saved, disabled, onChange }: ChoiceListProps) {
    const id = useId()
    return (
        <ul className="flex flex-col divide-y divide-hairline">
            {ITEMS.map(({ key, title, detail }) => (
                <li key={key} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-3">
                        <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-body font-bold text-ink">
                            <input
                                type="checkbox"
                                className="size-5 shrink-0 accent-brand"
                                checked={choices[key]}
                                disabled={disabled}
                                aria-describedby={`${id}-${key}`}
                                onChange={(event) => onChange?.(key, event.target.checked)}
                            />
                            <span className="min-w-0 break-words">{title}</span>
                        </label>
                        <Tag className="shrink-0">{saved === null ? "확인 안 됨" : saved[key] ? "켜짐" : "꺼짐"}</Tag>
                    </div>
                    <p id={`${id}-${key}`} className="pl-8 text-body-sm text-ink-2">
                        {detail}
                    </p>
                </li>
            ))}
        </ul>
    )
}
