// GENERADO por nativo/generar.py (dentro de compilar.bat) a partir de la firma de deform() en src/cpp/deform.cpp. NO editar.
// Motor NATIVO de Hekatan Struct: el MISMO C++ que el WASM, compilado con MSVC y resuelto con Intel MKL PARDISO.
//   hekatan_struct_nativo.exe ENTRADA.bin SALIDA.bin
//   ENTRADA = int32 nargs, int32 alabeo, int32 nheap, double args[nargs], uint8 heap[nheap]  (la memoria del WASM tal cual)
//   SALIDA  = int32 nDef, int32 nRea, double def[nDef], double rea[nRea]
#include <cstdio>
#include <cstdlib>
#include <vector>
#include <cstdint>
extern "C" void set_shell_warp(int on);
extern "C" void deform(double *nodes_flat_ptr, int num_nodes, unsigned int *element_indices_ptr, int num_element_indices, unsigned int *element_sizes_ptr, int num_elements, int *support_keys_ptr, bool *support_values_ptr, int num_supports, int *load_keys_ptr, double *load_values_ptr, int num_loads, int *elasticity_keys_ptr, double *elasticity_values_ptr, int num_elasticities, int *area_keys_ptr, double *area_values_ptr, int num_areas, int *moi_z_keys_ptr, double *moi_z_values_ptr, int num_moi_z, int *moi_y_keys_ptr, double *moi_y_values_ptr, int num_moi_y, int *shear_mod_keys_ptr, double *shear_mod_values_ptr, int num_shear_mod, int *torsion_keys_ptr, double *torsion_values_ptr, int num_torsion, int *thickness_keys_ptr, double *thickness_values_ptr, int num_thickness, int *poisson_keys_ptr, double *poisson_values_ptr, int num_poisson, int *elasticitiesOrthogonal_keys_ptr, double *elasticitiesOrthogonal_values_ptr, int num_elasticitiesOrthogonal, int *shear_area_y_keys_ptr, double *shear_area_y_values_ptr, int num_shear_area_y, int *shear_area_z_keys_ptr, double *shear_area_z_values_ptr, int num_shear_area_z, double *springs_flat_ptr, int num_springs, int *plateForm_keys_ptr, int *plateForm_values_ptr, int num_plateForm, int *drillType_keys_ptr, int *drillType_values_ptr, int num_drillType, int *drillScale_keys_ptr, double *drillScale_values_ptr, int num_drillScale, int *memmod_keys_ptr, double *memmod_values_ptr, int num_memmods, int *bendmod_keys_ptr, double *bendmod_values_ptr, int num_bendmods, int *shellmod_keys_ptr, double *shellmod_values_ptr, int num_shellmods, int *localang_keys_ptr, double *localang_values_ptr, int num_localang, int *release_keys_ptr, bool *release_values_ptr, int num_releases, int etabs_wall_joint, int *diaph_keys_ptr, double *diaph_values_ptr, int num_diaph, int solid_incompatible, double **deformations_data_ptr_out, int *deformations_size_out, double **reactions_data_ptr_out, int *reactions_size_out, int *endoff_keys_ptr, double *endoff_values_ptr, int num_endoff);
static std::vector<double> A; static std::vector<unsigned char> H;
template <class T> static T *P(int i) { const size_t o = (size_t)A[i]; return o ? (T *)(H.data() + o) : (T *)H.data(); }
int main(int argc, char **argv)
{
    if (argc < 3) { std::printf("uso: hekatan_struct_nativo ENTRADA.bin SALIDA.bin\n"); return 2; }
    FILE *f = std::fopen(argv[1], "rb"); if (!f) return 3;
    int32_t h3[3]; if (std::fread(h3, 4, 3, f) != 3) return 4;
    if (h3[0] != 83) { std::printf("nargs %d != 83: el WASM y el nativo no son de la misma version\n", h3[0]); return 5; }
    A.resize(h3[0]); H.resize((size_t)h3[2] + 64);
    if (std::fread(A.data(), 8, A.size(), f) != A.size()) return 6;
    if (std::fread(H.data(), 1, (size_t)h3[2], f) != (size_t)h3[2]) return 7;
    std::fclose(f);
    set_shell_warp(h3[1]);
    double *defPtr = nullptr, *reaPtr = nullptr; int defN = 0, reaN = 0;
    deform(P<double>(0), (int)A[1], P<unsigned int>(2), (int)A[3], P<unsigned int>(4), (int)A[5], P<int>(6), P<bool>(7), (int)A[8], P<int>(9), P<double>(10), (int)A[11], P<int>(12), P<double>(13), (int)A[14], P<int>(15), P<double>(16), (int)A[17], P<int>(18), P<double>(19), (int)A[20], P<int>(21), P<double>(22), (int)A[23], P<int>(24), P<double>(25), (int)A[26], P<int>(27), P<double>(28), (int)A[29], P<int>(30), P<double>(31), (int)A[32], P<int>(33), P<double>(34), (int)A[35], P<int>(36), P<double>(37), (int)A[38], P<int>(39), P<double>(40), (int)A[41], P<int>(42), P<double>(43), (int)A[44], P<double>(45), (int)A[46], P<int>(47), P<int>(48), (int)A[49], P<int>(50), P<int>(51), (int)A[52], P<int>(53), P<double>(54), (int)A[55], P<int>(56), P<double>(57), (int)A[58], P<int>(59), P<double>(60), (int)A[61], P<int>(62), P<double>(63), (int)A[64], P<int>(65), P<double>(66), (int)A[67], P<int>(68), P<bool>(69), (int)A[70], (int)A[71], P<int>(72), P<double>(73), (int)A[74], (int)A[75], &defPtr, &defN, &reaPtr, &reaN, P<int>(80), P<double>(81), (int)A[82]);
    FILE *g = std::fopen(argv[2], "wb"); if (!g) return 8;
    int32_t o2[2] = {defPtr ? defN : 0, reaPtr ? reaN : 0};
    std::fwrite(o2, 4, 2, g);
    if (o2[0]) std::fwrite(defPtr, 8, o2[0], g);
    if (o2[1]) std::fwrite(reaPtr, 8, o2[1], g);
    std::fclose(g);
    return (o2[0] > 0) ? 0 : 9;
}
