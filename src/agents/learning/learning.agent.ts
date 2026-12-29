import { Injectable } from '@nestjs/common';
import { execFile } from 'child_process';
import {
  Agent,
  AgentContext,
  AgentResult,
  AgentRoute,
  Capability,
  CommandInput,
  Trigger,
} from '../../core/agent/agent.types';
import { RunLogService } from '../../core/runlog/runlog.service';
import { Day, getDay } from '../../core/time/day-boundary';
import { LlmService } from '../../infra/llm/llm.service';
import {
  checkRange,
  hasNoDateHint,
  parseDateRange,
} from '../../shared/reflection/date-range';
import { buildLearningSystemPrompt } from './learning.prompt';
import {
  collectRuns,
  formatMaterial,
  formatSources,
  isEmpty,
} from './learning.material';
import { settings } from '../../config/settings';
import { errorMessage } from '../../shared/unknown';

export const LEARNING_ROUTE: AgentRoute = {
  intent: 'learning',
  topic: 'study',
  capability:
    '하루 동안 한 코딩(구현 흐름·오류 처리·디버깅 과정)과 리서치(알고 싶었던 것·결론·출처)를 #학습 에 풀어서 설명. "오늘 한 거 설명해줘", "어제 뭐 했는지 정리해줘".',
};

/**
 * 학습 설명 스킬. 재료(그날 AgentRun + git 커밋)를 모아 LLM 에게 설명을 쓰게 하고,
 * 리서치 출처 목록은 LLM 이 아니라 코드가 붙인다 (빠뜨리거나 지어내지 않게).
 */
@Injectable()
export class LearningAgent implements Agent<
  CommandInput,
  { date: string; research: number; coding: number }
> {
  readonly id = 'learning';
  readonly name = '학습 설명';
  readonly triggers: Trigger[] = [
    { kind: 'command', name: '!학습', argHint: '[오늘|어제|12/9]' },
    // 매일 밤 #학습 자동 설명. 시간은 .env LEARNING_CRON 으로 바꿀 수 있음 (기본 23:30, Asia/Seoul)
    {
      kind: 'schedule',
      cron: settings.learning.cron,
      label: 'nightly',
    },
  ];
  readonly needs: Capability[] = ['llm'];
  readonly route = LEARNING_ROUTE;

  constructor(
    private readonly runlog: RunLogService,
    private readonly llm: LlmService,
  ) {}

  async run(
    ctx: AgentContext<CommandInput>,
  ): Promise<AgentResult<{ date: string; research: number; coding: number }>> {
    const query = (ctx.input.text ?? ctx.input.args ?? '').trim();
    const today = ctx.day.dateString;
    /** 스케줄 실행이면 알릴 게 없을 때 아무것도 안 보낸다 (스팸 필터, 하네스 규약 10) */
    const scheduled = (ctx.input as { scheduled?: boolean }).scheduled === true;

    // 1) 어느 날 — 하루만. 기간 말이 없으면 오늘
    const parsed =
      parseDateRange(query, today) ??
      (hasNoDateHint(query.replace(/학습|설명|정리|한\s*거|한\s*것|했/g, ''))
        ? { from: today, to: today, label: '오늘' }
        : null);
    if (!parsed) {
      await ctx.channel.send(
        '어느 날 걸 설명할지 모르겠어. `!학습` (오늘) · `!학습 어제` · `!학습 12/9`',
      );
      return {
        ok: false,
        summary: `날짜 해석 실패: ${query}`,
        error: 'BAD_INPUT',
      };
    }
    const checked = checkRange(parsed, today);
    if ('error' in checked) {
      await ctx.channel.send(checked.error);
      return { ok: false, summary: checked.error, error: 'BAD_INPUT' };
    }
    if (checked.range.from !== checked.range.to) {
      await ctx.channel.send('학습 설명은 하루 단위로만 해. 예: `!학습 12/9`');
      return {
        ok: false,
        summary: '기간 대신 하루만 가능',
        error: 'BAD_INPUT',
      };
    }
    const date = checked.range.from;
    const day = dayOf(date);

    // 2) 재료. 실행 로그 실패는 throw (재료의 중심), git 은 실패해도 로그만으로 진행
    const rows = await this.runlog.findByDay(day);
    const material = collectRuns(rows);
    const gitLog = await gitLogOf(process.cwd(), day).catch((e) => {
      ctx.log(`git log 실패 (커밋 없이 진행): ${errorMessage(e)}`);
      return '';
    });
    if (isEmpty(material, gitLog)) {
      if (scheduled)
        return {
          ok: true,
          summary: `${date} 기록 없음 (스케줄, 조용히 건너뜀)`,
          data: { date, research: 0, coding: 0 },
        };
      await ctx.channel.send(
        `${date} 에는 설명할 기록이 없어 (봇 실행 로그도, 커밋도 없음).`,
      );
      return {
        ok: true,
        summary: `${date} 기록 없음`,
        data: { date, research: 0, coding: 0 },
      };
    }

    // 3) 설명 쓰기 (길어서 max_tokens 넉넉히. 잘리면 표시)
    await ctx.channel.send(
      `📖 ${date} 정리 중... (코딩 봇 ${material.coding.length} · 리서치 ${material.research.length} · 커밋 ${gitLog ? gitLog.split('\n').filter((l) => /^[0-9a-f]{7,} /.test(l)).length : 0})`,
    );
    const text = await this.llm.complete(
      buildLearningSystemPrompt(date),
      formatMaterial(material, gitLog),
      settings.learning.maxTokens,
    );
    if (!text.trim()) throw new Error('LLM 이 빈 설명을 돌려줌');

    await ctx.channel.send(text.trim());
    const sources = formatSources(material);
    if (sources) await ctx.channel.send(sources);

    return {
      ok: true,
      summary: `${date} 학습 설명 (코딩 ${material.coding.length}, 리서치 ${material.research.length})`,
      data: {
        date,
        research: material.research.length,
        coding: material.coding.length,
      },
    };
  }
}

/** 'YYYY-MM-DD' → 그 날의 5AM~다음날 5AM */
function dayOf(date: string): Day {
  const [y, m, d] = date.split('-').map(Number);
  return getDay(new Date(y, m - 1, d, 12));
}

/** 그 하루 동안의 모든 브랜치 커밋 (메시지 본문 + 변경 파일 수) */
function gitLogOf(repo: string, day: Day): Promise<string> {
  const args = [
    'log',
    '--all',
    '--no-merges',
    `--since=${day.start.toISOString()}`,
    `--until=${day.end.toISOString()}`,
    '--date=format:%H:%M',
    '--format=%h %ad %s%n%b',
    '--stat=100,60',
    '--stat-count=15',
  ];
  return new Promise((res, rej) =>
    execFile(
      'git',
      args,
      { cwd: repo, windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
      (err, out, errOut) =>
        err ? rej(new Error((errOut || err.message).trim())) : res(out),
    ),
  );
}
