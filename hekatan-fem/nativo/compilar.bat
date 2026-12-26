@echo off
rem Motor NATIVO de Hekatan Struct (escritorio): el mismo C++ del WASM + Intel MKL PARDISO  ->  nativo\hekatan_struct_nativo.exe
rem MKL se carga en ejecucion (mkl_rt.2.dll; variable HK_MKL_DLL o PATH). MSVC 2022 x64.
call "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul
cd /d "%~dp0.."
set S=src\cpp
cl /nologo /O2 /fp:precise /EHsc /std:c++17 /bigobj /DHK_PARDISO /D_USE_MATH_DEFINES /I %S%\eigen /I %S% ^
  nativo\main_nativo.cpp %S%\deform.cpp %S%\utils\feHelpers.cpp %S%\utils\getGlobalStiffnessMatrix.cpp ^
  %S%\utils\getLocalStiffnessMatrix.cpp %S%\utils\getTransformationMatrix.cpp %S%\utils\shellQ4.cpp ^
  %S%\utils\shellQ4_DKMQ.cpp %S%\utils\shellThin.cpp %S%\utils\drillingHughesBrezzi.cpp ^
  /Fo:nativo\obj\ /Fe:nativo\hekatan_struct_nativo.exe /link /NOLOGO
