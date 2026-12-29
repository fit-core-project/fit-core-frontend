"use client"

import { Notice } from "@/components/ui"
import { readSignInNotice, type SignInNotice } from "@/store/signupState"

const NOTICES: Record<SignInNotice, { title: string; body: string }> = {
    demo: {
        title: "다시 로그인해 주세요",
        body: "예시 기록은 이 기기에서 지웠어요. 쓰던 계정으로 로그인하거나, 받은 초대로 가입해 주세요.",
    },
    account: {
        title: "계정을 다시 확인해 주세요",
        body: "이전 로그인으로는 계정을 확인할 수 없어요. 평소 쓰는 계정으로 로그인하고, 계정이 없어졌다면 초대를 받아 다시 가입해 주세요.",
    },
    inviteRequired: {
        title: "아직 가입하지 않은 계정이에요",
        body: "핏코어는 초대받은 분만 가입할 수 있어요. 받은 초대 링크를 다시 열거나 코드를 붙여 넣어 주세요. 이미 가입했다면 그때 쓴 방법으로 로그인해 주세요.",
    },
    inviteInvalid: {
        title: "쓸 수 없는 초대예요",
        body: "이미 썼거나 기간이 끝났을 수 있어요. 만들어진 계정은 없어요. 초대한 분에게 새 링크를 받아 주세요.",
    },
    inviteUnavailable: {
        title: "지금은 가입할 수 없어요",
        body: "초대를 확인하지 못했어요. 만들어진 계정은 없고 초대도 그대로예요. 잠시 뒤 초대 링크를 다시 열어 주세요.",
    },
    linkRequired: {
        title: "이미 가입한 이메일이에요",
        body: "이 소셜 계정의 이메일로 만든 계정이 있어요. 원래 쓰던 방법으로 로그인한 뒤 마이 화면에서 소셜 계정을 연결해 주세요.",
    },
    signupFailed: {
        title: "가입을 마치지 못했어요",
        body: "초대 링크를 다시 열어 한 번 더 시도해 주세요.",
    },
}

/** Why the last login or sign-up ended. Read on every render: a rejected login is noticed while the page is already open. */
export function SignInNoticeBox() {
    const reason = readSignInNotice()
    return reason && <Notice title={NOTICES[reason].title}>{NOTICES[reason].body}</Notice>
}
