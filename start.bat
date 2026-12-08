@echo off
chcp 65001 >nul
cd /d %~dp0
echo ============================================
echo  漫画汉化器 M1 - 启动中
echo ============================================
start "comic-backend" cmd /k "cd /d %~dp0 && python -m uvicorn backend.main:app --host 127.0.0.1 --port 8018"
timeout /t 3 >nul
start "" "http://127.0.0.1:5183"
cd frontend
npm run dev
pause
