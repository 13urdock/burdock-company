import { Injectable, Logger } from '@nestjs/common';
import { EntriesService } from '../../shared/entries/entries.service';
import { agentContext } from '../agent/agent-context';
import { AgentRegistry } from '../agent/agent.registry';
import { AgentRunner } from '../agent/agent.runner';
import type { CommandInput, PostInput } from '../agent/agent.types';
import { RouterService } from '../router/router.service';
import { ActiveConversationService } from '../state/active-conversation.service';
import type { IncomingMessage } from './io.types';

/**
 * 모든 화면에서 들어온 글이 처음 지나는 곳. 어디서 왔는지는 모른다.
 * 게시판(포럼) 글이면 그 게시판을 맡은 봇에게. #메인 이면 라우터로. 그 외에는 명령어면 해당 봇, 아니면 회고 메모로 저장.
 */
@Injectable()
export class InboxService {
  private readonly logger = new Logger('Inbox');

  constructor(
    private readonly entries: EntriesService,
    private readonly registry: AgentRegistry,
    private readonly runner: AgentRunner,
    private readonly router: RouterService,
    private readonly conversations: ActiveConversationService,
  ) {}

  async receive(msg: IncomingMessage): Promise<void> {
    const matched = this.registry.matchCommand(msg.text);

    // 게시판 글의 댓글은 언제나 그 글을 맡은 봇에게. 메모로 저장하지 않는다
    const board = msg.post && this.registry.boardAgent(msg.post.topic);
    if (!matched && msg.post && board) {
      const { topic, ...post } = msg.post;
      const input: PostInput = {
        text: msg.text.trim(),
        post,
      };
      await this.runner.run(
        board,
        agentContext(board, this.logger, {
          userId: msg.userId,
          input,
          channel: msg.reply,
        }),
        `post:${topic}`,
      );
      return;
    }

    const waiting = this.conversations.get(msg.userId, msg.reply.id);

    if (!matched && waiting === 'reflection') {
      // 회고 봇이 여기서 대답을 기다리는 중이면, 명령어가 아닌 글은 메모가 아니라 "대화"로 저장 (F-3)
      const content = msg.text.trim();
      if (!content) return;
      await this.entries.create(content, 'reflection-chat');
      await msg.reply.send(
        '대화로 받았어. 「추가한 내용 반영해서 다시 정리」를 누르면 반영할게.',
      );
      return;
    }
    // 다른 봇(회고 수정 등)이 텍스트 대답을 기다리는 중이면, 그 봇이 직접 받는다 (Channel.ask).
    // 여기서 메모로 저장하거나 라우터로 보내면 대답이 두 번 처리된다.
    if (!matched && waiting) return;

    if (msg.isMain) return this.router.handle(msg);

    if (!matched) return this.saveEntry(msg);

    const { agent, command, args } = matched;
    const input: CommandInput = { args };
    await this.runner.run(
      agent,
      agentContext(agent, this.logger, {
        userId: msg.userId,
        input,
        channel: msg.reply,
      }),
      `command:${command}`,
    );
  }

  private async saveEntry(msg: IncomingMessage) {
    // 텍스트 없는 글(이미지만 등)은 조용히 무시. 답장으로 안내하면 시끄럽고, 답장이 안 되는 글도 있다
    const content = msg.text.trim();
    if (!content) return;
    await this.entries.create(content, 'reflection');
    await msg.reply.send('Entry saved successfully!');
  }
}
