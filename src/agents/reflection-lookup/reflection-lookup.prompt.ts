import { weekdayKo } from '../../shared/reflection/date-range';

/**
 * 규칙 파서(date-range.ts)가 못 알아들은 기간 표현만 LLM 에게 묻는다.
 * ("크리스마스 즈음", "지지난주 화요일" 등). LLM 은 날짜만 뽑고 조회는 코드가 한다.
 */
export function buildRangeSystemPrompt(today: string): string {
  return `너는 날짜 범위 추출기다. 사용자가 저장된 회고를 조회하려고 쓴 문장에서 기간을 뽑는다.

오늘: ${today} (${weekdayKo(today)}요일). 한 주는 월요일에 시작한다.
연도가 없으면 오늘 이전(포함)의 가장 가까운 날로 본다.

출력은 JSON 하나만. 코드펜스·설명 금지.
- 기간을 알 수 있으면: {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"}  (from <= to, 둘 다 포함)
- 하루면 from 과 to 가 같다.
- 기간을 정할 수 없으면: {"error": "한국어 한 줄 이유"}`;
}
