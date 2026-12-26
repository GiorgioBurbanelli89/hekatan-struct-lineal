@echo off
rem Hekatan Struct de escritorio (motor nativo + Intel MKL PARDISO). Uso: abrir.bat [ejemplo]
set T=%1
if "%T%"=="" set T=edificio-con-muros
start "" "%~dp0bin\Release\net8.0-windows\win-x64\HekatanStruct.exe" --t %T%
