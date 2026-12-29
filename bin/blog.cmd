@echo off
setlocal
chcp 65001 >nul
rem Runs from anywhere: works in the project root, then returns to the original folder.
rem Same bot as "!blog" on Discord. Usage: blog [write^|images^|post^|all^|login] [topic or folder]
rem Keep this file ASCII-only. Non-ASCII text after chcp breaks cmd parsing.
pushd "%~dp0.." || (echo [blog] project root not found & exit /b 1)
call npx ts-node scripts/blog.ts %*
set "RC=%ERRORLEVEL%"
popd
exit /b %RC%
