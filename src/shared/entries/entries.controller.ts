import {
  BadRequestException,
  Controller,
  Post,
  Get,
  Body,
  Delete,
  Query,
} from '@nestjs/common';
import { EntriesService, ENTRY_KINDS } from './entries.service';
import type { EntryKind } from './entries.service';
import { getDay } from '../../core/time/day-boundary';

function toKind(kind?: string): EntryKind {
  if (kind === undefined || kind === '') return 'reflection';
  if (!(ENTRY_KINDS as readonly string[]).includes(kind)) {
    throw new BadRequestException(`kind 는 ${ENTRY_KINDS.join(' | ')} 중 하나`);
  }
  return kind as EntryKind;
}

@Controller('entries')
export class EntriesController {
  constructor(private entriesService: EntriesService) {}

  @Post()
  create(@Body('content') content: string, @Body('kind') kind?: string) {
    return this.entriesService.create(content, toKind(kind));
  }

  @Get('today')
  findToday(@Query('kind') kind?: string) {
    return this.entriesService.findToday(toKind(kind), getDay());
  }

  @Delete('today')
  clearToday(@Query('kind') kind?: string) {
    return this.entriesService.clearToday(toKind(kind), getDay());
  }
}
