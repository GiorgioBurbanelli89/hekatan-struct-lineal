#pragma once
// Intel MKL PARDISO para el motor NATIVO de Hekatan Struct (escritorio). Solo se compila con /DHK_PARDISO.
// Se carga mkl_rt.2.dll en tiempo de ejecucion (LoadLibrary): no hacen falta cabeceras ni .lib de MKL.
//   ruta: variable de entorno HK_MKL_DLL, o "mkl_rt.2.dll" en el PATH / junto al ejecutable.
#include <Eigen/Sparse>
#include <string>
#include <vector>
#include <chrono>
#include <cstdlib>
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>

typedef void (*hk_pardiso_fn)(void *pt, const int *maxfct, const int *mnum, const int *mtype, const int *phase, const int *n,
                              const double *a, const int *ia, const int *ja, int *perm, const int *nrhs, int *iparm,
                              const int *msglvl, double *b, double *x, int *error);

inline hk_pardiso_fn hkPardisoCargar(std::string &msg)
{
    static hk_pardiso_fn fn = nullptr;
    static bool intentado = false;
    if (intentado) return fn;
    intentado = true;
    const char *env = std::getenv("HK_MKL_DLL");
    HMODULE h = LoadLibraryA(env && *env ? env : "mkl_rt.2.dll");
    if (!h) { msg = "PARDISO: no se pudo cargar mkl_rt.2.dll (HK_MKL_DLL)"; return nullptr; }
    fn = (hk_pardiso_fn)GetProcAddress(h, "pardiso");
    if (!fn) msg = "PARDISO: mkl_rt.2.dll no exporta 'pardiso'";
    return fn;
}

// K simetrica (se usa su triangulo superior). Devuelve true si PARDISO resolvio.
inline bool hkPardisoSolve(const Eigen::SparseMatrix<double> &K, const Eigen::VectorXd &F, Eigen::VectorXd &X, std::string &msg)
{
    hk_pardiso_fn pardiso = hkPardisoCargar(msg);
    if (!pardiso) return false;
    const auto t0 = std::chrono::steady_clock::now();
    const int n = (int)K.rows();
    // CSR del triangulo superior con indices base 1, columnas ascendentes y diagonal SIEMPRE presente
    Eigen::SparseMatrix<double, Eigen::RowMajor> U = K.triangularView<Eigen::Upper>();
    U.makeCompressed();
    std::vector<int> ia(n + 1), ja; std::vector<double> a;
    ja.reserve(U.nonZeros() + n); a.reserve(U.nonZeros() + n);
    for (int i = 0; i < n; ++i)
    {
        ia[i] = (int)ja.size() + 1;
        bool diag = false;
        for (Eigen::SparseMatrix<double, Eigen::RowMajor>::InnerIterator it(U, i); it; ++it)
        {
            if (it.col() == i) diag = true;
            else if (it.col() > i && !diag) { ja.push_back(i + 1); a.push_back(0.0); diag = true; }
            ja.push_back((int)it.col() + 1); a.push_back(it.value());
        }
        if (!diag) { ja.push_back(i + 1); a.push_back(0.0); }
    }
    ia[n] = (int)ja.size() + 1;
    void *pt[64] = {nullptr};
    int iparm[64] = {0};
    iparm[0] = 1;   // no usar los valores por defecto
    iparm[1] = 2;   // ordenamiento METIS
    iparm[7] = 2;   // pasos de refinamiento iterativo
    iparm[9] = 8;   // perturbacion de pivotes 1e-8 (indefinida)
    iparm[12] = 0;
    iparm[17] = -1; // devolver nnz del factor
    iparm[34] = 0;  // indices base 1
    const int maxfct = 1, mnum = 1, mtype = -2, nrhs = 1, msglvl = 0;
    int error = 0, phase = 13;
    X.resize(n);
    Eigen::VectorXd B = F;
    std::vector<int> perm(n, 0);
    pardiso(pt, &maxfct, &mnum, &mtype, &phase, &n, a.data(), ia.data(), ja.data(), perm.data(), &nrhs, iparm, &msglvl, B.data(), X.data(), &error);
    const int nnzL = iparm[17];
    int err2 = 0; phase = -1;
    pardiso(pt, &maxfct, &mnum, &mtype, &phase, &n, a.data(), ia.data(), ja.data(), perm.data(), &nrhs, iparm, &msglvl, B.data(), X.data(), &err2);
    const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    msg = "PARDISO (MKL) n=" + std::to_string(n) + " nnz(K sup)=" + std::to_string(a.size()) + " nnz(L)=" + std::to_string(nnzL) +
          " error=" + std::to_string(error) + " " + std::to_string(ms) + " ms";
    return error == 0;
}
