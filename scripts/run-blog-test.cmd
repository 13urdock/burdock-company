@echo off
chcp 65001 >nul
cd /d "%~dp0.."
if defined ANTHROPIC_API_KEY (echo [env] system ANTHROPIC_API_KEY: set> data\blog-test.log) else (echo [env] system ANTHROPIC_API_KEY: none> data\blog-test.log)
echo ===== blog-images =====>> data\blog-test.log
call npx ts-node scripts/blog-images.ts >> data\blog-test.log 2>&1
echo ===== naver-write-post --keep =====>> data\blog-test.log
call npx ts-node scripts/naver-write-post.ts --keep >> data\blog-test.log 2>&1
echo ===== DONE =====>> data\blog-test.log
