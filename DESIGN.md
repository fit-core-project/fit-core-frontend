# Fit Core 화면 설계

2026-12-28. 헬스장에서 한 손으로 세트를 기록하는 순간이 기준이다. 운동을 시작하기 전에는 다음 운동과 예상 시간, 운동 중에는 실제 중량과 횟수, 끝난 뒤에는 저장 여부를 먼저 보여 준다. 분할색과 연결점은 운동 순서를 읽는 데 쓴다.

## 공통 규칙

- app/globals.css가 색과 글꼴의 기준이다. Pretendard Variable을 쓰고 시간, 중량, 섭취량에는 폭이 일정한 숫자를 쓴다. 단위는 kg, lbs, kcal, g로 표기한다.
- 흰 바탕과 잉크 #101a30, 코발트 #264fe4를 기본으로 쓴다. 어두운 운동 사진 위에는 민트 #adffde 동작 버튼을 둔다. 운동 분할은 line-push, line-pull, line-legs, line-core로 구분하고 한국어 이름을 함께 표시한다. 통증, 초과, 실패에는 danger를 쓴다.
- page-width와 page-body가 바깥 여백을 정한다. 모바일은 한 열과 하단 탐색, 768px부터 상단 탐색, 896px부터 page-grid 두 열이다. work-area는 채팅과 완료 화면의 읽기 폭을 제한한다. 긴 입력은 별도 스크롤, 고정 조작 영역은 안전 여백을 둔다.
- components/ui에서 Button, ButtonLink, Surface, Section, Field, ToggleChip, Notice, EmptyState, Skeleton, Sheet를 재사용한다. 기본 동작은 44px 이상, 세트 완료는 64px이다. 키보드 초점 및 동작 줄이기 설정을 유지한다. Sheet는 네이티브 dialog다.

## 실제 동선

- 홈과 운동 화면은 TodayWorkoutCard를 공유한다. 진행 중 복원과 실패한 기록 재시도를 먼저 보여 준다. 로그인 전에는 계정 기록을 요청하지 않는다.
- 컨디션 체크의 인체도는 같은 기능의 목록을 제공한다. 프로필 통증은 잠금 표시를 유지한다. 근육 slug와 API 값은 바꾸지 않고 utils/displayLabels.ts로 화면 문구만 변환한다.
- 편집의 운동 시작은 저장 성공 후 바로 플레이어로 이동한다. 루틴 저장은 나중에 운동할 때 쓴다. 대체 결과와 경고는 편집 전에 표시한다. 현재 세트는 진행 목록과 분리하고 휴식 중에는 같은 자리에 남은 시간과 다음 세트를 표시한다.
- NutritionOverview는 홈과 식단의 섭취량과 목표 범위를 같은 기준으로 표시한다. 미기록일은 차트를 끊고 실제 0은 표시한다. 통계에서 선 모양과 범례, 날짜별 표를 함께 제공한다.
- 프로그램과 기록은 운동 탭에서 찾는다. 통계는 체성분, 최고 기록, 식단 추세 바로가기를 제공한다. 말로 기록과 영양제 채팅은 ChatPrompts를 공유한다.

## 이미지 출처

public/images/strength.webp와 dumbbell.webp는 이 프로젝트를 위해 ImageGen으로 생성한 운동 사진이다. meal.webp와 supplements.webp도 같은 도구로 제작했다. 네 파일은 로컬 WebP로 인코딩했다. 기존 소셜 로그인 브랜드 자산은 유지한다.
