@echo off
set PORT=5173

echo Finding the process using a port %PORT%...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :%PORT% ^| findstr LISTENING') do (
    echo Terminate the process with the PID %%a, using the port %PORT%...
    taskkill /F /PID %%a
)

echo Ready.
pause
