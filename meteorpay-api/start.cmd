@echo off
setlocal
cd /d "%~dp0"

if not exist "node_modules\express" (
  echo Installing dependencies...
  call npm install || goto :fail
)

if not exist "data\meteorpay.db" (
  echo Initialising the database...
  call npm run init || goto :fail
  echo.
  echo   No accounts exist yet. Create the owner account in another window:
  echo     npm run admin:create -- --phone 9123456789 --password "a long unique password" --name Owner
  echo.
)

rem Open the back office once the server has had a moment to boot.
start "" cmd /c "timeout /t 3 >nul & start "" http://127.0.0.1:4000/admin"

echo.
echo   MeteorPay is starting. Keep this window open.
echo   App        http://127.0.0.1:4000/
echo   Back office http://127.0.0.1:4000/admin
echo.
node src\server.js
goto :eof

:fail
echo.
echo Startup failed. See the messages above.
pause
