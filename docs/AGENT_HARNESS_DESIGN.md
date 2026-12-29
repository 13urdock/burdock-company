# 에이전트 하네스 설계서 v1

> 처음 설계 기록이다. 그 뒤에 달라진 점은 `CURRENT_DESIGN.md` 에 있다.

작성 기준: `C:\dev\current\agent` 실제 코드 (2026-08-15 확인)
전제: 단일 NestJS 앱 유지. 모노레포 분리 없음.

---

## 0. 진단 — 현재 하네스가 못 담는 것

### 확인한 사실

```ts
// src/agents/agent.types.ts (현재)
export interface Agent {
  readonly trigger: string;
  run(ctx: AgentContext): Promise<void>;
}
export interface AgentContext {
  userId: string;
  send(text: string): Promise<void>;
  askYesNo(question: string): Promise<ConfirmResult>;
}
```

- `ReflectionAgent`가 이 인터페이스를 구현했지만, `reflection.module.ts`의 providers는
  `[ReflectionService]` 뿐입니다. **`ReflectionAgent`는 DI 컨테이너에 등록조차 안 된 죽은 코드입니다.**
- `discord.service.ts`가 `handleReflection` / `organizeEntries` / `saveNotion`으로
  같은 플로우를 두 번째로 갖고 있습니다. 실제로 도는 건 이쪽입니다.
- `ConfirmResult` 타입이 `agent.types.ts`와 `discord/utils/confirm-buttons.ts`에 중복 정의돼 있습니다.

### 인터페이스가 깨지는 지점 4가지

| # | 한계 | 못 만들게 되는 봇 |
|---|---|---|
| 1 | `trigger: string` — 명령어 1종만 표현 | 생활비서(크론 2회), 리서치(정기 수집), 아카이브 웹 Todo 연동(HTTP) |
| 2 | `run(): Promise<void>` — 결과를 반환하지 않음 | 학습도우미봇 (다른 봇들이 뭘 했는지 읽을 데이터가 없음) |
| 3 | `send`/`askYesNo`가 컨텍스트에 직결 — Discord 대화형 전제 | 크론 실행 시 `askYesNo`를 부르면 영원히 대기하거나 예외 |
| 4 | 대화 시퀀스가 `run()` 본문에 절차적으로 존재 | 봇 20개면 "미리보기 → 확인 → 저장" 코드가 20벌 |

### 해결 방향

```
[트리거]  command / schedule / event / http
    ↓
[Registry] 트리거 → Agent 매핑 (봇이 자기 트리거를 선언)
    ↓
[Runner]   능력 검증 → 실행 → 예외 격리 → 로그 저장 → AgentResult 반환
    ↓
[Channel]  interactive(Discord 대화) / oneway(크론 push) / http
```

봇은 `Agent`만 구현합니다. Discord도, 크론도, 예외 처리도 모릅니다.

---

## 1. 하네스 코어

### 1-1. 타입 정의

```ts
// src/core/agent/agent.types.ts

/** 봇을 깨우는 방법. 봇이 자기 파일에서 선언하고, Registry가 라우팅한다. */
export type Trigger =
  | { kind: 'command'; name: string; argHint?: string }
  | { kind: 'schedule'; cron: string; label?: string }
  | { kind: 'event'; topic: string }
  | { kind: 'http'; method: 'GET' | 'POST'; path: string };

/** 봇이 실행 환경에 요구하는 능력. Runner가 실행 전에 검증한다. */
export type Capability = 'interactive' | 'longRunning' | 'llm';

/** 되묻기 명세. 채널이 각자의 UI로 구현한다. */
export type AskSpec =
  | { type: 'yesno'; question: string; timeoutMs?: number }
  | { type: 'choice'; question: string; options: string[]; timeoutMs?: number }
  | { type: 'text'; question: string; timeoutMs?: number };

export type AskResult =
  | { status: 'answered'; value: string }   // yesno 는 'yes' | 'no'
  | { status: 'timeout' }
  | { status: 'unsupported' };              // oneway 채널

/** 출력 채널. oneway 채널의 ask 는 항상 'unsupported' 를 반환한다. */
export interface Channel {
  readonly kind: 'interactive' | 'oneway';
  send(text: string): Promise<void>;
  ask(spec: AskSpec): Promise<AskResult>;
}

/** 봇 실행 결과. void 대신 이것을 반환한다. */
export interface AgentResult<T = unknown> {
  ok: boolean;
  /** 한 줄 요약. 실행 로그와 학습도우미봇(F유형)이 읽는 값. */
  summary: string;
  data?: T;
  /** 외부에 생성한 것들 (Notion page id 등) */
  artifacts?: { kind: string; ref: string }[];
  error?: string;
}

export interface AgentContext<I = unknown> {
  userId: string;
  /** 트리거가 전달한 입력.
   *  command → 명령어 뒤 인자 문자열 / schedule → { slot } / event → payload */
  input: I;
  channel: Channel;
  /** 5AM 경계가 적용된 '오늘' */
  day: { start: Date; end: Date; dateString: string };
  now(): Date;
  log(msg: string): void;
}

export interface Agent<I = unknown, O = unknown> {
  readonly id: string;       // 'reflection' — 로그·상태 저장 키. 바뀌면 안 됨
  readonly name: string;     // 사람이 읽는 이름
  readonly triggers: Trigger[];
  readonly needs?: Capability[];
  run(ctx: AgentContext<I>): Promise<AgentResult<O>>;
}
```

**v1 대비 바뀐 것 4가지**

| v1 | v2 | 이유 |
|---|---|---|
| `trigger: string` | `triggers: Trigger[]` | 스케줄·이벤트·HTTP 봇 지원 |
| `Promise<void>` | `Promise<AgentResult<O>>` | 로그·전달·테스트 가능 |
| `ctx.send` / `ctx.askYesNo` | `ctx.channel.send` / `ctx.channel.ask` | 채널 교체 가능 |
| (없음) | `needs: Capability[]` | 되물을 수 없는 채널에서의 실행을 사전 차단 |

### 1-2. Registry

```ts
// src/core/agent/agent.registry.ts
import { Injectable } from '@nestjs/common';
import { Agent, Trigger } from './agent.types';

@Injectable()
export class AgentRegistry {
  private byId = new Map<string, Agent<any, any>>();
  private byCommand = new Map<string, Agent<any, any>>();

  constructor(private readonly agents: Agent<any, any>[]) {
    for (const a of agents) {
      if (this.byId.has(a.id)) throw new Error(`중복 agent id: ${a.id}`);
      this.byId.set(a.id, a);
      for (const t of a.triggers) {
        if (t.kind === 'command') {
          if (this.byCommand.has(t.name)) throw new Error(`중복 명령어: ${t.name}`);
          this.byCommand.set(t.name, a);
        }
      }
    }
  }

  all() { return this.agents; }
  get(id: string) { return this.byId.get(id); }

  /** '!가격 BTC 4h' → { agent, args: 'BTC 4h' } */
  matchCommand(text: string) {
    const [head, ...rest] = text.trim().split(/\s+/);
    const agent = this.byCommand.get(head);
    return agent ? { agent, args: rest.join(' ') } : null;
  }

  schedules(): { agent: Agent<any, any>; trigger: Extract<Trigger, { kind: 'schedule' }> }[] {
    return this.agents.flatMap((agent) =>
      agent.triggers
        .filter((t): t is Extract<Trigger, { kind: 'schedule' }> => t.kind === 'schedule')
        .map((trigger) => ({ agent, trigger })),
    );
  }
}
```

**등록 방식**: NestJS에는 Angular식 `multi: true` 주입이 없습니다.
봇 목록을 **명시적 팩토리**로 만듭니다. 배열 하나만 보면 어떤 봇이 살아있는지 알 수 있어
`ReflectionAgent` 같은 죽은 코드가 다시 생기지 않습니다.

```ts
// src/core/agent/agents.module.ts
@Module({
  imports: [ReflectionModule, LifeAssistantModule /* 봇 추가 시 여기 */],
  providers: [
    {
      provide: AgentRegistry,
      useFactory: (...agents: Agent<any, any>[]) => new AgentRegistry(agents),
      inject: [ReflectionAgent, LifeAssistantAgent /* 위와 같은 순서로 */],
    },
    AgentRunner,
  ],
  exports: [AgentRegistry, AgentRunner],
})
export class AgentsModule {}
```

> 봇이 15개를 넘어 이 배열 관리가 번거로워지면 `@nestjs/core`의 `DiscoveryService`로
> 데코레이터 스캔 방식 전환을 검토합니다. 다만 그 API의 정확한 사용법은 확인이 필요하고,
> 지금 단계에서는 명시적 배열이 디버깅에 유리합니다.

### 1-3. Runner

```ts
// src/core/agent/agent.runner.ts
@Injectable()
export class AgentRunner {
  constructor(private readonly runlog: RunLogService) {}

  async run<I, O>(
    agent: Agent<I, O>,
    ctx: AgentContext<I>,
    triggerLabel: string,
  ): Promise<AgentResult<O>> {
    const startedAt = new Date();

    // 1) 능력 검증 — 되물어야 하는 봇을 oneway 채널에서 돌리지 않는다
    if (agent.needs?.includes('interactive') && ctx.channel.kind !== 'interactive') {
      const r: AgentResult<O> = {
        ok: false,
        summary: `${agent.name}: 대화형 채널이 필요함`,
        error: 'CHANNEL_NOT_INTERACTIVE',
      };
      await this.runlog.save(agent, ctx, triggerLabel, r, startedAt);
      return r;
    }

    // 2) 실행 + 예외 격리 (한 봇의 예외가 Discord 클라이언트를 죽이지 않게)
    let result: AgentResult<O>;
    try {
      result = await agent.run(ctx);
    } catch (e: any) {
      result = {
        ok: false,
        summary: `${agent.name} 실행 실패`,
        error: e?.message ?? String(e),
      };
      await ctx.channel.send(`${agent.name} 오류: ${e?.message ?? e}`).catch(() => {});
    }

    // 3) 로그 저장 — F유형(학습도우미봇)의 유일한 입력원
    await this.runlog.save(agent, ctx, triggerLabel, result, startedAt);
    return result;
  }
}
```

### 1-4. Channel 구현 2종

```ts
// src/core/channel/discord-interactive.channel.ts  (kind: 'interactive')
//   - send: message.reply
//   - ask('yesno'): 기존 confirm-buttons.ts 의 askYesNo 재사용
//   - ask('text'): messageCollector 로 다음 사용자 메시지 1건 수집
//   - ask('choice'): StringSelectMenu 또는 버튼 N개

// src/core/channel/discord-push.channel.ts  (kind: 'oneway')
//   - send: client.channels.fetch(DISCORD_CHANNEL_ID).send()
//   - ask: 항상 { status: 'unsupported' }
```

**설계 포인트**: 스케줄 봇이 사용자 입력이 필요하면 `ask`로 되묻는 대신
**별도 command 트리거를 하나 더 선언**합니다.
(예: 생활비서가 아침 브리핑을 push → 사용자가 `!상태 컨디션7 수면6h`로 답변)
이것이 생활비서에 `needs: ['interactive']`를 붙이지 않는 이유입니다.

### 1-5. 반복 플로우 헬퍼

A유형 봇 전부가 쓰는 "미리보기 → 확인 → 저장" 시퀀스를 봇마다 복제하지 않습니다.

```ts
// src/core/agent/flow/preview-confirm-save.ts
export async function previewConfirmSave<T>(
  ctx: AgentContext<any>,
  opts: {
    preview: string;
    question: string;
    onCancel?: string;
    onTimeout?: string;
    save: () => Promise<T>;
  },
): Promise<{ saved: false } | { saved: true; value: T }> {
  await ctx.channel.send(opts.preview);
  const a = await ctx.channel.ask({ type: 'yesno', question: opts.question });

  if (a.status !== 'answered' || a.value !== 'yes') {
    const msg =
      a.status === 'timeout'
        ? (opts.onTimeout ?? '타임아웃. 다시 명령해줘.')
        : (opts.onCancel ?? '취소했어.');
    await ctx.channel.send(msg);
    return { saved: false };
  }
  return { saved: true, value: await opts.save() };
}
```

---

## 2. 유형별 대표 봇 하네스

봇 20여 개를 개별 설계하지 않고 **흐름 구조 6유형**으로 묶습니다.
아래 6개는 각 유형의 대표이고, 나머지는 §3 표에서 "대표와 무엇이 다른가"만 적습니다.

---

### A. 대화형 정리 — 대표: **회고 에이전트**

> 소속: 트레이딩 복기일지, 학습 회고, 커리큘럼 오답정리

**트리거** `[{ kind: 'command', name: '!회고' }]`
**needs** `['interactive', 'llm']`

**입력**
```ts
type ReflectionInput = { args: string };   // 보통 빈 문자열
// 실질 입력은 DB: Entry[] where kind='reflection' AND CreatedAt in [5AM, 익일 5AM)
```

**출력**
```ts
interface ReflectionOutput {
  reflections: { what: string; category: 'keep' | 'learned' | 'problem'; tags: string[] }[];
  followUps: string[];
  savedPageIds: string[];
}
// AgentResult.summary 예: "회고 5건 정리·저장 (keep 2, learned 2, problem 1)"
```

**플로우**

| 단계 | 처리 | AI |
|---|---|---|
| 1 | `entries.findToday('reflection', ctx.day)` → 0건이면 `ok:true, summary:'기록 없음'` 로 조기 종료 | |
| 2 | 원문 목록 `channel.send` | |
| 3 | `ask yesno` "정리할까?" | |
| 4 | 메모 → 구조화 JSON | **필요** |
| 5 | 정리 결과 + followUps `send` | |
| 6 | `ask yesno` "Notion 저장?" | |
| 7 | `notion.createPage('daily', r)` 반복 → pageId 수집 | |
| 8 | `entries.clearToday('reflection', ctx.day)` | |

4~7은 `previewConfirmSave` 헬퍼로 2회 호출하면 됩니다.

**AI가 필요한 지점**: 4단계 하나뿐.
자유 메모를 의미 단위로 분해 → keep/learned/problem 분류 → 태그 1~3개 → 얕은 항목에만 되묻기 질문.

**프롬프트 뼈대 (한 문장)**
> 하루치 자유 메모를 의미 단위로 분해해 keep/learned/problem으로 분류하고, 내용 기반 태그를 1~3개 달고, 생각이 얕아 보이는 항목에 대해서만 되묻는 질문을 만들어, 지정된 JSON 스키마로만 출력한다. 사실을 지어내지 않는다.

**필요 API**: Anthropic Messages API, Notion `pages.create`
**직접 구현**: 5AM 범위 조회, LLM JSON 파싱·검증·재시도, 미리보기 포맷, 확인 버튼, 저장 후 원본 삭제

**실패 폴백**: LLM JSON 파싱 실패 → 1회 재시도 → 그래도 실패면 원본 삭제하지 않고
`ok:false, summary:'정리 실패, 기록 보존'`. **원본을 지우는 8단계는 7단계 성공 후에만.**

---

### B. 스케줄 브리핑 — 대표: **생활비서**

> 소속: 리서치 9토픽 전부, 일분배 비서, 학습도우미 일일보고

**트리거**
```ts
[
  { kind: 'schedule', cron: '0 6 * * *',  label: 'morning' },
  { kind: 'schedule', cron: '0 21 * * *', label: 'evening' },
  { kind: 'command',  name: '!브리핑' },   // 수동 실행 = 디버깅 진입점
]
```
**needs** `['llm']` — `interactive` 아님

**입력** `{ slot: 'morning' | 'evening' }`

**출력**
```ts
interface BriefingOutput {
  slot: 'morning' | 'evening';
  sections: { title: string; lines: string[] }[];
  recommendation: { workout: string; place: 'indoor' | 'outdoor'; reason: string } | null;
  reminders: string[];        // 차 마시기, 루틴 미완료 항목
  skipped: string[];          // 수집 실패한 소스 이름
}
```

**플로우**

| 단계 | 처리 | AI |
|---|---|---|
| 1 | fan-in 수집 (`Promise.allSettled` — 하나 실패해도 나머지 진행) | |
| 1a | 오늘 일정 (Notion 또는 Google Calendar) | |
| 1b | Todo (아카이브 웹 API — 미구축. 초기엔 `AgentState`) | |
| 1c | 최근 상태 기록 (`AgentState`: 어제 저녁 컨디션·수면) | |
| 1d | 날씨 (실내/실외 판단) | |
| 1e | 루틴 체크리스트 (설정 파일) + 오늘 체크 현황 | |
| 2 | **규칙**으로 운동 추천 결정 (날씨 × 컨디션 → 표) | |
| 3 | 수집 결과 + 추천을 자연어 브리핑으로 | **필요** |
| 4 | 스팸 필터: 직전 브리핑 내용 해시가 같으면 스킵 | |
| 5 | `channel.send` (push) | |
| 6 | (아침만) "`!상태 컨디션7 수면6h` 로 알려줘" 안내 | |

**AI가 필요한 지점**: 3단계만. 운동 추천 자체는 2단계에서 규칙표로 결정합니다.
LLM에게 판단까지 맡기면 같은 입력에 다른 추천이 나와 디버깅이 불가능해집니다.
**AI는 결정이 아니라 문장 생성만 담당.**

**프롬프트 뼈대**
> 아래 수집 데이터와 이미 결정된 운동 추천을 받아, 2~3문장의 아침(저녁) 브리핑으로 다듬는다. 데이터에 없는 내용을 추가하지 않고, 추천을 바꾸지 않으며, 미완료 루틴은 비난 없이 한 줄로 상기시킨다.

**필요 API**: 날씨 API(키 필요 — 서비스 미정), Notion 또는 Google Calendar, Anthropic
**직접 구현**: 크론 등록, fan-in 실패 격리, 운동 추천 규칙표, 스팸 필터(해시+TTL), `!상태` 명령어와 `AgentState` 저장, Todo 어댑터(웹 API 생기기 전까지 로컬 폴백)

**주의**: 06:00·21:00 모두 5AM 경계 기준 같은 논리적 날짜입니다.
크론이 05:00 이전에 도는 봇을 만들 때만 `day` 계산을 다시 확인합니다.

---

### C. 조회·계산 — 대표: **시세 조회**

> 소속: 재무제표 조회, 일정 조회

**트리거** `[{ kind: 'command', name: '!가격', argHint: 'BTC 2026-08-14 14:00 4h' }]`
**needs** `[]` — **LLM 없음**

**입력** (문자열 파싱)
```ts
interface PriceQuery {
  symbol: string;                                        // 'BTC/USDT'
  at: Date;
  timeframe: '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
}
// 허용 표기: "!가격 BTC 2026-08-14 14:00 4h" / "!가격 BTC 8/14 14시 4시간봉"
```

**출력**
```ts
interface Candle {
  symbol: string; timeframe: string; openTime: Date;
  open: number; high: number; low: number; close: number; volume: number;
}
```

**플로우**

| 단계 | 처리 | AI |
|---|---|---|
| 1 | 인자 파싱. 실패 시 사용법 안내 후 `ok:false` 종료 | |
| 2 | 캔들 경계 정렬 (14:23 + 4h → 12:00 봉) | |
| 3 | 캐시 조회 (같은 캔들 반복 요청 방지) | |
| 4 | CCXT `fetchOHLCV` | |
| 5 | 포맷 후 `send` | |

**AI가 필요한 지점**: 없음.
자연어 표기를 더 유연하게 받고 싶으면 **1단계 파싱 실패 시에만** LLM 폴백을 붙입니다.
이것이 C유형의 기본 패턴입니다 — 규칙 파서 우선, LLM은 폴백.

**필요 API**: CCXT.
> 거래소 public OHLCV 엔드포인트는 대체로 API 키가 필요 없지만, `fetchOHLCV`의 정확한
> 시그니처(`since`가 ms 타임스탬프인지, `limit` 기본값 등)와 거래소별 지원 타임프레임은
> 구현 전에 CCXT 문서로 확인이 필요합니다. 추정으로 코드를 쓰지 마세요.

**직접 구현**: 날짜/시간/타임프레임 파서, 캔들 경계 정렬, 응답 포맷, 캔들 캐시(과거 캔들은 불변이므로 영구 캐시 가능)

**이 봇이 트레이딩 복기(A유형)에 재사용되는 방식**: `MarketService.getCandle(query)`를
서비스로 분리하고, `!가격` 봇과 복기 봇이 같은 서비스를 호출합니다.
봇이 봇을 부르지 않고, 둘 다 서비스를 부릅니다.

---

### D. 툴루프 — 대표: **리서치 에이전트**

> 소속: 컴공 설계 도우미(디자인/DB/요구사항/API/프론트), 마케팅 리서치

**이 유형은 가장 나중에.** 루프·비용·툴 배선이 동시에 걸려 막히기 쉽습니다.
반드시 `scripts/` 아래 standalone 스크립트로 먼저 돌린 뒤 NestJS에 올립니다.

**트리거** `[{ kind: 'command', name: '!리서치' }, { kind: 'schedule', cron: '0 8 * * 1' }]`
**needs** `['llm', 'longRunning']`

**입력** `{ topic: string; depth: 'quick' | 'deep' }`

**출력**
```ts
interface ResearchOutput {
  topic: string;
  findings: { claim: string; source: string; date?: string }[];  // source 없는 건 버림
  summary: string;
  iterations: number;
  toolCalls: { name: string; ok: boolean }[];
  stoppedBy: 'model' | 'maxIterations' | 'budget';
}
```

**플로우**

| 단계 | 처리 | AI |
|---|---|---|
| 1 | 툴 스키마 정의: `search(query)`, `fetchPage(url)`, `saveNote(text, source)` | |
| 2 | 루프 (상한 6회 / 토큰 예산) — LLM에 목표+관찰 전달 | **필요** |
| 3 | LLM이 `tool_use` 반환 → 툴 실행 → `tool_result`로 되먹임 → 2로 | |
| 4 | LLM이 텍스트만 반환하거나 상한 도달 → 종료 | |
| 5 | `source` 없는 findings 제거 (출처 없는 정보 배제 규칙) | |
| 6 | Notion 저장 + push | |

**AI가 필요한 지점**: 루프 전체 — 툴 선택, 종료 판단, 요약.

**프롬프트 뼈대**
> 주어진 주제를 조사한다. 검색·페이지 읽기 툴을 사용할 수 있다. 각 주장에는 반드시 출처 URL을 붙이고, 출처를 확인하지 못한 내용은 제외한다. 충분히 조사했다고 판단하면 툴 호출을 멈추고 요약을 반환한다.

**필요 API**: Anthropic tool use, 웹 검색 API (Brave Search / Tavily 등 — 서비스 선택 및 키 필요)
**직접 구현**: 툴 레지스트리, **루프 상한과 토큰 예산 강제**, `tool_result` 되먹임 배선, 출처 검증 필터, 비용 카운터

**반드시 먼저 만들 것**: 상한과 예산. 기능보다 먼저입니다.
LLM이 무한 루프를 돌면 API 비용이 그대로 나갑니다.

---

### E. 상태 추적 코치 — 대표: **커리큘럼 도우미**

> 소속: 학습비서, 매매패턴 학습봇, 철학수업 도우미

**트리거** `[{ kind: 'command', name: '!공부', argHint: 'cs | tea | korean' }]`
**needs** `['interactive', 'llm']`

**장기 상태** (`AgentState` 테이블, `agentId='curriculum'`)
```ts
interface CurriculumState {
  domain: 'cs' | 'tea' | 'korean';
  units: {
    id: string; title: string;
    status: 'todo' | 'learning' | 'done';
    wrongPoints: string[];       // 누적 오답
    lastStudiedAt?: string;
  }[];
  cursor: string;                // 현재 unit id
  pendingSession?: {             // 중간 이탈 복구용
    unitId: string; step: 'blank' | 'gapfill' | 'wrapup'; draft: string;
  };
}
```

**입력** `{ domain: string; mode: 'blank' | 'review' | 'next' }`
**출력**
```ts
interface StudyOutput {
  unitId: string;
  gaps: { point: string; hint: string }[];
  filled: number;      // 되묻기로 채운 개수
  nextUnit: string | null;
}
```

**플로우 (백지 공부)**

| 단계 | 처리 | AI |
|---|---|---|
| 1 | 상태 로드. `pendingSession` 있으면 그 지점부터 재개 | |
| 2 | 현재 unit에 대한 백지 질문 생성 | **필요** |
| 3 | `ask text` — 사용자가 아는 것을 전부 작성 | |
| 4 | 채점: 맞은 것 / 빠진 것 / 틀린 것 분류. **정답은 주지 않고 힌트만** | **필요** |
| 5 | 빠진 항목마다 `ask text` → 사용자가 다시 채움 | |
| 6 | 최종 정리 + 오답 노트 생성 | **필요** |
| 7 | 상태 갱신: `wrongPoints` 누적, `status`, `cursor` 이동 | |
| 8 | Notion 저장 (A유형 서브 플로우 재사용) | |

**AI가 필요한 지점**: 2, 4, 6.
**4번이 이 봇의 핵심**이고 프롬프트가 가장 어렵습니다. 정답을 즉시 공개하면 봇의 목적이 사라집니다.

**프롬프트 뼈대 (4단계)**
> 학습자가 백지에 적은 답안과 단원의 핵심 항목 목록을 비교한다. 각 핵심 항목을 맞음/빠짐/틀림으로 분류하고, 빠지거나 틀린 항목에 대해 **정답을 말하지 않고** 스스로 떠올릴 수 있는 힌트만 한 줄씩 만든다. 두 번째 시도에서도 못 채우면 그때 정답을 준다.

**필요 API**: Anthropic, Notion
**직접 구현**: `AgentState` 저장·로드, 커리큘럼 정의 파일(도메인별 units), **세션 중간 이탈 복구**, 힌트 단계(1차 힌트 → 2차 정답) 제어

**주의**: 세션이 길어 Discord `awaitMessageComponent` 타임아웃(기본 60초)에 걸립니다.
각 `ask` 직후 `pendingSession`을 저장해, 타임아웃돼도 `!공부`로 이어서 재개할 수 있게 합니다.

---

### F. 메타 관찰 — 대표: **학습도우미봇**

> 단독 유형.

**이 봇이 하네스 규약 2번(`AgentResult` 반환 필수)의 존재 이유입니다.**
`run()`이 `void`면 이 봇은 읽을 데이터가 없어 만들 수 없습니다.

**트리거** `[{ kind: 'schedule', cron: '0 22 * * *' }, { kind: 'command', name: '!오늘뭐했지' }]`
**needs** `['llm']`

**입력** `{ dateString: string }`
**출력**
```ts
interface LearningDigest {
  date: string;
  runs: { agentId: string; summary: string; ok: boolean }[];
  concepts: { term: string; why: string }[];              // 오늘 사용된 개념
  codeWalkthrough: { file: string; lines: string; explain: string; askAnnie: string }[];
  nextTopics: string[];
}
```

**플로우**

| 단계 | 처리 | AI |
|---|---|---|
| 1 | `AgentRun` 테이블에서 오늘(5AM 경계) 실행 전부 조회 | |
| 2 | `git log --since` + `git diff`로 오늘 변경된 코드 조회 | |
| 3 | 실행 로그 + diff → 사용된 개념 추출, 코드 해설, 주석 달 지점 지정 | **필요** |
| 4 | push: 보고 + "이 줄에 직접 주석을 달아봐" 목록 | |
| 5 | `entries`에 회고 유도 메모를 자동 추가 → 다음 날 회고 봇(A)이 처리 | |

**AI가 필요한 지점**: 3단계.

**프롬프트 뼈대**
> 오늘의 에이전트 실행 로그와 코드 diff를 받아, (1) 오늘 실제로 사용된 기술 개념을 왜 필요했는지와 함께 짧게 설명하고, (2) 변경된 코드를 위에서 아래로 따라 읽어주되 **주석을 대신 써주지 말고** 학습자가 직접 주석을 달아야 할 줄을 지목해 질문 형태로 남기고, (3) 오늘 내용에서 한 단계 더 나아갈 학습 주제를 제안한다.

**필요 API**: Anthropic, 로컬 git (`simple-git` 또는 `child_process`)
**직접 구현**: `AgentRun` 조회, git diff 파싱·크기 제한(diff가 크면 파일 단위로 잘라 전달), 주석 지점 선정 규칙, A유형과의 연결

---

## 3. 나머지 봇 — 대표와의 차이만

| 봇 | 유형 | 대표와 다른 점 | 필요 API | 순서 |
|---|---|---|---|---|
| 트레이딩 복기일지 | A | 저장 DB가 다름 + 플로우 중간에 C유형 `MarketService.getCandle` 삽입 (가격 수동 입력 제거가 목적) | CCXT, Notion | 2 |
| 커리큘럼 오답정리 | A | E유형 세션 종료 시 호출되는 서브 플로우. 독립 봇 아님 | Anthropic, Notion | 3 |
| 학습 회고 | A | 카테고리가 keep/learned/problem 대신 학습 항목 체계 | Anthropic, Notion | 4 |
| **리서치 9토픽** (AI뉴스·부동산·재무제표·크립토뉴스·미국경제·한국경제·예술·remote job·논문) | B | **봇 9개가 아니라 config 9개.** 소스 URL·프롬프트·크론만 다르고 코드는 한 벌 | RSS, 뉴스 API, arXiv, DART | 3 |
| 일분배 비서 | B | 소스가 Todo+캘린더, 출력이 시간 블록 배분. 배분은 규칙, AI는 문장 | Notion/Calendar | 4 |
| 학습도우미봇 (각 봇별 1개) | B/F | F유형 대표를 봇별 필터로 재사용. 새 코드 아님 | Anthropic | 4 |
| 재무제표 조회 | C | CCXT 대신 공시 API. 재무 항목 파싱이 추가 작업 | DART OpenAPI | 5 |
| 일정 조회 | C | 캘린더 API 조회·포맷 | Google Calendar | 5 |
| 컴공 설계 도우미 (디자인/DB설계/요구사항/API설계/프론트) | D | 툴셋이 웹검색 대신 파일 읽기·다이어그램 생성. **5역할 = 프롬프트+툴셋 config 5개, 봇 1개** | Anthropic | 5 |
| 마케팅 (타겟·경쟁사·전략·실행) | D | 툴셋이 웹검색 중심. 리서치 대표와 거의 동일, 프롬프트만 다름 | 검색 API | 6 |
| 학습비서 (의사결정 보조) | E | 상태가 "진행 중 결정 목록". 반박 제거 단계 추가. **결정은 Annie가 함 — 봇은 의견만** | Anthropic | 3 |
| 철학수업 도우미 | E | 커리큘럼 도우미의 domain 하나. 새 봇 아님 | Anthropic | 4 |
| 매매패턴 학습봇 | E | 상태가 매매 기록 누적. 패턴 통계는 직접 계산 | CCXT, technicalindicators | 6 |
| 퀀트 트레이딩 분석 | C+E | 지표 계산(C) 후 상태 축적(E). **실거래 주문 코드 없음** | CCXT, technicalindicators | 6 |
| 주식 가치투자 | C | 재무 지표 조회·계산 | DART / 재무 API | 6 |

**요약**: 봇 목록은 20개가 넘지만 **새로 짤 하네스는 6개**이고,
그중 A·B·C 3개만 만들면 목록의 70%가 커버됩니다.

---

## 4. 공통 기능 목록

봇을 하나 더 얹을 때 반복될 것들. 이 목록이 §5 폴더 구조의 근거입니다.

| # | 기능 | 위치 | 시그니처 / 비고 | 기존 코드 영향 |
|---|---|---|---|---|
| 1 | **5AM 하루 경계** | `core/time/day-boundary.ts` | `getDay(now, startHour=5): { start, end, dateString }` | `EntriesService`의 private `getTodayRange` 추출 → **EntriesService 수정** |
| 2 | **LLM JSON 응답** | `infra/llm/llm.service.ts` | `completeJson<T>(system, user, validate, retries=1)` | `reflection.service.ts`의 `parse()` 승격 |
| 3 | **LLM 모델 티어** | 동상 | `complete(system, user, { tier: 'cheap' \| 'smart' })` | 기존 `complete` 시그니처 확장 |
| 4 | **LLM 비용 카운터** | `infra/llm/usage.ts` | 토큰 누적, 일 상한 초과 시 거부 | 신규 |
| 5 | **Channel 어댑터** | `core/channel/` | interactive / push / http 3종 | `confirm-buttons.ts` 를 ask 로 감쌈 |
| 6 | **Registry + Runner** | `core/agent/` | §1 | 신규 |
| 7 | **실행 로그** | `core/runlog/` | `save(agent, ctx, trigger, result, startedAt)` | Prisma `AgentRun` 추가 |
| 8 | **에이전트 장기 상태** | `core/state/` | `get<T>(agentId, key)` / `set(agentId, key, value)` | Prisma `AgentState` 추가 |
| 9 | **Notion 제너릭 생성** | `infra/notion/` | `createPage(dbKey, props)` + `notion.map.ts` 매핑 | `createDaily`는 얇은 래퍼로 축소 |
| 10 | **명령 인자 파서** | `core/parse/` | 날짜·시각·타임프레임·심볼 파서 | 신규 |
| 11 | **외부 HTTP 래퍼** | `infra/http/` | 캐시 + 레이트리밋 + 지수 백오프 재시도 | 신규 |
| 12 | **스케줄 디스패처** | `infra/scheduler/` | Registry의 schedule 트리거를 `@nestjs/schedule`에 등록 | `@nestjs/schedule` 설치돼 있음 |
| 13 | **알림 스팸 필터** | `core/notify/dedupe.ts` | 내용 해시 + TTL 비교 | 신규 |
| 14 | **플로우 헬퍼** | `core/agent/flow/` | `previewConfirmSave`, `collectAnswers` | `reflection.agent.ts` 패턴 추출 |
| 15 | **툴루프 러너** | `core/agent/tool-loop.ts` | 상한·툴 레지스트리·`tool_result` 되먹임 | D유형 전용, 나중 |
| 16 | **프롬프트 분리** | `agents/*/​*.prompt.ts` | 서비스 파일 안 상수 금지 | `reflection.service.ts`의 `SYSTEM` 이동 |

### Prisma 스키마 추가분

```prisma
// 기존 Entry 에 kind 추가 — 회고/트레이딩/학습 메모를 구분
model Entry {
  id        Int      @id @default(autoincrement())
  content   String
  kind      String   @default("reflection")   // reflection | trading | study
  CreatedAt DateTime @default(now())

  @@index([kind, CreatedAt])
}

// 봇 실행 로그 — 학습도우미봇(F)의 입력원
model AgentRun {
  id        Int      @id @default(autoincrement())
  agentId   String
  userId    String
  trigger   String                     // 'command:!회고' | 'schedule:morning'
  ok        Boolean
  summary   String
  data      String?                    // JSON 직렬화
  error     String?
  startedAt DateTime
  endedAt   DateTime @default(now())

  @@index([agentId, startedAt])
  @@index([startedAt])
}

// 봇 장기 상태 — E유형(커리큘럼·학습비서·매매패턴)
model AgentState {
  id        Int      @id @default(autoincrement())
  agentId   String
  userId    String
  key       String
  value     String                     // JSON 직렬화
  updatedAt DateTime @updatedAt

  @@unique([agentId, userId, key])
}
```

> `Entry.kind` 추가는 `EntriesService.findToday` / `clearToday` 시그니처를 바꾸므로
> **`ReflectionAgent`와 `DiscordService` 호출부가 함께 영향받습니다.**
> §6의 Step 2에서 한 번에 처리합니다.

적용:
```powershell
npx prisma migrate dev --name add_agent_run_state
```

---

## 5. 폴더 / 파일 구조

원칙 3가지:
- `core/` 는 봇을 모른다 (하네스)
- `infra/` 는 봇을 모른다 (외부 세계 어댑터)
- `agents/` 만 늘어난다 (봇 추가 = 폴더 하나 + `AgentsModule` 배열 1줄)

```
src/
├─ main.ts
├─ app.module.ts                       # AgentsModule, DiscordModule, SchedulerModule 등록
│
├─ core/                               # ── 하네스. 봇·외부서비스에 의존하지 않음
│  ├─ agent/
│  │  ├─ agent.types.ts                # Agent, AgentContext, AgentResult, Trigger, Capability
│  │  ├─ agent.registry.ts             # 트리거 → Agent 매핑, 중복 id/명령어 검출
│  │  ├─ agent.runner.ts               # 능력검증 → 실행 → 예외격리 → 로그
│  │  ├─ agents.module.ts              # ★ 살아있는 봇 목록 (여기 없으면 죽은 코드)
│  │  ├─ tool-loop.ts                  # D유형 루프 러너 (나중)
│  │  └─ flow/
│  │     ├─ preview-confirm-save.ts    # A유형 공통: 미리보기→확인→저장
│  │     └─ collect-answers.ts         # E유형 공통: 여러 항목 되묻기
│  ├─ channel/
│  │  ├─ channel.types.ts              # Channel, AskSpec, AskResult
│  │  ├─ discord-interactive.channel.ts
│  │  ├─ discord-push.channel.ts
│  │  └─ http.channel.ts               # 아카이브 웹 연동 시
│  ├─ runlog/
│  │  ├─ runlog.service.ts             # AgentRun 저장·조회
│  │  └─ runlog.module.ts
│  ├─ state/
│  │  ├─ agent-state.service.ts        # get<T> / set (JSON key-value)
│  │  └─ state.module.ts
│  ├─ time/
│  │  └─ day-boundary.ts               # 5AM 경계. 날짜 로직은 전부 여기 경유
│  ├─ parse/
│  │  ├─ date.parse.ts                 # '8/14 14시', '2026-08-14 14:00'
│  │  └─ timeframe.parse.ts            # '4h', '4시간봉'
│  └─ notify/
│     └─ dedupe.ts                     # 알림 스팸 필터
│
├─ infra/                              # ── 외부 세계 어댑터. 봇을 모름
│  ├─ prisma/
│  │  ├─ prisma.service.ts
│  │  └─ prisma.module.ts
│  ├─ llm/
│  │  ├─ llm.service.ts                # complete / completeJson<T> / 티어 / 재시도
│  │  ├─ json-parse.ts                 # 코드펜스 제거 + 파싱 + 검증
│  │  ├─ usage.ts                      # 토큰·비용 카운터
│  │  └─ llm.module.ts
│  ├─ notion/
│  │  ├─ notion.service.ts             # createPage(dbKey, props) 제너릭
│  │  ├─ notion.map.ts                 # DB별 property 이름 매핑 (daily/weekly/trading/study)
│  │  └─ notion.module.ts
│  ├─ discord/
│  │  ├─ discord.gateway.ts            # ★ 클라이언트 연결 + 메시지 수신 → Registry 라우팅만
│  │  ├─ confirm-buttons.ts            # 기존 파일 이동
│  │  └─ discord.module.ts
│  ├─ market/
│  │  ├─ market.service.ts             # CCXT 래퍼: getCandle(query)
│  │  └─ market.module.ts
│  ├─ weather/
│  ├─ http/
│  │  └─ cached-fetch.ts               # 캐시 + 레이트리밋 + 재시도
│  └─ scheduler/
│     ├─ schedule.dispatcher.ts        # Registry.schedules() → @nestjs/schedule 등록
│     └─ scheduler.module.ts
│
├─ shared/
│  └─ entries/                         # 원시 메모 저장 (kind 로 봇 구분)
│     ├─ entries.service.ts
│     ├─ entries.controller.ts
│     └─ entries.module.ts
│
└─ agents/                             # ── 봇. 여기만 늘어남
   ├─ reflection/                      # A유형 대표
   │  ├─ reflection.agent.ts           # Agent 구현: 플로우만
   │  ├─ reflection.organizer.ts       # LLM 정리 (기존 reflection.service.ts)
   │  ├─ reflection.prompt.ts          # SYSTEM 프롬프트
   │  ├─ reflection.types.ts           # Input / Output
   │  └─ reflection.module.ts
   ├─ life-assistant/                  # B유형 대표
   │  ├─ life-assistant.agent.ts
   │  ├─ workout-rules.ts              # 날씨×컨디션 → 추천 규칙표 (AI 아님)
   │  ├─ life-assistant.prompt.ts
   │  ├─ routine.config.ts             # 루틴 체크리스트 정의
   │  └─ life-assistant.module.ts
   ├─ market-query/                    # C유형 대표
   │  ├─ market-query.agent.ts
   │  └─ market-query.module.ts
   ├─ trading-journal/                 # A유형 + C유형 결합
   ├─ research/                        # B/D유형
   │  ├─ research.agent.ts
   │  ├─ sources.config.ts             # ★ 9토픽 = 여기 config 9개. 봇은 1개
   │  └─ research.module.ts
   ├─ curriculum/                      # E유형 대표
   │  ├─ curriculum.agent.ts
   │  ├─ curriculum.state.ts
   │  ├─ units/                        # cs.units.ts / tea.units.ts / korean.units.ts
   │  ├─ curriculum.prompt.ts
   │  └─ curriculum.module.ts
   ├─ study-assistant/                 # E유형 (학습비서, 의사결정 보조)
   └─ learning-observer/               # F유형 대표
      ├─ learning-observer.agent.ts
      ├─ git-diff.ts
      └─ learning-observer.module.ts

scripts/                               # NestJS 밖 standalone 검증용
├─ notion-inspect.ts                   # (기존)
├─ ccxt-candle.ts                      # C유형 검증
└─ tool-loop.ts                        # D유형 검증
```

### 기존 파일이 어디로 가는가

| 현재 | 이후 | 처리 |
|---|---|---|
| `src/agents/agent.types.ts` | `src/core/agent/agent.types.ts` | 내용 교체 (§1-1) |
| `src/discord/discord.service.ts` | `src/infra/discord/discord.gateway.ts` | **봇 로직 3개 메서드 삭제**, 라우팅만 남김 |
| `src/discord/utils/confirm-buttons.ts` | `src/infra/discord/confirm-buttons.ts` | 이동. `ConfirmResult` 중복 정의 제거 |
| `src/reflection/reflection.service.ts` | `src/agents/reflection/reflection.organizer.ts` | 이동 + `SYSTEM` 상수를 `.prompt.ts`로 분리 + `parse()`를 `infra/llm/json-parse.ts`로 승격 |
| `src/reflection/reflection.agent.ts` | `src/agents/reflection/reflection.agent.ts` | 새 인터페이스로 수정 + **provider 등록** |
| `src/entries/*` | `src/shared/entries/*` | 이동 + `kind` 인자 추가 + `getTodayRange` → `core/time` |
| `src/llm/*`, `src/notion/*`, `src/prisma/*` | `src/infra/*` | 이동 |

---

## 6. 1순위 작업 — 회고 하네스 정리

선택하신 첫 작업입니다. **새 봇을 만들기 전에 이중화부터 해소**합니다.
각 Step 끝의 체크포인트를 통과하지 못하면 다음으로 넘어가지 않습니다.

### Step 0 — 기준선 확보
```powershell
npm run start:dev
```
Discord에서 메모 몇 개 → `!회고` → Notion 저장까지 동작 확인.
**여기가 깨지면 안 되는 기준선입니다.** 이후 각 Step마다 이 시나리오를 재실행합니다.

### Step 1 — 폴더 이동 (로직 변경 없음)
`core/` `infra/` `shared/` `agents/` 4개 폴더를 만들고 §5 표대로 파일만 옮깁니다.
import 경로만 고치고 코드 내용은 건드리지 않습니다.

- 체크: `npm run build` 통과 + Step 0 시나리오 동작

### Step 2 — 5AM 경계 추출 + `Entry.kind` 추가
`core/time/day-boundary.ts`에 `getDay()` 작성 → `EntriesService`가 이걸 사용.
Prisma에 `kind` 추가 후 `findToday(kind, day)` / `clearToday(kind, day)` 로 시그니처 변경.

```powershell
npx prisma migrate dev --name add_entry_kind
```
- 영향: `DiscordService` 호출부 수정 필요
- 체크: Step 0 시나리오 동작 + `npx prisma studio`에서 `kind='reflection'` 확인

### Step 3 — 하네스 코어 작성
`agent.types.ts` 교체, `agent.registry.ts`, `agent.runner.ts`, `agents.module.ts`,
`channel/discord-interactive.channel.ts` 작성.

- 아직 아무 데도 연결하지 않습니다. 빌드만 통과하면 됩니다.
- 체크: `npm run build` 통과

### Step 4 — RunLog 테이블 + 서비스
```powershell
npx prisma migrate dev --name add_agent_run_state
```
`core/runlog/runlog.service.ts` 작성, `AgentRunner`에 주입.
- 체크: `npm run build` 통과

### Step 5 — ReflectionAgent 를 새 인터페이스로 + **provider 등록**
```ts
// agents/reflection/reflection.module.ts
@Module({
  imports: [EntriesModule, LlmModule, NotionModule],
  providers: [ReflectionOrganizer, ReflectionAgent],
  exports: [ReflectionAgent],          // ← AgentsModule 이 주입받을 수 있게
})
export class ReflectionModule {}
```
```ts
// core/agent/agents.module.ts 의 inject 배열에 ReflectionAgent 추가
```
- 체크: 앱이 뜰 때 `AgentRegistry`가 `!회고`를 인식하는지 로그로 확인
  (`registry.all().length === 1`을 `onModuleInit`에서 출력)

### Step 6 — DiscordService → Gateway 전환 (이중화 해소)
`discord.service.ts`에서 **`handleReflection` / `organizeEntries` / `saveNotion` 세 메서드를 삭제**하고
아래로 교체합니다.

```ts
private async handleMessage(message: Message) {
  const matched = this.registry.matchCommand(message.content);
  if (!matched) return this.saveEntry(message);

  const channel = new DiscordInteractiveChannel(message);
  const ctx: AgentContext<{ args: string }> = {
    userId: message.author.id,
    input: { args: matched.args },
    channel,
    day: getDay(new Date()),
    now: () => new Date(),
    log: (m) => console.log(`[${matched.agent.id}] ${m}`),
  };
  await this.runner.run(matched.agent, ctx, `command:${message.content.split(/\s+/)[0]}`);
}
```

- **가장 위험한 Step입니다.** 여기서 회고가 깨지면 원인은 하네스가 아니라
  `ReflectionAgent`와 삭제한 코드의 동작 차이입니다. 두 파일을 나란히 두고 대조하세요.
- 체크: Step 0 시나리오 전 과정 동작 + `npx prisma studio`의 `AgentRun`에 1건 생성
  (`agentId='reflection'`, `ok=true`, `summary` 채워짐)

### Step 7 — 정리
`reflection.service.ts`의 `SYSTEM`을 `reflection.prompt.ts`로,
`parse()`를 `infra/llm/json-parse.ts`로 옮기고 `completeJson<T>` 도입.
- 체크: Step 0 시나리오 동작

**Step 6까지 끝나면 두 번째 봇은 폴더 하나 + `agents.module.ts` 한 줄이 됩니다.**

---

## 7. 이후 구현 순서

| 순서 | 대상 | 검증되는 것 |
|---|---|---|
| 1 | 회고 하네스 정리 (§6) | 하네스 골격 + A유형 |
| 2 | 시세 조회 (C유형) | 외부 API + 파서 + 캐시. LLM 없이 하네스만 검증 |
| 3 | 트레이딩 복기 (A+C) | 봇이 서비스를 공유하는 패턴 |
| 4 | 생활비서 (B유형) | **스케줄 트리거 + oneway 채널.** 하네스의 v1 대비 개선점이 여기서 증명됨 |
| 5 | 리서치 1토픽 (B유형) | config 기반 봇 복제 |
| 6 | 학습도우미봇 (F유형) | `AgentResult` 설계가 실제로 쓸 만한지 |
| 7 | 커리큘럼 도우미 (E유형) | 장기 상태 + 세션 재개 |
| 8 | 리서치 나머지 8토픽 | config만 추가 |
| 9 | 툴루프 (D유형) | 마지막. standalone 스크립트 선행 필수 |

4번(생활비서)까지 가면 하네스가 맞는지 틀렸는지 판정됩니다.
그 전까지는 하네스를 더 정교하게 만들지 말고, 4번에서 나온 문제로 고칩니다.
