"use client"

import { useState } from "react"
import { Button, ButtonLink, Notice, Section, Surface } from "@/components/ui"
import type { ShareConsent } from "./sharesApi"

type ConsentFormProps = {
    alias: string
    consent: ShareConsent
    busy: boolean
    onAgree: (noticeVersion: string) => void
}

/** Consent to provide records to this one trainer. Mount it with a key per link and version so the box starts empty. */
export default function ConsentForm({ alias, consent, busy, onAgree }: ConsentFormProps) {
    const [checked, setChecked] = useState(false)

    return (
        <Section title={`${alias} 트레이너에게 기록 제공`}>
            {!consent.sensitiveAllowed && (
                <Notice title="민감정보 처리 동의가 먼저 필요해요">
                    <ButtonLink className="mb-2" href="/privacy/trainer">동의 관리로 이동</ButtonLink>
                    <p>식단과 운동 기록은 건강과 관련될 수 있어, 이 동의와 별도로 민감정보 처리 동의를 받아요.</p>
                </Notice>
            )}
            <Surface>
                <dl className="flex flex-col gap-3 text-body-sm">
                    {consent.notice.map((line) => (
                        <div key={line.title}>
                            <dt className="font-bold text-ink">{line.title}</dt>
                            <dd className="mt-0.5 text-ink-2">{line.text}</dd>
                        </div>
                    ))}
                </dl>
            </Surface>
            <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
                <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={checked}
                    disabled={!consent.sensitiveAllowed || busy}
                    onChange={(event) => setChecked(event.target.checked)}
                />
                위 내용을 확인했고, {alias} 트레이너에게 제공하는 데 동의해요. (선택)
            </label>
            <Button
                variant="primary"
                size="lg"
                block
                disabled={!checked || !consent.sensitiveAllowed}
                loading={busy}
                onClick={() => onAgree(consent.noticeVersion)}
            >
                동의하고 기록 고르기
            </Button>
            <p className="text-caption text-ink-2">동의해도 바로 공유되는 기록은 없어요. 다음 화면에서 하나씩 확인하고 승인해요.</p>
        </Section>
    )
}
