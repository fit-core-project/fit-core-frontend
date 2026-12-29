import Link from "next/link"

export interface RequiredConsent {
    terms: boolean
    privacy: boolean
}

export const NO_CONSENT: RequiredConsent = { terms: false, privacy: false }

const ITEMS = [
    { key: "terms", label: "이용약관에 동의해요", href: "/terms", document: "이용약관" },
    { key: "privacy", label: "개인정보 수집·이용에 동의해요", href: "/privacy", document: "개인정보 처리방침" },
] as const

const inputId = (key: keyof RequiredConsent) => `signup-consent-${key}`

export const isConsentComplete = (value: RequiredConsent) => ITEMS.every(({ key }) => value[key])

/** Moves to the first box still open, so the reason a button did nothing is where the focus is. */
export function focusMissingConsent(value: RequiredConsent): void {
    const missing = ITEMS.find(({ key }) => !value[key])
    if (missing) document.getElementById(inputId(missing.key))?.focus()
}

interface Props {
    value: RequiredConsent
    onChange: (value: RequiredConsent) => void
    showError: boolean
}

/** Nothing starts ticked. The optional choices are only named here: they stay off and are asked on their own screens. */
export default function ConsentFields({ value, onChange, showError }: Props) {
    const error = showError && !isConsentComplete(value)

    return (
        <fieldset className="flex flex-col gap-1 rounded-panel border border-hairline px-4 py-3" aria-describedby={error ? "signup-consent-error" : undefined}>
            <legend className="sr-only">가입에 필요한 동의</legend>
            <label className="flex min-h-11 items-center gap-3 border-b border-hairline text-body-sm font-bold text-ink">
                <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-brand"
                    checked={isConsentComplete(value)}
                    onChange={(event) => onChange({ terms: event.target.checked, privacy: event.target.checked })}
                />
                필수 항목 모두 동의
            </label>
            {ITEMS.map(({ key, label, href, document }) => (
                <div key={key} className="flex min-h-11 items-center gap-2">
                    <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-body-sm text-ink">
                        <input
                            id={inputId(key)}
                            type="checkbox"
                            className="size-5 shrink-0 accent-brand"
                            checked={value[key]}
                            aria-invalid={(error && !value[key]) || undefined}
                            onChange={(event) => onChange({ ...value, [key]: event.target.checked })}
                        />
                        <span>
                            <span className="text-ink-2">(필수)</span> {label}
                        </span>
                    </label>
                    {/* A new tab keeps the ticks and the page to return to. */}
                    <Link
                        href={href}
                        target="_blank"
                        rel="noopener"
                        aria-label={`${document} 보기 (새 창)`}
                        className="inline-flex min-h-11 shrink-0 items-center px-1 text-body-sm font-bold text-ink underline underline-offset-2"
                    >
                        보기
                    </Link>
                </div>
            ))}
            {error && (
                <p id="signup-consent-error" role="alert" className="text-caption text-danger-ink">
                    필수 항목에 모두 동의해야 가입할 수 있어요.
                </p>
            )}
            <p className="text-caption text-ink-2">
                소셜 계정의 이메일·이름·프로필 사진은 로그인과 계정 관리에, 직접 입력한 운동·식단·몸 상태 기록은 서비스 제공에 써요.
            </p>
            <p className="text-caption text-ink-2">
                AI 품질 개선 참여와 트레이너 공유는 선택이고 꺼진 채로 시작해요. 동의하지 않아도 가입할 수 있어요.
            </p>
        </fieldset>
    )
}
