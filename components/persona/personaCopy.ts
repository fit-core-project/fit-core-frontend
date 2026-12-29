import type { EnterFailure } from "@/lib/persona/enter"
import type { PersonaEnd } from "@/lib/persona/page"

/** Why a role was closed. "left" needs no explanation. */
export const ENDED: Record<PersonaEnd, { title: string; body: string }> = {
    left: { title: "역할 화면을 닫았어요", body: "이제부터는 내 계정으로 이용해요." },
    owner: { title: "내 로그인이 끝나거나 바뀌어 역할 화면을 닫았어요", body: "소유자 계정으로 로그인한 뒤 역할을 다시 골라 주세요." },
    reset: { title: "테스트 데이터가 초기화돼 역할 화면을 닫았어요", body: "역할을 다시 고르면 처음 상태로 시작해요." },
    refused: { title: "서버가 이 역할을 더 받지 않아 닫았어요", body: "테스트 데이터가 초기화됐거나 내 로그인이 바뀌었을 수 있어요. 역할을 다시 골라 주세요." },
    identity: { title: "다른 계정의 응답이 와서 역할 화면을 닫았어요", body: "화면에 있던 내용은 모두 지웠어요. 역할을 다시 골라 주세요." },
    unconfirmed: {
        title: "테스트 역할이 적용됐는지 확인하지 못해 닫았어요",
        body: "실제 계정과 섞이지 않도록 멈췄어요. 다시 골라도 닫히면 테스트를 멈추고 알려 주세요.",
    },
    broken: { title: "이 탭의 역할 정보를 읽지 못해 닫았어요", body: "역할을 다시 골라 주세요." },
}

export const ENTER_FAILED: Record<EnterFailure, string> = {
    signedOut: "로그인을 확인하지 못해 역할을 열지 않았어요. 다시 로그인한 뒤 골라 주세요.",
    refused: "서버가 이 요청을 받지 않아 역할을 열지 않았어요. 소유자 계정인지 확인해 주세요.",
    notReady: "테스트 계정이 아직 없어요. 먼저 준비해 주세요.",
    busy: "다른 요청을 처리하고 있어 역할을 열지 않았어요. 잠시 뒤 다시 눌러 주세요.",
    unavailable: "연결하지 못해 역할을 열지 않았어요. 잠시 뒤 다시 눌러 주세요.",
    mismatch: "응답이 고른 역할과 달라 열지 않았어요. 잠시 뒤 다시 눌러 주세요.",
    saving: "보낸 요청을 처리하고 있어 역할을 바꾸지 않았어요. 끝난 뒤 다시 눌러 주세요.",
    blocked: "이 브라우저가 탭 저장소를 막아 역할을 안전하게 열 수 없어요. 저장소를 허용한 뒤 다시 눌러 주세요.",
}
