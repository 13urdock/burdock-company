import { CommandInput } from '../../core/agent/agent.types';

export type Category = 'keep' | 'learned' | 'problem';
export const CATEGORIES: Category[] = ['keep', 'learned', 'problem'];

export interface DraftReflection {
  title: string; // 항목 페이지 제목: 짧은 명사구 (20~30자, 문장 아님)
  what: string; // 다듬어진 회고 한 줄
  category: Category; // keep(잘한 점) / learned(배운 점) / problem(이슈)
  tags: string[]; // 여러 개 가능
  situation: string; // 해결 / 상황 (메모에 없으면 '')
  action: string; // 액션 = 다음에 할 일 (메모에 없으면 '')
}

/** 항목 1개 = Notion 페이지 1개 (2026-12-06 결정). 하루 단위 제목은 없다. */
export interface OrganizeResult {
  reflections: DraftReflection[];
  followUps: string[]; // 내용이 얕을 때 되묻는 질문들 (없으면 빈 배열)
}

export type ReflectionInput = CommandInput; // 보통 args 는 빈 문자열

export interface ReflectionOutput {
  reflections: DraftReflection[];
  followUps: string[];
  savedPageIds: string[];
}
