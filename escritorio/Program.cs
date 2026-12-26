// Hekatan Struct de ESCRITORIO (26-dic-2026). Ventana WPF + WebView2 con la interfaz web de Struct servida desde una
// carpeta local (https://hekatanstruct.local/ -> carpeta "web"). El estatico NO lo resuelve el WASM: la pagina llama a
// globalThis.__hekatanNativo (ver hekatan-fem/src/deformCpp.ts), que manda los argumentos de deform() y la memoria del
// WASM a https://hekatanstruct-nativo.local/deform; aqui se pasan a motor\hekatan_struct_nativo.exe (Intel MKL PARDISO).
//   HekatanStruct.exe [--web CARPETA] [--t ejemplo] [--mkl ruta\mkl_rt.2.dll] [--wasm]   (--wasm = sin motor nativo)
using System;
using System.Diagnostics;
using System.IO;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

static class Programa
{
    const string HOST = "hekatanstruct.local";
    static string motor, mkl, tmp;
    static Window win;
    static int llamadas;

    const string GANCHO = @"
(() => {
  const bin = (xhr) => { const t = xhr.responseText, n = t.length, u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = t.charCodeAt(i) & 255; return u; };
  globalThis.__hekatanNativoInfo = { llamadas: 0, ultima: '', ms: 0 };
  globalThis.__hekatanNativo = (args, heap, alabeo) => {
    try {
      const cab = new Int32Array([args.length, alabeo, heap.length]);
      const x = new XMLHttpRequest();
      x.open('POST', 'https://hekatanstruct-nativo.local/deform', false);
      x.overrideMimeType('text/plain; charset=x-user-defined');
      const t0 = performance.now();
      x.send(new Blob([cab, new Float64Array(args), heap]));
      if (x.status !== 200) { console.warn('[nativo] estado', x.status, x.responseText.slice(0, 200)); return null; }
      const u = bin(x), dv = new DataView(u.buffer), nD = dv.getInt32(0, true), nR = dv.getInt32(4, true);
      const def = new Float64Array(u.buffer.slice(8, 8 + 8 * nD)), rea = new Float64Array(u.buffer.slice(8 + 8 * nD, 8 + 8 * nD + 8 * nR));
      const I = globalThis.__hekatanNativoInfo; I.llamadas++; I.ms = performance.now() - t0; I.ultima = x.getResponseHeader('X-Hekatan-Solver') || '';
      return { def, rea };
    } catch (e) { console.warn('[nativo] fallo, sigue el WASM', e); return null; }
  };
})();";

    [STAThread]
    static void Main(string[] a)
    {
        string dir = AppContext.BaseDirectory, web = Path.Combine(dir, "web"), t = "edificio-con-muros";
        bool wasm = false;
        for (int i = 0; i < a.Length; i++)
        {
            if (a[i] == "--web" && i + 1 < a.Length) web = a[++i];
            else if (a[i] == "--t" && i + 1 < a.Length) t = a[++i];
            else if (a[i] == "--mkl" && i + 1 < a.Length) mkl = a[++i];
            else if (a[i] == "--wasm") wasm = true;
        }
        motor = Path.Combine(dir, "motor", "hekatan_struct_nativo.exe");
        if (mkl == null)
        {
            string[] c = { Path.Combine(dir, "motor", "mkl_rt.2.dll"), Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Python", "Library", "bin", "mkl_rt.2.dll") };
            foreach (var p in c) if (File.Exists(p)) { mkl = p; break; }
        }
        tmp = Path.Combine(Path.GetTempPath(), "HekatanStruct-" + Process.GetCurrentProcess().Id);
        Directory.CreateDirectory(tmp);
        var app = new Application();
        var wv = new WebView2();
        win = new Window { Title = "Hekatan Struct — escritorio" + (wasm ? " (WASM)" : " (motor nativo · Intel MKL PARDISO)"), Width = 1500, Height = 950, Content = wv };
        win.Loaded += async (s, e) =>
        {
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HekatanStructEscritorio"));
                await wv.EnsureCoreWebView2Async(env);
                var core = wv.CoreWebView2;
                core.SetVirtualHostNameToFolderMapping(HOST, web, CoreWebView2HostResourceAccessKind.Allow);
                if (!wasm && File.Exists(motor))
                {
                    await core.AddScriptToExecuteOnDocumentCreatedAsync(GANCHO);
                    core.AddWebResourceRequestedFilter("https://hekatanstruct-nativo.local/*", CoreWebView2WebResourceContext.All);
                    core.WebResourceRequested += (s2, ev) => Resolver(core, ev);
                }
                core.Navigate("https://" + HOST + "/workspace/index.html?t=" + Uri.EscapeDataString(t));
            }
            catch (Exception ex) { MessageBox.Show(ex.ToString(), "Hekatan Struct"); }
        };
        win.Closed += (s, e) => { try { Directory.Delete(tmp, true); } catch { } };
        app.Run(win);
    }

    static void Resolver(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs ev)
    {
        string cors = "Access-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: X-Hekatan-Solver\r\nCache-Control: no-store";
        try
        {
            if (ev.Request.Method != "POST" || ev.Request.Content == null) { ev.Response = core.Environment.CreateWebResourceResponse(null, 204, "No Content", cors); return; }
            string ent = Path.Combine(tmp, "e.bin"), sal = Path.Combine(tmp, "s.bin");
            using (var f = File.Create(ent)) ev.Request.Content.CopyTo(f);
            var psi = new ProcessStartInfo(motor, "\"" + ent + "\" \"" + sal + "\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
            if (mkl != null) psi.Environment["HK_MKL_DLL"] = mkl;
            var sw = Stopwatch.StartNew();
            string salida;
            using (var p = Process.Start(psi)) { p.ErrorDataReceived += (a, b) => { }; p.BeginErrorReadLine(); salida = p.StandardOutput.ReadToEnd(); p.WaitForExit(); if (p.ExitCode != 0) throw new Exception("motor nativo: codigo " + p.ExitCode); }
            string linea = "";
            foreach (var l in salida.Split('\n')) if (l.Contains("PARDISO")) linea = l.Trim();
            llamadas++;
            win.Title = "Hekatan Struct — escritorio · " + (linea.Length > 0 ? linea.Replace("deform: ", "") : "motor nativo (sin PARDISO: LDLT)") + " · total " + sw.ElapsedMilliseconds + " ms · llamada " + llamadas;
            var ms = new MemoryStream(File.ReadAllBytes(sal));
            ev.Response = core.Environment.CreateWebResourceResponse(ms, 200, "OK", "Content-Type: application/octet-stream\r\nX-Hekatan-Solver: " + linea.Replace("\r", "") + "\r\n" + cors);
        }
        catch (Exception ex)
        {
            ev.Response = core.Environment.CreateWebResourceResponse(new MemoryStream(System.Text.Encoding.UTF8.GetBytes(ex.Message)), 500, "Error", cors);
        }
    }
}
