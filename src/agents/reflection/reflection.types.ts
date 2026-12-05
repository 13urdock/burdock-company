import { CommandInput } from '../../core/agent/agent.types';

export type Category = 'keep' | 'learned' | 'problem';
export const CATEGORIES: Category[] = ['keep', 'learned', 'problem'];

export interface DraftReflection {
  what: string; // 다듬어진 회고 한 줄
  category: Category; // keep(잘한 점) / learned(배운 점) / problem(이슈)
  tags: string[]; // 여러 개 가능
  situation: string; // 해결 / 상황 (메모에 없으면 '')
  action: string; // 액션 = 다음에 할 일 (메모에 없으면 '')
}

export interface OrganizeResult {
  title: string; // 그날 페이지 제목: 한눈에 보는 짧은 요약 (30자 안팎, 문장 아님)
  reflections: DraftReflection[];
  followUps: string[]; // 내용이 얕을 때 되묻는 질문들 (없으면 빈 배열)
}

export type ReflectionInput = CommandInput; // 보통 args 는 빈 문자열

export interface ReflectionOutput {
  reflections: DraftReflection[];
  followUps: string[];
  savedPageIds: string[];
}
