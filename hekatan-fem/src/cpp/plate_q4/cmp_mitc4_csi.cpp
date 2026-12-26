// MITC4 + Wilson (plateFormulations 0) contra el Shell-Thick de CSI (8), numero a numero, en el elemento de muro del
// edificio (0.5 x 0.5 m, t = 0.25 m, E = 22805415 kPa, nu = 0.2).   bash: ver cabecera de build_test_wilson_csi.sh
#include <cstdio>
#include <cmath>
#include <vector>
#include <Eigen/Dense>
#include "../data-model.h"
Eigen::MatrixXd getLocalStiffnessMatrixShellQ4(const std::vector<Node> &nodes, const ElementInputs &ei, int index);
using Eigen::MatrixXd;
static MatrixXd flex(const MatrixXd &K24) { MatrixXd Kb(12, 12); for (int a = 0; a < 4; a++) for (int b = 0; b < 4; b++) for (int c = 0; c < 3; c++) for (int d = 0; d < 3; d++) Kb(3 * a + c, 3 * b + d) = K24(6 * a + 2 + c, 6 * b + 2 + d); return Kb; }
int main(int argc, char **argv)
{
    const double a = argc > 1 ? atof(argv[1]) : 0.5, b = argc > 2 ? atof(argv[2]) : 0.5, t = argc > 3 ? atof(argv[3]) : 0.25;
    std::vector<Node> nd = {{0, 0, 0}, {a, 0, 0}, {a, b, 0}, {0, b, 0}};
    ElementInputs ei; ei.elasticities[0] = 22805415; ei.poissonsRatios[0] = 0.2; ei.thicknesses[0] = t; ei.densities[0] = 0;
    ei.plateFormulations[0] = 0; const MatrixXd K0 = flex(getLocalStiffnessMatrixShellQ4(nd, ei, 0));
    ei.plateFormulations[0] = 8; const MatrixXd K8 = flex(getLocalStiffnessMatrixShellQ4(nd, ei, 0));
    const char *nom[3] = {"w ", "tx", "ty"};
    std::printf("elemento %.3g x %.3g, t = %.3g   (gdl por nudo: w, thx, thy)\n", a, b, t);
    std::printf("fila del nudo 1 (los 12 terminos de cada gdl): MITC4+Wilson | CSI | dif %%\n");
    for (int i = 0; i < 3; i++) for (int j = 0; j < 12; j++) {
        const double m = K0(i, j), c = K8(i, j);
        if (std::abs(m) + std::abs(c) < 1e-6 * K8.cwiseAbs().maxCoeff()) continue;
        std::printf("  K[%s1, %s%d]  %14.4f  %14.4f  %+8.3f %%\n", nom[i], nom[j % 3], j / 3 + 1, m, c, (m - c) / std::abs(c) * 100);
    }
    Eigen::SelfAdjointEigenSolver<MatrixXd> e0(K0), e8(K8);
    std::printf("valores propios (12; 3 de solido rigido = 0): MITC4+Wilson | CSI | dif %%\n");
    for (int i = 0; i < 12; i++) { const double m = e0.eigenvalues()(i), c = e8.eigenvalues()(i); std::printf("  %2d  %14.4f  %14.4f  %s\n", i + 1, m, c, std::abs(c) > 1e-3 ? (std::to_string((m - c) / c * 100) + " %").c_str() : "rigido"); }
    std::printf("norma: |K0-K8|_F / |K8|_F = %.4f %%   max|dif| / max|K8| = %.4f %%\n", (K0 - K8).norm() / K8.norm() * 100, (K0 - K8).cwiseAbs().maxCoeff() / K8.cwiseAbs().maxCoeff() * 100);
    // modos del CSI vistos por MITC4: energia relativa v^T K0 v / v^T K8 v
    std::printf("energia de MITC4 en cada modo propio del CSI (1 = igual):\n");
    for (int i = 3; i < 12; i++) { const Eigen::VectorXd v = e8.eigenvectors().col(i); std::printf("  modo %2d (lambda %.2f): %.5f\n", i + 1, e8.eigenvalues()(i), v.dot(K0 * v) / e8.eigenvalues()(i)); }
    return 0;
}
