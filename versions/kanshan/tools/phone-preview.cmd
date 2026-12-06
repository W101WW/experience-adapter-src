@echo off
setlocal
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 (
  echo 这台电脑需要 Node.js 才能通过 Wi-Fi 预览。也可以把手机版 HTML 直接发到手机，用浏览器打开。
  pause
  exit /b 1
)
node "%~dp0phone-preview.cjs"
if errorlevel 1 pause
