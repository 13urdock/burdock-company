import { Controller, Post, Get, Body, Delete } from '@nestjs/common';
import { EntriesService} from './entries.service';

@Controller('entries')
export class EntriesController {
  constructor(private entriesService: EntriesService) {}

  @Post()
  create(@Body('content') content: string) {
    return this.entriesService.create(content);
  }

  @Get('today')
  findToday() {
    return this.entriesService.findToday();
  }

  @Delete('today')
  clearToday() {
    return this.entriesService.clearToday();
  }
}
