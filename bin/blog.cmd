@echo off
setlocal
chcp 65001 >nul
rem Runs from anywhere: works in the project root, then returns to the original folder.
rem Keep this file ASCII-only. Non-ASCII text after chcp breaks cmd parsing.
pushd "%~dp0.." || (echo [blog] project root not found & exit /b 1)

set "SUB=%~1"
set "REST="
:collect
shift
if "%~1"=="" goto dispatch
set "REST=%REST% %1"
goto collect

:dispatch
if /i "%SUB%"=="images" (call npx ts-node scripts/blog-images.ts%REST% & goto end)
if /i "%SUB%"=="post"   (call npx ts-node scripts/naver-write-post.ts%REST% & goto end)
if /i "%SUB%"=="all"    (call npx ts-node scripts/blog-images.ts && call npx ts-node scripts/naver-write-post.ts%REST% & goto end)
if /i "%SUB%"=="login"  (call npx ts-node scripts/naver-login.ts & goto end)
echo usage:
echo   blog images [--only DIR] [--force]          prepare thumbnail/images
echo   blog post   [--keep] [--dry-run] [--only DIR]  save drafts to Naver
echo   blog all    [--keep]                         images, then post
echo   blog login                                   refresh Naver session
echo drafts folder: %CD%\src\blog
cmd /c exit 1

:end
set "RC=%ERRORLEVEL%"
popd
exit /b %RC%
