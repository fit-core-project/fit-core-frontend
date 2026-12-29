"use client"

import { useState } from "react"
import ConsentFields, { NO_CONSENT, focusMissingConsent, isConsentComplete } from "@/app/login/ConsentFields"
import { Button, Notice } from "@/components/ui"
import type { AgreementNotice } from "@/store/agreementStore"

const NOTICES: Record<AgreementNotice, { title: string; body: string }> = {
    changed: { title: "약관을 다시 확인해 주세요", body: "동의하는 사이에 약관 정보가 바뀌어 저장하지 않았어요. 내용을 확인하고 다시 골라 주세요." },
    unsaved: { title: "동의를 저장하지 못했어요", body: "아직 가입이 끝나지 않았어요. 연결을 확인하고 다시 시도해 주세요." },
}

interface Props {
    /** The server asks for newer texts than this page has. They must be loaded before anyone can agree to them. */
    outdated: boolean
    notice: AgreementNotice | null
    saving: boolean
    onAgree: () => void
    onDecline: () => void
}

/** For an account whose consent is not on the server yet, e.g. through 로그인 with an account that never joined. */
export default function StepConsent({ outdated, notice, saving, onAgree, onDecline }: Props) {
    const [consent, setConsent] = useState(NO_CONSENT)
    const [showError, setShowError] = useState(false)

    return (
        <div className="flex flex-col gap-8">
            <div>
                <h1 className="text-title font-bold text-ink">{outdated ? "약관이 새로 바뀌었어요" : "가입을 마치려면 동의가 필요해요"}</h1>
                <p className="mt-1 text-body-sm text-ink-2">
                    {outdated
                        ? "화면을 새로 불러와 바뀐 내용을 확인한 뒤 동의해 주세요. 계속 이 화면이 보이면 잠시 후 다시 시도해 주세요."
                        : "이 계정은 지금 약관에 동의한 기록이 없어요. 내용을 확인하고 골라 주세요."}
                </p>
            </div>

            {!outdated && (
                <>
                    {notice && (
                        <Notice tone="danger" title={NOTICES[notice].title}>
                            {NOTICES[notice].body}
                        </Notice>
                    )}
                    <ConsentFields value={consent} onChange={setConsent} showError={showError} />
                </>
            )}

            <div className="flex flex-col gap-2">
                {outdated ? (
                    <Button variant="primary" size="lg" block onClick={() => window.location.reload()}>
                        새로 불러오기
                    </Button>
                ) : (
                    <Button
                        variant="primary"
                        size="lg"
                        block
                        loading={saving}
                        onClick={() => {
                            if (isConsentComplete(consent)) return onAgree()
                            setShowError(true)
                            focusMissingConsent(consent)
                        }}
                    >
                        동의하고 계속하기
                    </Button>
                )}
                <Button variant="ghost" size="lg" block disabled={saving} onClick={onDecline}>
                    동의하지 않고 로그아웃
                </Button>
            </div>
        </div>
    )
}
