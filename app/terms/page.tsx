import type { Metadata } from "next"
import Link from "next/link"
import { LegalDocument, LegalSection } from "./LegalDocument"

export const metadata: Metadata = { title: "이용약관 | Fit Core" }

export default function TermsPage() {
    return (
        <LegalDocument title="이용약관" summary="Fit Core를 쓰기 전에 알아 두면 좋은 약속이에요. 짧게 정리했어요.">
            <LegalSection title="1. 서비스 소개">
                <p>
                    Fit Core는 몸 상태(통증 부위, 근육통, 컨디션)와 쓸 수 있는 장비·시간을 바탕으로 AI가 오늘의 운동 루틴을 제안하고, 운동과
                    식단을 기록하도록 돕는 웹 서비스예요.
                </p>
            </LegalSection>

            <LegalSection title="2. 의료 조언이 아니에요">
                <p>
                    AI 루틴, 식단 분석, 영양제 답변은 <strong>참고용 정보</strong>이고 의사·트레이너·영양사의 진단이나 처방을 대신하지 않아요.
                    통증이 심하거나 질환이 있다면 운동 전에 전문가와 상의하세요. 루틴을 따라 운동할지는 본인이 판단해요.
                </p>
            </LegalSection>

            <LegalSection title="3. 가입과 계정">
                <ul>
                    <li>베타 기간에는 초대가 있어야 가입할 수 있어요. 이메일과 비밀번호 또는 카카오·네이버·구글 계정으로 로그인할 수 있어요.</li>
                    <li>이 약관과 개인정보 수집·이용에 직접 동의해야 가입할 수 있어요.</li>
                    <li>기본 권한은 일반 회원이에요. 서비스 소유자가 트레이너와 관리자 권한을 부여하고, 트레이너가 본인 회원의 연결을 관리해요.</li>
                    <li>다른 사람의 계정을 쓰거나 서비스를 방해하는 행동은 하지 말아 주세요.</li>
                    <li>
                        설정 &gt; 회원 탈퇴에서 언제든 탈퇴할 수 있어요. 탈퇴하면 프로필은 바로 익명으로 바뀌고, 운동·식단·루틴 기록과 계정은
                        탈퇴 30일 뒤 완전히 지워져 되살릴 수 없어요. 자세한 내용은 개인정보 처리방침에서 볼 수 있어요.
                    </li>
                </ul>
            </LegalSection>

            <LegalSection title="4. AI 기능 이용 한도">
                <p>
                    회원은 활성 연결된 트레이너와 AI 크레딧을 함께 써요. 연결 상태, 잔여 크레딧, 서비스 한도에 따라 AI 이용이 제한될 수 있어요.
                    운동과 식단은 계속 직접 기록할 수 있어요.
                </p>
            </LegalSection>

            <LegalSection title="5. 서비스 변경과 중단">
                <p>
                    운영 상황에 따라 기능을 바꾸거나 서비스를 멈출 수 있어요. 중요한 변경은 앱 안에서 미리 알릴게요. 무료로 제공하는 서비스라
                    서비스 중단으로 생긴 손해는 법이 정한 범위 밖에서는 책임지기 어려워요.
                </p>
            </LegalSection>

            <LegalSection title="6. 개인정보">
                <p>
                    어떤 정보를 왜 모으고 언제 지우는지는{" "}
                    <Link href="/privacy" className="font-bold text-ink underline underline-offset-2">
                        개인정보 처리방침
                    </Link>
                    에 정리했어요.
                </p>
            </LegalSection>

            <LegalSection title="7. 문의">
                <p>궁금한 점은 설정 &gt; 문의 / 피드백의 이메일로 보내 주세요.</p>
            </LegalSection>
        </LegalDocument>
    )
}
