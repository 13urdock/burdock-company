import { AgentContext } from '../agent.types';

/** A유형 공통: 미리보기 → 확인(yes/no) → 저장 */
export async function previewConfirmSave<T>(
  ctx: AgentContext<any>,
  opts: {
    preview: string;
    question: string;
    onCancel?: string;
    onTimeout?: string;
    /** 버튼 대기 시간. 생략하면 채널 기본값(60초). */
    timeoutMs?: number;
    save: () => Promise<T>;
  },
): Promise<
  { saved: false; reason: 'cancel' | 'timeout' } | { saved: true; value: T }
> {
  await ctx.channel.send(opts.preview);
  const a = await ctx.channel.ask({
    type: 'yesno',
    question: opts.question,
    timeoutMs: opts.timeoutMs,
  });

  if (a.status !== 'answered' || a.value !== 'yes') {
    const timedOut = a.status === 'timeout';
    await ctx.channel.send(
      timedOut
        ? (opts.onTimeout ?? '타임아웃. 다시 명령해줘.')
        : (opts.onCancel ?? '취소했어.'),
    );
    return { saved: false, reason: timedOut ? 'timeout' : 'cancel' };
  }
  return { saved: true, value: await opts.save() };
}
