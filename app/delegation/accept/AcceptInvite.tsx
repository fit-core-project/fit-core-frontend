"use client"

import { useCallback, useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react"
import { Facts } from "@/app/admin/accounts/_components/parts"
import { useRemote } from "@/app/admin/accounts/_lib/accessSession"
import { isOutcomeUnknown, type TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { formatDateTime, type Message } from "@/app/admin/accounts/_lib/trainerAdminModel"
import { CodeForm } from "@/components/mfa/CodeForm"
import { OtpQr } from "@/components/mfa/OtpQr"
import { Button, ButtonLink, EmptyState, Notice, Skeleton, Surface, TextField } from "@/components/ui"
import { useLoginKey } from "@/hooks/useLogin"
import { useStaffWrite } from "@/hooks/useStaffWrite"
import {
    ACCEPT_PATH,
    GRANT_LABEL,
    accessFailureMessage,
    isInviteOver,
    readInviteToken,
    spacedSecret,
    type Activation,
    type Enrollment,
    type GrantType,
    type InvitePreview,
} from "@/lib/api/staff/delegationAccessApi"
import accessApi from "@/lib/api/staff/delegationAccessClient"
import { forgetOwnGrants } from "@/lib/api/staff/ownGrants"
import { staffOptions } from "@/lib/api/staff/staffClient"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import { useAuthStore } from "@/store/authStore"

const subscribeNever = () => () => {}

/**
 * The token lives in this component and nowhere else. It is taken out of the address at once, so it does not stay in the
 * history, and it is not kept over a login: the person opens the link they received again.
 */
export default function AcceptInvite() {
    const isIsolated = useSyncExternalStore(subscribeNever, staffOptions.isIsolated, () => false)
    const isLoading = useAuthStore((state) => state.isLoading)
    const login = useLoginKey()
    /** Undefined until the address has been read. */
    const [token, setToken] = useState<string | null>()
    const [linkBroken, setLinkBroken] = useState(false)
    const [done, setDone] = useState<Activation | null>(null)

    useEffect(() => {
        const takeFromAddress = () => {
            const { hash, pathname, search } = window.location
            if (!hash) return setToken((current) => current ?? null)
            window.history.replaceState(window.history.state, "", `${pathname}${search}`)
            const found = readInviteToken(hash)
            setToken(found)
            setLinkBroken(found === null)
            setDone(null)
        }
        // One tick later the Next.js router watches the history, so it forgets the fragment too and cannot put it back.
        const timer = window.setTimeout(takeFromAddress, 0)
        // The same link opened again in this tab only changes the fragment.
        window.addEventListener("hashchange", takeFromAddress)
        return () => {
            window.clearTimeout(timer)
            window.removeEventListener("hashchange", takeFromAddress)
        }
    }, [])

    if (isLoading || token === undefined) return <Skeleton className="h-40 rounded-panel" />
    if (isIsolated) return <EmptyState title="체험 중에는 초대를 받을 수 없어요" body="체험을 끝내고 실제 계정으로 로그인한 뒤 받은 링크를 다시 여세요." />
    if (done) return <Accepted activation={done} />
    if (!token) return <PasteInvite linkBroken={linkBroken} onFound={setToken} />
    return (
        // Another invite or another account starts from the first step.
        <OpenInvite
            key={`${token}:${login ?? ""}`}
            token={token}
            signedIn={login !== null}
            onDone={(activation) => {
                setToken(null)
                setDone(activation)
            }}
        />
    )
}

function PasteInvite({ linkBroken, onFound }: { linkBroken: boolean; onFound: (token: string) => void }) {
    const [text, setText] = useState("")
    const [error, setError] = useState<string>()

    const submit = (event: FormEvent) => {
        event.preventDefault()
        const token = readInviteToken(text)
        if (token) onFound(token)
        else setError("받은 초대 링크 전체를 그대로 붙여 넣으세요.")
    }

    return (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
            {linkBroken && (
                <Notice tone="danger" title="초대 링크가 온전하지 않아요">
                    <p>링크가 중간에 잘렸을 수 있어요. 받은 메시지에서 전체를 복사해 붙여 넣으세요.</p>
                </Notice>
            )}
            <TextField
                label="초대 링크"
                hint="받은 링크를 다시 열거나 여기에 붙여 넣으세요."
                value={text}
                error={error}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={400}
                onChange={(event) => {
                    setText(event.target.value)
                    setError(undefined)
                }}
            />
            <Button type="submit" variant="primary" size="lg" block>
                초대 열기
            </Button>
        </form>
    )
}

function OpenInvite({ token, signedIn, onDone }: { token: string; signedIn: boolean; onDone: (activation: Activation) => void }) {
    const load = useCallback((signal: AbortSignal) => accessApi.preview(token, signal), [token])
    const { remote, reload } = useRemote(load)
    /** The invite ended while it was open here. */
    const [over, setOver] = useState<Message | null>(null)

    const ended = over ?? (remote.phase === "failed" && isInviteOver(remote.error) ? accessFailureMessage(remote.error) : null)
    if (ended) return <EmptyState title={ended.title} body={ended.body} />

    const preview = remote.phase === "ready" ? remote.data : null
    return (
        <div className="flex flex-col gap-6">
            {remote.phase === "loading" && <Skeleton className="h-24 rounded-panel" />}
            {preview && (
                <Surface tone="sunken">
                    <Facts
                        items={[
                            ["맡을 역할", GRANT_LABEL[preview.grantType]],
                            ["초대받은 이메일", preview.maskedEmail ?? "이메일 비공개"],
                            ["쓸 수 있는 때", `${formatDateTime(preview.expiresAt)}까지`],
                        ]}
                    />
                </Surface>
            )}
            {/* The preview is optional: without it the steps below still work, and the server checks the invite again. */}
            {remote.phase === "failed" && (
                <Notice title="초대 내용을 미리 보지 못했어요">
                    <Button className="mt-2" onClick={reload}>
                        다시 불러오기
                    </Button>
                </Notice>
            )}
            {signedIn ? (
                <Activate token={token} preview={preview} onOver={(error) => setOver(accessFailureMessage(error))} onDone={onDone} />
            ) : (
                <SignInFirst token={token} />
            )}
        </div>
    )
}

function SignInFirst({ token }: { token: string }) {
    return (
        <div className="flex flex-col gap-4">
            <div>
                <h2 className="text-title-sm font-bold text-ink">초대받은 이메일로 로그인하세요</h2>
                <p className="mt-1 text-body-sm text-ink">초대받은 주소를 이메일 로그인 수단으로 인증해야 해요. 소셜로 가입했다면 마이에서 해당 이메일을 추가해 주세요. 초대 링크는 저장하지 않아요. 로그인하거나 가입한 뒤 받은 링크를 다시 열어 주세요.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
                <ButtonLink href={buildLoginUrl(ACCEPT_PATH)} variant="primary" size="lg" className="sm:flex-1">
                    로그인하기
                </ButtonLink>
                {/* A new account needs an invitation. This one counts when signing up with the invited email. */}
                <ButtonLink href={`/invite#code=${token}`} prefetch={false} size="lg" className="sm:flex-1">
                    이메일로 가입하기
                </ButtonLink>
            </div>
        </div>
    )
}

/** Registering can be repeated and uses nothing up, so there is nothing to check first. */
const ENROLL_UNCLEAR: Message = { title: "인증 앱을 준비하지 못했어요", body: "초대는 그대로 남아 있어요. 연결을 확인하고 다시 누르세요." }

type ActivateProps = {
    token: string
    preview: InvitePreview | null
    onOver: (error: TrainerAdminError) => void
    onDone: (activation: Activation) => void
}

function Activate({ token, preview, onOver, onDone }: ActivateProps) {
    const { busy, send } = useStaffWrite()
    /** Holds the authenticator key. Component state only. */
    const [enrollment, setEnrollment] = useState<Enrollment | null>(null)
    const [failure, setFailure] = useState<TrainerAdminError | null>(null)
    /** The answer to a code was lost, so the grant may have started. Registering the app never starts one. */
    const [maybeActive, setMaybeActive] = useState(false)

    const enroll = async () => {
        setFailure(null)
        setMaybeActive(false)
        const sent = await send(() => accessApi.enroll(token))
        if (sent?.ok) setEnrollment(sent.value)
        else if (sent && isInviteOver(sent.error)) onOver(sent.error)
        else if (sent) setFailure(sent.error)
    }

    /** The grant may have started even when the answer is lost, so what the profile remembered is dropped either way. */
    const activate = (code: string) => accessApi.activate(token, code).finally(forgetOwnGrants)

    /** True when it is shown here instead of next to the code. */
    const activationFailed = (error: TrainerAdminError): boolean => {
        if (isInviteOver(error)) {
            onOver(error)
            return true
        }
        // The key is gone on the server, or the invite may already be used: another code cannot help.
        if (error.code !== "MFA_NOT_ENROLLED" && (error.code !== null || !isOutcomeUnknown(error))) return false
        setEnrollment(null)
        setFailure(error)
        setMaybeActive(error.code === null)
        return true
    }

    if (!enrollment) {
        const unclear = failure !== null && failure.code === null && isOutcomeUnknown(failure)
        const message = failure && (unclear && !maybeActive ? ENROLL_UNCLEAR : accessFailureMessage(failure))
        return (
            <Step title="인증 앱을 준비하세요">
                <p className="text-body-sm text-ink">
                    이 권한은 비밀번호 말고도 인증 앱의 숫자가 있어야 쓸 수 있어요. 휴대폰에 Google Authenticator 같은 인증 앱을 먼저 설치하세요.
                </p>
                {message && (
                    <Notice tone="danger" title={message.title}>
                        <p>{message.body}</p>
                        {maybeActive && preview?.grantType === "RESEARCHER" && (
                            <ButtonLink href="/research" className="mt-2">
                                연구 환경에서 확인하기
                            </ButtonLink>
                        )}
                    </Notice>
                )}
                <Button variant="primary" size="lg" block loading={busy} onClick={() => void enroll()}>
                    인증 앱 등록하기
                </Button>
            </Step>
        )
    }

    return (
        <Step title={enrollment.enrolled ? "인증 앱의 숫자를 입력하세요" : "인증 앱에 등록하세요"}>
            {enrollment.enrolled ? (
                <p className="text-body-sm text-ink">이 계정에는 이미 등록한 인증 앱이 있어요. 그 앱에 지금 보이는 숫자를 입력하세요.</p>
            ) : (
                <SetupKey secret={enrollment.secret} otpauthUri={enrollment.otpauthUri} />
            )}
            <CodeForm submitLabel="권한 시작하기" request={activate} onDone={onDone} onFailed={activationFailed} />
        </Step>
    )
}

const Step = ({ title, children }: { title: string; children: ReactNode }) => (
    <section className="flex flex-col gap-4">
        <h2 className="text-title-sm font-bold text-ink">{title}</h2>
        {children}
    </section>
)

/** A phone cannot scan its own screen, so it gets a link that opens the app. A larger screen gets the QR code. */
function SetupKey({ secret, otpauthUri }: { secret: string; otpauthUri: string }) {
    return (
        <div className="flex flex-col gap-4 text-body-sm text-ink">
            <div className="hidden sm:block">
                <p className="mb-2">인증 앱에서 계정 추가를 누르고 QR 코드를 찍으세요.</p>
                <OtpQr otpauthUri={otpauthUri} />
            </div>
            <a
                href={otpauthUri}
                className="inline-flex min-h-14 items-center justify-center rounded-control border border-rail bg-ground px-4 text-body font-bold text-ink sm:hidden"
            >
                이 휴대폰의 인증 앱에서 열기
            </a>
            <div>
                <p>직접 입력하려면 아래 키를 넣고, 종류는 시간 기준으로 고르세요.</p>
                <p translate="no" className="mt-2 rounded-control bg-surface px-4 py-3 font-mono text-body font-bold break-words text-ink select-all">
                    {spacedSecret(secret)}
                </p>
                <p className="mt-2 text-ink-2">이 키는 다른 사람에게 보여 주지 마세요. 복구 코드는 따로 없어요. 인증 앱을 잃어버리면 소유자가 다시 초대해야 해요.</p>
            </div>
        </div>
    )
}

const NEXT_STEP: Record<GrantType, { body: string; href: string; label: string }> = {
    RESEARCHER: { body: "연구 환경에서 주간 집계를 볼 수 있어요.", href: "/research", label: "연구 환경 열기" },
    OPERATOR: { body: "소유자가 맡긴 화면은 관리자 모드에서 열 수 있어요.", href: "/", label: "홈으로 가기" },
}

function Accepted({ activation: { grantType, mfaVerifiedUntil } }: { activation: Activation }) {
    const next = NEXT_STEP[grantType]
    return (
        <div role="status" className="flex flex-col items-start gap-4">
            <div>
                <h2 className="text-title-sm font-bold text-ink">{GRANT_LABEL[grantType]} 권한이 시작됐어요</h2>
                <p className="mt-1 text-body text-ink">{next.body}</p>
                {mfaVerifiedUntil && (
                    <p className="mt-1 text-body-sm text-ink-2">이 로그인에서는 {formatDateTime(mfaVerifiedUntil)}까지 인증 코드를 다시 묻지 않아요.</p>
                )}
            </div>
            <ButtonLink href={next.href} variant="primary" size="lg">
                {next.label}
            </ButtonLink>
        </div>
    )
}
