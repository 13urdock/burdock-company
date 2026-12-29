import * as fs from 'fs';
import * as path from 'path';
import { CANVAS } from '../../infra/browser/html-to-png';

const FONT_LINK =
  '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700;800;900&display=block" rel="stylesheet">';

function esc(s: string) {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
  );
}

function toDataUri(file: string) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const mime =
    ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
}

/** 썸네일 고정 템플릿: 1:1, 사진 배경, 왼쪽 아래 흰 제목 */
export function thumbnailHtml(photoFile: string, title: string): string {
  // 제목 길이에 따라 글자 크기만 조정(레이아웃은 고정)
  const len = title.length;
  const fontSize = len <= 14 ? 96 : len <= 22 ? 84 : len <= 32 ? 72 : 60;
  return `<!doctype html><html><head><meta charset="utf-8">${FONT_LINK}
<style>
  html,body{margin:0;width:${CANVAS}px;height:${CANVAS}px;overflow:hidden;background:#111}
  .bg{position:absolute;inset:0;background:url('${toDataUri(photoFile)}') center/cover no-repeat}
  .shade{position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.72) 0%,rgba(0,0,0,.35) 38%,rgba(0,0,0,0) 62%)}
  .title{position:absolute;left:72px;right:120px;bottom:84px;color:#fff;
    font-family:'Noto Sans KR','Malgun Gothic','Apple SD Gothic Neo',sans-serif;font-weight:800;
    font-size:${fontSize}px;line-height:1.24;letter-spacing:-0.02em;word-break:keep-all;
    text-shadow:0 2px 18px rgba(0,0,0,.35);text-align:left}
</style></head><body><div class="bg"></div><div class="shade"></div>
<div class="title">${esc(title)}</div></body></html>`;
}
