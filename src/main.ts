import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { settings, settingsProblems } from './config/settings';

async function bootstrap() {
  for (const p of settingsProblems) new Logger('Settings').warn(p);
  const app = await NestFactory.create(AppModule);
  await app.listen(settings.server.port);
}
void bootstrap();
