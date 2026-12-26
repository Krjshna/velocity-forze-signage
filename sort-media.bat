@echo off
rem Sorts photos and videos in this folder into Images\ and Videos\
setlocal
cd /d "%~dp0"

if not exist "Images" mkdir "Images"
if not exist "Videos" mkdir "Videos"

set "moved=0"

call :sortGroup Images jpg jpeg png webp heic gif bmp tiff svg
call :sortGroup Videos mp4 mov mkv avi webm wmv flv 3gp m4v

echo.
echo Sorting Done - %moved% file(s) moved.
echo.
pause
exit /b 0

rem ---------------------------------------------------------------
:sortGroup
rem %1 = destination folder, remaining args = extensions
set "dest=%~1"
shift
:nextExt
if "%~1"=="" exit /b 0
for %%F in (*.%~1) do call :moveOne "%%F" "%dest%"
shift
goto nextExt

rem ---------------------------------------------------------------
:moveOne
rem %1 = file, %2 = destination folder
set "base=%~n1"
set "ext=%~x1"

if not exist "%dest%\%base%%ext%" (
    move /y "%~1" "%dest%" >nul
    set /a moved+=1
    exit /b 0
)

set "n=1"
:tryName
if not exist "%dest%\%base% (%n%)%ext%" (
    move /y "%~1" "%dest%\%base% (%n%)%ext%" >nul
    set /a moved+=1
    exit /b 0
)
set /a n+=1
goto tryName
