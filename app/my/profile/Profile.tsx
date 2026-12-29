"use client"
import React, { useEffect, useRef, useState } from "react"
import Image from "next/image"
import { UserResponse } from "@/types/project"
import { Edit3, User } from "lucide-react"
import RoleMenu from "@/app/components/RoleMenu"
import SocialButton from "@/app/components/SocialButton"
import OwnerLinkBoundary from "./ownerLink/OwnerLinkBoundary"
import profileApiClient from "@/lib/api/profile/profileApiClient"
import { isAuthExpiredError } from "@/lib/axios/requestPolicy"
import { getBackendBaseUrl } from "@/utils/backendBaseUrl"
import { isDemoMode } from "@/utils/demoMode"
import { rememberOAuthIntent } from "@/utils/oauthIntent"
import { toast } from "sonner"
import { Button, Section, Sheet, Skeleton } from "@/components/ui"

interface ProfileProps {
    profile: UserResponse | null
    logout: () => void
    onEdit: () => void
}

export default function Profile({ profile, logout, onEdit }: ProfileProps) {
    const [isImageModalOpen, setIsImageModalOpen] = useState(false)
    const [isNickName, setIsNickname] = useState(false)

    const toggleImageModal = () => {
        setIsImageModalOpen(!isImageModalOpen)
    }

    // The ref stops a second tap that comes before React has drawn the disabled buttons.
    const linkingRef = useRef(false)
    const leftRef = useRef(false)
    const [isLinking, setIsLinking] = useState(false)

    const setLinking = (linking: boolean) => {
        linkingRef.current = linking
        setIsLinking(linking)
    }

    useEffect(() => {
        leftRef.current = false
        // Coming back from the provider can restore this page as it was left, with the buttons still locked.
        const unlock = (event: PageTransitionEvent) => {
            if (!event.persisted) return
            linkingRef.current = false
            setIsLinking(false)
        }
        window.addEventListener("pageshow", unlock)
        return () => {
            leftRef.current = true
            window.removeEventListener("pageshow", unlock)
        }
    }, [])

    const handleSocialLink = async (provider: string) => {
        if (linkingRef.current) return
        if (isDemoMode()) {
            toast.error("테스트 모드에서는 계정을 연결할 수 없어요")
            return
        }
        setLinking(true)
        try {
            if (!rememberOAuthIntent("link")) throw new Error("[Profile] link attempt could not be stored")
            await profileApiClient.setLinkMode()
            // Left the profile or logged out while waiting: do not pull the user to the provider.
            if (leftRef.current) return
            // Stays locked on success until the browser has left this page.
            window.location.href = `${getBackendBaseUrl()}/oauth2/authorization/${provider}`
        } catch (error) {
            setLinking(false)
            // An expired login already has its own message and redirect.
            if (isAuthExpiredError(error)) return
            toast.error("계정 연결을 시작하지 못했어요", { description: "잠시 후 다시 눌러 주세요.", id: "social-link" })
        }
    }

    if (!profile) {
        return (
            <div className="flex flex-col items-center gap-3 py-6" aria-busy="true">
                <Skeleton className="size-24 rounded-full" />
                <Skeleton className="h-7 w-32" />
                <Skeleton className="h-5 w-48" />
                <Skeleton className="mt-6 h-11 w-full" />
            </div>
        )
    }

    const hasImage = Boolean(profile.profileImageUrl)

    return (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 min-[1080px]:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-5 rounded-panel bg-surface p-5 sm:p-7">
                <div className="flex flex-col items-center text-center">
                    {hasImage ? (
                        <button
                            type="button"
                            onClick={toggleImageModal}
                            aria-label="프로필 사진 크게 보기"
                            className="flex size-24 items-center justify-center overflow-hidden rounded-full bg-ground"
                        >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={profile.profileImageUrl ?? undefined} alt="" className="size-full object-cover" />
                        </button>
                    ) : (
                        <div className="flex size-24 items-center justify-center rounded-full bg-ground">
                            <User className="size-12 text-brand" aria-hidden />
                        </div>
                    )}
                    <button
                        type="button"
                        className="mt-4 min-h-11 max-w-full rounded-control px-2 text-title font-bold text-ink hover:bg-surface"
                        aria-label={
                            isNickName ? `${profile.name}, 눌러서 닉네임 보기` : `${profile.nickname ?? "닉네임 없음"}, 눌러서 이름 보기`
                        }
                        onClick={() => {
                            if (!profile.nickname) {
                                toast.error("프로필 수정에서 닉네임을 먼저 정해 주세요.")
                                return
                            }

                            setIsNickname(!isNickName)
                        }}
                    >
                        {isNickName ? profile?.name : profile.nickname}
                    </button>
                    <p className="max-w-full [overflow-wrap:anywhere] text-body-sm text-ink-2">{profile?.email}</p>
                </div>

                <Button variant="secondary" block icon={<Edit3 className="size-4" aria-hidden />} onClick={onEdit}>
                    프로필 수정하기
                </Button>
            </div>
            <div className="flex min-w-0 flex-col gap-6">
                <RoleMenu />
                <Section title="소셜 계정 연동">
                    <OwnerLinkBoundary>
                        {({ ownerProviders, busy, startOwnerLink }) => (
                            <div className="flex flex-col gap-2" aria-busy={isLinking || busy}>
                                {ownerProviders.length === 0 && (
                                    <p className="text-body-sm text-ink-2">
                                        연결할 서비스에 직접 로그인해 본인 확인을 해야 해요. 기존 계정의 기록은 자동으로 합쳐지지 않아요.
                                    </p>
                                )}
                                {(["kakao", "naver", "google"] as const).map((provider) => {
                                    const linked = profile.linkedProviders?.includes(provider) ?? false
                                    return (
                                        <SocialButton
                                            key={provider}
                                            provider={provider}
                                            imageSrc={`/images/${provider}.png`}
                                            disabled={isLinking || busy}
                                            isLinked={linked}
                                            isConnect={!linked}
                                            onClick={() => {
                                                if (linked || busy || linkingRef.current) return
                                                if (provider !== "kakao" && ownerProviders.includes(provider)) {
                                                    return startOwnerLink(provider)
                                                }
                                                return handleSocialLink(provider)
                                            }}
                                        />
                                    )
                                })}
                            </div>
                        )}
                    </OwnerLinkBoundary>
                </Section>

                <div className="flex flex-col gap-2 border-t border-hairline pt-6">
                    <button
                        type="button"
                        onClick={logout}
                        className="inline-flex min-h-11 w-full items-center justify-center rounded-control text-body-sm font-bold text-danger-ink transition-colors hover:bg-danger-bg"
                    >
                        로그아웃
                    </button>
                </div>
            </div>
            {hasImage && (
                <Sheet open={isImageModalOpen} onClose={toggleImageModal} title="프로필 사진">
                    <Image
                        src={profile.profileImageUrl as string}
                        alt="프로필 사진"
                        width={1200}
                        height={1200}
                        unoptimized
                        className="mx-auto max-h-[70dvh] w-full rounded-control object-contain"
                    />
                </Sheet>
            )}
        </div>
    )
}
