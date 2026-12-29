import { Injectable, Logger } from '@nestjs/common';
import { settings } from '../../config/settings';
import { OutletHub } from '../io/outlet-hub';
import { errorMessage } from '../../shared/unknown';

/** 오류·경고를 #알림 자리로 보낸다. 자리가 없거나 전송 실패해도 throw 하지 않는다. */
@Injectable()
export class AlertNotifier {
  private readonly logger = new Logger('Alert');
  private readonly lastSent = new Map<string, number>();

  constructor(private readonly outlets: OutletHub) {}

  async notify(text: string): Promise<void> {
    const now = Date.now();
    const last = this.lastSent.get(text);
    if (last && now - last < settings.alerts.dedupeMs) {
      this.logger.debug(`중복 알림 생략: ${text.slice(0, 60)}`);
      return;
    }
    this.lastSent.set(text, now);
    this.logger.warn(text);
    try {
      await this.outlets.alert(text);
    } catch (e) {
      this.logger.error(`#알림 전송 실패: ${errorMessage(e)}`);
    }
  }
}
