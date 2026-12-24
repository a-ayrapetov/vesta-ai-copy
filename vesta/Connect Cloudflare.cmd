@echo off
cd /d "%~dp0"
echo.
echo  A Cloudflare page opens in your browser. Press Authorize there, then come back.
echo.
call node_modules\.bin\wrangler.cmd login
call node_modules\.bin\wrangler.cmd whoami
echo.
pause
