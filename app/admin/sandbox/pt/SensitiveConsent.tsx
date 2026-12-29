"use client"

import { useState } from "react"
import type { ConsentState } from "@/app/privacy/trainer/privacyApi"
import {
    cardKey,
    consentErrorMessage,
    grantStatus,
    NOTICE_ROWS,
    PURPOSE_LABEL,
    statusLabel,
} from "@/app/privacy/trainer/privacyView"
import { OutcomeNotice, type Outcome } from "@/app/trainer/members/useMembershipAction"
import { ResourceView } from "@/app/trainer/shared"
import { Button, Notice, Surface, Tag } from "@/components/ui"
import type { PtApi } from "./api"
import { useServerState, useSingleFlight } from "./resource"

/**
 * The first of the two consents before anything can be shared. The app asks for it on its own page, but a link there
 * would open the real account, so the same notice from the server is shown and answered here.
 */
export function SensitiveConsent({ api, linkId, onGranted }: { api: PtApi; linkId: string; onGranted: () => void }) {
    const consents = useServerState(linkId, api.consents)
    const { busy, run } = useSingleFlight()
    const [outcome, setOutcome] = useState<Outcome | null>(null)

    const agree = (version: string) =>
        run(async () => {
            setOutcome(null)
            try {
                await api.grantSensitive(version)
                onGranted()
            } catch (cause) {
                setOutcome({ tone: "danger", text: consentErrorMessage(cause) })
                consents.reload()
            }
        })

    return (
        <>
            <OutcomeNotice outcome={outcome} />
            <ResourceView resource={consents} errorTitle="동의 상태를 불러오지 못했어요">
                {(all) => {
                    const state = all.find((item) => item.purpose === "SENSITIVE")
                    const status = state ? grantStatus(state, all) : "closed"
                    if (state && status === "open") {
                        return (
                            <ConsentCard
                                key={cardKey(state, all)}
                                state={state}
                                busy={busy || consents.loading}
                                onAgree={() => void agree(state.version)}
                            />
                        )
                    }
                    if (status === "granted") {
                        return (
                            <Notice title="민감정보 공유에 동의했어요">
                                <Button className="mt-2" onClick={onGranted}>
                                    공유 상태 다시 확인
                                </Button>
                            </Notice>
                        )
                    }
                    return (
                        <Notice title="지금은 기록을 공유할 수 없어요">
                            {status === "blocked"
                                ? "이 테스트 회원에게 트레이너 기능 이용 동의가 없어요. 테스트 상태를 초기화한 뒤 다시 확인해 주세요."
                                : "서버가 지금은 민감정보 공유 동의를 받지 않아요."}
                        </Notice>
                    )
                }}
            </ResourceView>
        </>
    )
}

function ConsentCard({ state, busy, onAgree }: { state: ConsentState; busy: boolean; onAgree: () => void }) {
    const [checked, setChecked] = useState(false)
    return (
        <Surface className="flex flex-col gap-4">
            <p className="flex flex-wrap items-center gap-2">
                <span className="text-body font-bold text-ink">1단계 · {PURPOSE_LABEL.SENSITIVE} 동의</span>
                <Tag>{statusLabel(state)}</Tag>
            </p>
            <p className="text-body-sm text-ink-2">{state.notice.title}</p>
            <dl className="flex flex-col gap-3 text-body-sm">
                {NOTICE_ROWS.map(([field, label]) => (
                    <div key={field}>
                        <dt className="font-bold text-ink">{label}</dt>
                        <dd className="mt-0.5 text-ink-2">{state.notice[field]}</dd>
                    </div>
                ))}
            </dl>
            <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
                <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={checked}
                    disabled={busy}
                    onChange={(event) => setChecked(event.target.checked)}
                />
                위 내용을 확인했고 동의해요. (선택)
            </label>
            <Button variant="primary" size="lg" block disabled={!checked} loading={busy} onClick={onAgree}>
                민감정보 공유에 동의하기
            </Button>
            <p className="text-caption text-ink-2">동의해도 바로 공유되는 기록은 없어요. 다음은 트레이너별 제공 동의예요.</p>
        </Surface>
    )
}
