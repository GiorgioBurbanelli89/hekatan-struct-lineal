# Hekatan Struct de escritorio (26-dic-2026)
Ventana WPF + WebView2 con la interfaz web de Struct. El estático lo resuelve `motor\hekatan_struct_nativo.exe`
(el mismo C++ del WASM, compilado con MSVC, + Intel MKL PARDISO); el título de la ventana muestra la línea de PARDISO.

1. Motor: `hekatan-fem\nativo\compilar.bat`
2. Web: `cd examples && npx vite build --outDir C:/hk_v4/struct_dist --emptyOutDir --base ./` y copiar a `bin\Release\net8.0-windows\win-x64\web`
3. Ventana: `dotnet build -c Release` (aquí)
4. Abrir: `abrir.bat [ejemplo]` · opciones del exe: `--web CARPETA --t ejemplo --mkl ruta\mkl_rt.2.dll --wasm`

- `lib/` (no va en git): `Microsoft.Web.WebView2.Core.dll`, `Microsoft.Web.WebView2.Wpf.dll` y `runtimes/win-x64/native/WebView2Loader.dll`, del paquete NuGet Microsoft.Web.WebView2.
- MKL: busca `motor\mkl_rt.2.dll` y luego `%APPDATA%\Python\Library\bin\mkl_rt.2.dll`; sin MKL el motor nativo usa LDLT.
- Puente: la página llama a `globalThis.__hekatanNativo` (`hekatan-fem/src/deformCpp.ts`) → POST a
  `https://hekatanstruct-nativo.local/deform` → `Program.cs` lo pasa al motor. Si falla, sigue el WASM.
- Solo el estático va por el motor nativo; modal y demás siguen en WASM.
