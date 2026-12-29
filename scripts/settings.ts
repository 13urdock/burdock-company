/**
 * 설정을 한눈에 보기. Discord·Notion 에 연결하지 않는다. 토큰·ID 는 값을 찍지 않는다.
 *
 *   npm run settings                 지금 적용되는 값, 빠진 키, 코드가 읽지 않는 키
 *   npm run settings -- --example    src/config/settings.ts 를 보고 .env.example 을 다시 만든다
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as dotenv from 'dotenv';
import { renderEnvExample, renderStatus } from '../src/config/describe';
import { envKeys, SCRIPT_KEYS, settingsProblems } from '../src/config/settings';

const root = join(__dirname, '..');
if (process.argv.includes('--example')) {
  writeFileSync(join(root, '.env.example'), renderEnvExample(envKeys, SCRIPT_KEYS));
  console.log('.env.example 을 다시 만들었음');
} else {
  const file = join(root, '.env');
  const inFile = existsSync(file) ? Object.keys(dotenv.parse(readFileSync(file))) : [];
  console.log(renderStatus(envKeys, SCRIPT_KEYS, settingsProblems, process.env, inFile));
}
