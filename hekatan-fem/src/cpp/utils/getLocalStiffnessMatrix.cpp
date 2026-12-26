#include "plateDKT.h"
#include "plateDKQ.h"
#include "recuperacionJoints.h"
#include "plateWilsonCSI.h"
#include "../data-model.h"
#include <vector>
#include <cmath>
#include <Eigen/Dense>
#include <iostream>
#include <iomanip>
#include <stdexcept>
#include <string>

template <typename K, typename V>
V getMapValueOrDefault(const std::map<K, V> &map, const K &key, const V &defaultValue);
Eigen::MatrixXd getLocalStiffnessMatrixFrame(
    const std::vector<Node> &nodes,
    const ElementInputs &elementInputs,
    int index);
Eigen::MatrixXd getLocalStiffnessMatrixShell(
    const std::vector<Node> &nodes,
    const ElementInputs &elementInputs,
    int index);

Eigen::MatrixXd getLocalStiffnessMatrixInterface(
    const std::vector<Node> &nodes,
    const ElementInputs &elementInputs,
    int index);

// Shell Q4 (4-node) Mindlin-Reissner = ETABS Shell-Thick (DSE Wilson Ch10) — shellQ4.cpp
Eigen::MatrixXd getLocalStiffnessMatrixShellQ4(
    const std::vector<Node> &nodes,
    const ElementInputs &elementInputs,
    int index);

// Shell Thin (4-node) MZC Kirchhoff = ETABS Shell-Thin (DKE Wilson Ch10) — shellThin.cpp
Eigen::MatrixXd getLocalStiffnessMatrixShellQ4_DKMQ(
    const std::vector<Node> &nodes, const ElementInputs &elementInputs, int index);
Eigen::MatrixXd getLocalStiffnessMatrixShellThin(
    const std::vector<Node> &nodes,
    const ElementInputs &elementInputs,
    int index);

// Static condensation for releases (any DOF at node I or J)
// Supports two formats:
//   6 flags: [TI, M2I, M3I, TJ, M2J, M3J]  (legacy, rotational only)
//  12 flags: [FxI, FyI, FzI, TI, M2I, M3I, FxJ, FyJ, FzJ, TJ, M2J, M3J]  (all DOFs)
Eigen::MatrixXd applyReleases(const Eigen::MatrixXd &K, const std::vector<bool> &releases)
{
    std::vector<int> freed, retained;
    if (releases.size() >= 12) {
        // Full 12-flag format: maps directly to local DOFs 0-11
        for (int i = 0; i < 12; i++) {
            if (releases[i]) freed.push_back(i);
        }
    } else {
        // Legacy 6-flag format: [TI, M2I, M3I, TJ, M2J, M3J]
        // Maps to local DOFs: TI→3, M2I→4, M3I→5, TJ→9, M2J→10, M3J→11
        const int relDofs[] = {3, 4, 5, 9, 10, 11};
        for (int i = 0; i < 6 && i < (int)releases.size(); i++) {
            if (releases[i]) freed.push_back(relDofs[i]);
        }
    }
    if (freed.empty()) return K;

    for (int i = 0; i < 12; i++)
    {
        bool isFree = false;
        for (int f : freed) if (f == i) { isFree = true; break; }
        if (!isFree) retained.push_back(i);
    }

    int nr = retained.size(), nf = freed.size();
    Eigen::MatrixXd Kff(nf, nf), Krf(nr, nf), Kfr(nf, nr);
    for (int i = 0; i < nf; i++)
        for (int j = 0; j < nf; j++)
            Kff(i, j) = K(freed[i], freed[j]);
    for (int i = 0; i < nr; i++)
        for (int j = 0; j < nf; j++)
            Krf(i, j) = K(retained[i], freed[j]);
    for (int i = 0; i < nf; i++)
        for (int j = 0; j < nr; j++)
            Kfr(i, j) = K(freed[i], retained[j]);

    // Krr_condensed = Krr - Krf * inv(Kff) * Kfr
    Eigen::MatrixXd KffInv = Kff.inverse();
    Eigen::MatrixXd correction = Krf * KffInv * Kfr;

    Eigen::MatrixXd Kc = Eigen::MatrixXd::Zero(12, 12);
    for (int i = 0; i < nr; i++)
        for (int j = 0; j < nr; j++)
            Kc(retained[i], retained[j]) = K(retained[i], retained[j]) - correction(i, j);

    return Kc;
}

// Apply partial fixity springs: add spring stiffness to diagonal of K
// springs = [kFxI,kFyI,kFzI,kTI,kM2I,kM3I, kFxJ,kFyJ,kFzJ,kTJ,kM2J,kM3J]
// A spring value > 0 adds that stiffness to the diagonal entry for that DOF
Eigen::MatrixXd applyPartialFixitySprings(const Eigen::MatrixXd &K, const std::vector<double> &springs)
{
    Eigen::MatrixXd Ks = K;
    int n = std::min((int)springs.size(), 12);
    for (int i = 0; i < n; i++) {
        if (springs[i] > 1e-12) {
            Ks(i, i) += springs[i];
        }
    }
    return Ks;
}

Eigen::MatrixXd getLocalStiffnessMatrix(
    const std::vector<Node> &elementNodes,
    const ElementInputs &elementInputs,
    int elementIndex)
{
    if (elementNodes.size() == 2)
    {
        Eigen::MatrixXd K = getLocalStiffnessMatrixFrame(elementNodes, elementInputs, elementIndex);
        // Apply partial fixity springs (before releases)
        auto itSp = elementInputs.partialFixitySprings.find(elementIndex);
        if (itSp != elementInputs.partialFixitySprings.end()) {
            K = applyPartialFixitySprings(K, itSp->second);
        }
        // Apply releases (static condensation)
        auto it = elementInputs.momentReleases.find(elementIndex);
        if (it != elementInputs.momentReleases.end()) {
            K = applyReleases(K, it->second);
        }
        // El brazo rigido del end length offset, en LOCAL y DESPUES de las
        // liberaciones (la rotula queda en la cara interior del brazo, como en
        // CSI). Mismo orden que getLocalStiffnessMatrix.ts y frame.py.
        //   cara I (a +lrI del nudo I):  u2 = u2_I + lrI*r3    u3 = u3_I - lrI*r2
        //   cara J (a -lrJ del nudo J):  u2 = u2_J - lrJ*r3    u3 = u3_J + lrJ*r2
        auto itEo = elementInputs.endOffsets.find(elementIndex);
        if (itEo != elementInputs.endOffsets.end() && itEo->second.size() >= 3) {
            const double rz = itEo->second[2];
            const double lrI = rz * itEo->second[0];
            const double lrJ = rz * itEo->second[1];
            if (rz > 0 && (itEo->second[0] > 0 || itEo->second[1] > 0)) {
                Eigen::MatrixXd R = Eigen::MatrixXd::Identity(12, 12);
                if (std::abs(lrI) > 1e-12) { R(1, 5) = lrI;  R(2, 4) = -lrI; }
                if (std::abs(lrJ) > 1e-12) { R(7, 11) = -lrJ; R(8, 10) = lrJ; }
                K = R.transpose() * K * R;
            }
        }
        return K;
    }
    if (elementNodes.size() == 3)
    {
        return getLocalStiffnessMatrixShell(elementNodes, elementInputs, elementIndex);
    }
    if (elementNodes.size() == 4)
    {
        // Dispatch: if element has thickness → Shell Q4, otherwise → Interface
        auto itT = elementInputs.thicknesses.find(elementIndex);
        if (itT != elementInputs.thicknesses.end() && itT->second > 1e-12)
        {
            // Dispatch de la formulacion de placa, segun plateFormulations[idx]:
            //   0 = Mindlin con MITC4 + modos incompatibles (Shell-Thick, defecto de hoy)
            //   1 = Kirchhoff DKQ de Batoz-Tahar (Shell-Thin; = DKE de Wilson a 3e-16, NO el MZC)
            //   5 = Auricchio-Taylor; 6/7 = DKE/DSE de Wilson literales del libro; 8 = Shell-Thick
            //       de CSI (plateWilsonCSI.h). 4..8 los atiende getLocalStiffnessMatrixShellQ4.
            //   ⚠️ el 4 = DSE de Wilson con la inversa CORRECTA de la Ec. (8.8) (medido 3e-15,
            //       plate_q4/test_wilson_csi.cpp); el 7 usa la (8.9) impresa, que es su traspuesta.
            //   2 = «Membrane» para los EXPORTADORES (.e2k/.s2k, ver data-model.ts).
            //       En el solver NO quita la flexion: cae en el MITC4 igual que
            //       el 0 (medido con el WASM de 6be372b75: mismo w que el 0). La
            //       membrana del solver es flexion 0 (bendingModifiers = 0 o
            //       shellModifiers m11=m22=m12=0 -> `sinFlexion` en shellQ4.cpp).
            //   3 = DKMQ de Katili      (Discrete Kirchhoff-Mindlin)
            //   4 = DSE de Wilson       (Shell-Thick del libro, cap. 8)
            //
            // El 4 (DSE) se conecto el 17-sep-2026 en el 2 y se movio al 4 el
            // 19-sep-2026, porque el 2 ya era la membrana de los exportadores y
            // los modelos que lo ponian (Test M, galpon, ITW) pasaron a flexar
            // con otra placa sin que nadie lo pidiera. Es la placa GRUESA que expone
            // Wilson en el cap. 8 de «Analisis Estatico y Dinamico de
            // Estructuras» (cortante discreto de lado Ec. 8.6-8.9, correccion
            // de patch test Ec. 8.17, condensacion estatica Ec. 8.18-8.19), y
            // que el propio libro (pag. PDF 155) dice que es «el enfoque
            // empleado en el programa SAP2000». El codigo ya estaba escrito
            // (getBendingK_DSE_FULL) pero solo se podia encender con un
            // #define, o sea recompilando el WASM en cada prueba. El 4 lo
            // atiende getLocalStiffnessMatrixShellQ4 leyendo plateFormulations
            // en EJECUCION, para poder medir A/B contra SAP2000.
            //
            // El 3 estaba COMPILADO pero desenchufado desde que se porto: el
            // dispatcher solo miraba el 1. Se conecta el 19-ago-2026 para poder
            // medirlo contra el Shell-Thick de ETABS, que no es un MITC4 —lo
            // dicen cuatro programas sobre la misma celda— y al que le faltan
            // MODOS, no puntos de integracion. El DKMQ tiene justo eso: cuatro
            // GDL de lado que se condensan.
            auto itPF = elementInputs.plateFormulations.find(elementIndex);
            Eigen::MatrixXd Kq;
            if (itPF != elementInputs.plateFormulations.end() && itPF->second == 1)
                Kq = getLocalStiffnessMatrixShellThin(elementNodes, elementInputs, elementIndex);
            else if (itPF != elementInputs.plateFormulations.end() && itPF->second == 3)
                Kq = getLocalStiffnessMatrixShellQ4_DKMQ(elementNodes, elementInputs, elementIndex);
            else
#ifdef HK_THICK_DKMQ
                Kq = getLocalStiffnessMatrixShellQ4_DKMQ(elementNodes, elementInputs, elementIndex);
#else
                Kq = getLocalStiffnessMatrixShellQ4(elementNodes, elementInputs, elementIndex);
#endif
            // Enlace rigido de ALABEO (shellQ4.cpp, applyShellWarp): las tres placas proyectan
            // los nudos al plano medio; W lleva el nudo real al punto proyectado. Plano: W = I.
            double hw[4];
            if (Kq.rows() == 24 && shellWarpHeights(elementNodes, hw)) applyShellWarp(Kq, hw);
            return Kq;
        }
        return getLocalStiffnessMatrixInterface(elementNodes, elementInputs, elementIndex);
    }

    throw std::runtime_error("Unsupported element type in getLocalStiffnessMatrix (must have 2, 3, or 4 nodes).");
}

template <typename K, typename V>
V getMapValueOrDefault(const std::map<K, V> &map, const K &key, const V &defaultValue)
{
    auto it = map.find(key);
    if (it != map.end())
    {
        return it->second;
    }
    return defaultValue;
}

Eigen::MatrixXd getLocalStiffnessMatrixFrame(
    const std::vector<Node> &nodes,
    const ElementInputs &elementInputs,
    int index)
{
    double Iz = getMapValueOrDefault(elementInputs.momentsOfInertiaZ, index, 0.0);
    double Iy = getMapValueOrDefault(elementInputs.momentsOfInertiaY, index, 0.0);
    double E = getMapValueOrDefault(elementInputs.elasticities, index, 0.0);
    double A = getMapValueOrDefault(elementInputs.areas, index, 0.0);
    double G = getMapValueOrDefault(elementInputs.shearModuli, index, 0.0);
    double J = getMapValueOrDefault(elementInputs.torsionalConstants, index, 0.0);

    Eigen::Vector3d node0(nodes[0][0], nodes[0][1], nodes[0][2]);
    Eigen::Vector3d node1(nodes[1][0], nodes[1][1], nodes[1][2]);
    double L = (node1 - node0).norm();

    if (L < 1e-12)
    {
        std::cerr << "Warning: Zero length element detected in getLocalStiffnessMatrixFrame. Returning zero matrix." << std::endl;
        return Eigen::MatrixXd::Zero(12, 12);
    }

    // END LENGTH OFFSETS de CSI: flexion y cortante trabajan con la longitud
    // FLEXIBLE Lf = L - rz*(offI + offJ); axil y torsion, con la L completa
    // ("The rigid zones never affect axial and torsional deformations").
    const double Lfull = L;
    {
        auto itEo = elementInputs.endOffsets.find(index);
        if (itEo != elementInputs.endOffsets.end() && itEo->second.size() >= 3 && itEo->second[2] > 0) {
            const double Lf = L - itEo->second[2] * (itEo->second[0] + itEo->second[1]);
            if (Lf <= 1e-9)
                throw std::runtime_error("end offsets se comen la barra " + std::to_string(index));
            L = Lf;
        }
    }

    // Timoshenko shear deformation: phi = 12EI/(G*As*L^2)
    // Convention (ETABS-style section property modifiers):
    //   As not provided / As = 0  → default Timoshenko 5/6·A (matches ETABS default)
    //   As > 0                    → Timoshenko with that explicit shear area
    //   As < 0 (sentinel)         → Bernoulli puro (phi = 0, no shear deformation)
    // The negative-sentinel convention allows the FEM Studio modAs2/modAs3 = 0
    // (Euler-Bernoulli) to be passed as As = -1 explicitly.
    double AsY = getMapValueOrDefault(elementInputs.shearAreasY, index, 0.0);
    double AsZ = getMapValueOrDefault(elementInputs.shearAreasZ, index, 0.0);
    bool bernoulliY = (AsY < -1e-15);
    bool bernoulliZ = (AsZ < -1e-15);
    if (!bernoulliY && AsY < 1e-15 && A > 1e-15 && G > 1e-15) AsY = (5.0 / 6.0) * A;
    if (!bernoulliZ && AsZ < 1e-15 && A > 1e-15 && G > 1e-15) AsZ = (5.0 / 6.0) * A;
    double phiZ = (!bernoulliZ && AsZ > 0 && G > 0) ? (12.0 * E * Iz) / (G * AsZ * L * L) : 0.0;
    double phiY = (!bernoulliY && AsY > 0 && G > 0) ? (12.0 * E * Iy) / (G * AsY * L * L) : 0.0;

    const double EA_L = E * A / Lfull;
    const double GJ_L = G * J / Lfull;

    // Timoshenko coefficients (Euler-Bernoulli when phi=0)
    const double tz = (12.0 * E * Iz / (L * L * L)) / (1.0 + phiZ);
    const double bz = (6.0 * E * Iz / (L * L)) / (1.0 + phiZ);
    const double kz = (4.0 * E * Iz / L) * (1.0 + phiZ / 4.0) / (1.0 + phiZ);
    const double az = (2.0 * E * Iz / L) * (1.0 - phiZ / 2.0) / (1.0 + phiZ);

    const double ty = (12.0 * E * Iy / (L * L * L)) / (1.0 + phiY);
    const double by = (6.0 * E * Iy / (L * L)) / (1.0 + phiY);
    const double ky = (4.0 * E * Iy / L) * (1.0 + phiY / 4.0) / (1.0 + phiY);
    const double ay = (2.0 * E * Iy / L) * (1.0 - phiY / 2.0) / (1.0 + phiY);

    Eigen::MatrixXd kLocal(12, 12);
    kLocal << EA_L, 0, 0, 0, 0, 0, -EA_L, 0, 0, 0, 0, 0,
        0, tz, 0, 0, 0, bz, 0, -tz, 0, 0, 0, bz,
        0, 0, ty, 0, -by, 0, 0, 0, -ty, 0, -by, 0,
        0, 0, 0, GJ_L, 0, 0, 0, 0, 0, -GJ_L, 0, 0,
        0, 0, -by, 0, ky, 0, 0, 0, by, 0, ay, 0,
        0, bz, 0, 0, 0, kz, 0, -bz, 0, 0, 0, az,
        -EA_L, 0, 0, 0, 0, 0, EA_L, 0, 0, 0, 0, 0,
        0, -tz, 0, 0, 0, -bz, 0, tz, 0, 0, 0, -bz,
        0, 0, -ty, 0, by, 0, 0, 0, ty, 0, by, 0,
        0, 0, 0, -GJ_L, 0, 0, 0, 0, 0, GJ_L, 0, 0,
        0, 0, -by, 0, ay, 0, 0, 0, by, 0, ky, 0,
        0, bz, 0, 0, 0, az, 0, -bz, 0, 0, 0, kz;

    return kLocal;
}

Eigen::Matrix3d buildIsoDb(double E, double nu, double t)
{
    if (std::abs(1 - nu * nu) < 1e-12)
    {
        std::cerr << "Warning: Poisson's ratio causing division by zero (nu=1 or nu=-1) in buildIsoDb. Returning zero matrix." << std::endl;
        return Eigen::Matrix3d::Zero();
    }
    double factor = (E * t * t * t) / (12 * (1 - nu * nu));
    Eigen::Matrix3d Db;
    Db << 1, nu, 0,
        nu, 1, 0,
        0, 0, (1 - nu) / 2;
    return Db * factor;
}

Eigen::Matrix2d buildIsoDs(double E, double nu, double t)
{
    const double k_s = 5.0 / 6.0;
    const double q_s = E / (2.0 * (1.0 + nu));
    Eigen::Matrix2d Ds;
    Ds << k_s * q_s * t, 0,
        0, k_s * q_s * t;
    return Ds;
}

Eigen::Matrix3d buildOrthotropicDb(double Ex, double Ey, double Gxy, double nu_xy, double t)
{
    if (std::abs(Ex) < 1e-12)
    {
        std::cerr << "Warning: Ex (E) is near zero in buildOrthotropicDb. Returning zero matrix." << std::endl;
        return Eigen::Matrix3d::Zero();
    }

    double nu_yx = (Ey * nu_xy) / Ex;
    double denom = 1.0 - nu_xy * nu_yx;
    if (std::abs(denom) < 1e-12)
    {
        std::cerr << "Warning: Denominator (1 - nu_xy * nu_yx) is near zero in buildOrthotropicDb. Returning zero matrix." << std::endl;
        return Eigen::Matrix3d::Zero();
    }

    double Q11 = Ex / denom;
    double Q22 = Ey / denom;
    double Q12 = (nu_xy * Ey) / denom;
    double Q66 = Gxy;

    Eigen::Matrix3d Q;
    Q << Q11, Q12, 0,
        Q12, Q22, 0,
        0, 0, Q66;

    double factor = (t * t * t) / 12.0;
    return Q * factor;
}

Eigen::Matrix2d buildOrthotropicDs(double Gxy, double t)
{
    const double k_s = 5.0 / 6.0;
    Eigen::Matrix2d Ds;
    Ds << k_s * Gxy * t, 0,
        0, k_s * Gxy * t;
    return Ds;
}

struct CsOutput
{
    Eigen::MatrixXd bs1;
    Eigen::MatrixXd bs2;
    Eigen::MatrixXd bs3;
    double Ae;
};

CsOutput getCellSmoothingTerms(
    const std::vector<double> &X,
    const std::vector<double> &Y)
{
    Eigen::MatrixXd bs1 = Eigen::MatrixXd::Zero(2, 6);
    Eigen::MatrixXd bs2 = Eigen::MatrixXd::Zero(2, 6);
    Eigen::MatrixXd bs3 = Eigen::MatrixXd::Zero(2, 6);

    double x21 = X[1] - X[0];
    double x13 = X[0] - X[2];
    double y31 = Y[2] - Y[0];
    double y12 = Y[0] - Y[1];
    double x32 = X[2] - X[1];
    double y23 = Y[1] - Y[2];

    double Ae = 0.5 * (x21 * y31 - x13 * y12);
    if (std::abs(Ae) < 1e-12)
    {
        return {bs1, bs2, bs3, 0.0};
    }

    double a1 = 0.5 * y12 * x13;
    double a2 = 0.5 * y31 * x21;
    double a3 = 0.5 * x21 * x13;
    double a4 = 0.5 * y12 * y31;

    bs1(0, 2) = (0.5 * x32) / Ae;
    bs1(0, 3) = -0.5;
    bs1(1, 2) = (0.5 * y23) / Ae;
    bs1(1, 4) = 0.5;

    bs2(0, 2) = (0.5 * x13) / Ae;
    bs2(0, 3) = (0.5 * a1) / Ae;
    bs2(0, 4) = (0.5 * a3) / Ae;
    bs2(1, 2) = (0.5 * y31) / Ae;
    bs2(1, 3) = (0.5 * a4) / Ae;
    bs2(1, 4) = (0.5 * a2) / Ae;

    bs3(0, 2) = (0.5 * x21) / Ae;
    bs3(0, 3) = (-0.5 * a2) / Ae;
    bs3(0, 4) = (-0.5 * a3) / Ae;
    bs3(1, 2) = (0.5 * y12) / Ae;
    bs3(1, 3) = (-0.5 * a4) / Ae;
    bs3(1, 4) = (-0.5 * a1) / Ae;

    return {bs1, bs2, bs3, Ae};
}

Eigen::MatrixXd getShearStrainDisplacementMatrix(const std::vector<Node> &nodes)
{
    Eigen::MatrixXd Bs = Eigen::MatrixXd::Zero(2, 18);
    double x1 = nodes[0][0], y1 = nodes[0][1];
    double x2 = nodes[1][0], y2 = nodes[1][1];
    double x3 = nodes[2][0], y3 = nodes[2][1];

    double Ae = 0.5 * ((x2 - x1) * (y3 - y1) - (x3 - x1) * -(y1 - y2));
    if (std::abs(Ae) < 1e-12)
    {
        return Bs;
    }

    double centroidX = (x1 + x2 + x3) / 3.0;
    double centroidY = (y1 + y2 + y3) / 3.0;

    std::vector<double> triangle1CoordsX = {centroidX, x1, x2};
    std::vector<double> triangle1CoordsY = {centroidY, y1, y2};
    std::vector<double> triangle2CoordsX = {centroidX, x2, x3};
    std::vector<double> triangle2CoordsY = {centroidY, y2, y3};
    std::vector<double> triangle3CoordsX = {centroidX, x3, x1};
    std::vector<double> triangle3CoordsY = {centroidY, y3, y1};

    const double oneThird = 1.0 / 3.0;

    CsOutput cs1 = getCellSmoothingTerms(triangle1CoordsX, triangle1CoordsY);
    CsOutput cs2 = getCellSmoothingTerms(triangle2CoordsX, triangle2CoordsY);
    CsOutput cs3 = getCellSmoothingTerms(triangle3CoordsX, triangle3CoordsY);

    Eigen::MatrixXd B1 = Eigen::MatrixXd::Zero(2, 18);
    Eigen::MatrixXd B2 = Eigen::MatrixXd::Zero(2, 18);
    Eigen::MatrixXd B3 = Eigen::MatrixXd::Zero(2, 18);

    for (int i = 0; i < 2; i++)
    {
        for (int j = 0; j < 6; j++)
        {
            B1(i, j) = oneThird * cs1.bs1(i, j) + cs1.bs2(i, j);
            B1(i, j + 6) = oneThird * cs1.bs1(i, j) + cs1.bs3(i, j);
            B1(i, j + 12) = oneThird * cs1.bs1(i, j);

            B2(i, j) = oneThird * cs2.bs1(i, j);
            B2(i, j + 6) = oneThird * cs2.bs1(i, j) + cs2.bs2(i, j);
            B2(i, j + 12) = oneThird * cs2.bs1(i, j) + cs2.bs3(i, j);

            B3(i, j) = oneThird * cs3.bs1(i, j) + cs3.bs3(i, j);
            B3(i, j + 6) = oneThird * cs3.bs1(i, j);
            B3(i, j + 12) = oneThird * cs3.bs1(i, j) + cs3.bs2(i, j);
        }
    }

    for (int i = 0; i < 2; i++)
    {
        for (int j = 0; j < 18; j++)
        {
            B1(i, j) *= cs1.Ae;
            B2(i, j) *= cs2.Ae;
            B3(i, j) *= cs3.Ae;
            Bs(i, j) = (B1(i, j) + B2(i, j) + B3(i, j)) / Ae;
        }
    }

    return Bs;
}

Eigen::MatrixXd getBendingStrainDisplacementMatrix(const std::vector<Node> &nodes)
{
    Eigen::MatrixXd bendingMatrix = Eigen::MatrixXd::Zero(3, 18);
    double x1 = nodes[0][0], y1 = nodes[0][1];
    double x2 = nodes[1][0], y2 = nodes[1][1];
    double x3 = nodes[2][0], y3 = nodes[2][1];

    double x21 = x2 - x1;
    double x31 = x3 - x1;
    double x32 = x3 - x2;
    double y23 = y2 - y3;
    double y31 = y3 - y1;
    double y12 = y1 - y2;

    double Ae = 0.5 * (x21 * y31 - x31 * -y12);
    if (std::abs(Ae) < 1e-12)
    {
        return bendingMatrix;
    }

    double dNdx1 = y23 / (2 * Ae);
    double dNdy1 = x32 / (2 * Ae);
    double dNdx2 = y31 / (2 * Ae);
    double dNdy2 = -x31 / (2 * Ae);
    double dNdx3 = y12 / (2 * Ae);
    double dNdy3 = x21 / (2 * Ae);

    bendingMatrix(0, 4) = dNdx1;
    bendingMatrix(0, 10) = dNdx2;
    bendingMatrix(0, 16) = dNdx3;

    bendingMatrix(1, 3) = -dNdy1;
    bendingMatrix(1, 9) = -dNdy2;
    bendingMatrix(1, 15) = -dNdy3;

    bendingMatrix(2, 3) = -dNdx1;
    bendingMatrix(2, 4) = dNdy1;
    bendingMatrix(2, 9) = -dNdx2;
    bendingMatrix(2, 10) = dNdy2;
    bendingMatrix(2, 15) = -dNdx3;
    bendingMatrix(2, 16) = dNdy3;

    return bendingMatrix;
}

Eigen::Matrix3d getIsotropicInPlaneConstitutiveMatrix(double E, double nu)
{
    double q1 = E / (1 - nu * nu);
    Eigen::Matrix3d Q;
    Q << q1, q1 * nu, 0,
        q1 * nu, q1, 0,
        0, 0, (q1 * (1 - nu)) / 2;
    return Q;
}

Eigen::Matrix3d getOrthotropicInPlaneConstitutiveMatrix(double Ex, double Ey, double Gxy, double nu_xy)
{
    double nu_yx = (Ey * nu_xy) / Ex;
    double denominator = 1 - nu_xy * nu_yx;
    if (std::abs(denominator) < 1e-12)
    {
        std::cerr << "Warning: Denominator (1 - nu_xy * nu_yx) is near zero in getOrthotropicInPlaneConstitutiveMatrix. Returning zero matrix." << std::endl;
        return Eigen::Matrix3d::Zero();
    }
    double Q11 = Ex / denominator;
    double Q22 = Ey / denominator;
    double Q12 = (nu_xy * Ey) / denominator;
    double Q66 = Gxy;
    Eigen::Matrix3d Q;
    Q << Q11, Q12, 0,
        Q12, Q22, 0,
        0, 0, Q66;
    return Q;
}

Eigen::MatrixXd getMembraneStiffnessMatrix(
    const std::vector<Node> &nodes,
    const Eigen::Matrix3d &inPlaneConstitutiveMatrix,
    double thickness)
{
    Eigen::MatrixXd Km = Eigen::MatrixXd::Zero(9, 9);
    Eigen::MatrixXd Kh = Eigen::MatrixXd::Zero(9, 9);
    Eigen::MatrixXd Kb = Eigen::MatrixXd::Zero(9, 9);
    Eigen::MatrixXd L_mat = Eigen::MatrixXd::Zero(9, 3);
    Eigen::MatrixXd T0_mat = Eigen::MatrixXd::Zero(3, 9);
    Eigen::MatrixXd Te_mat = Eigen::MatrixXd::Zero(3, 3);
    Eigen::MatrixXd Q1_mat = Eigen::MatrixXd::Zero(3, 3);
    Eigen::MatrixXd Q2_mat = Eigen::MatrixXd::Zero(3, 3);
    Eigen::MatrixXd Q3_mat = Eigen::MatrixXd::Zero(3, 3);
    Eigen::MatrixXd Q4_mat = Eigen::MatrixXd::Zero(3, 3);
    Eigen::MatrixXd Q5_mat = Eigen::MatrixXd::Zero(3, 3);
    Eigen::MatrixXd Q6_mat = Eigen::MatrixXd::Zero(3, 3);
    Eigen::MatrixXd KO = Eigen::MatrixXd::Zero(3, 3);

    const double alpha = 1.0 / 8.0;
    const double ab = alpha / 6.0;
    const double b0 = alpha * alpha / 4.0;
    const double b1 = 1.0;
    const double b2 = 2.0;
    const double b3 = 1.0;
    const double b4 = 0.0;
    const double b5 = 1.0;
    const double b6 = -1.0;
    const double b7 = -1.0;
    const double b8 = -1.0;
    const double b9 = -2.0;

    const double x1 = nodes[0][0];
    const double y1 = nodes[0][1];
    const double x2 = nodes[1][0];
    const double y2 = nodes[1][1];
    const double x3 = nodes[2][0];
    const double y3 = nodes[2][1];

    const double x12 = x1 - x2;
    const double x23 = x2 - x3;
    const double x31 = x3 - x1;
    const double y12 = y1 - y2;
    const double y23 = y2 - y3;
    const double y31 = y3 - y1;
    const double x21 = -x12;
    const double x32 = -x23;
    const double x13 = -x31;
    const double y21 = -y12;
    const double y32 = -y23;
    const double y13 = -y31;

    double elementArea = 0.5 * (x21 * y31 - x31 * -y12);
    if (std::abs(elementArea) < 1e-12)
    {
        std::cerr << "Warning: Degenerate triangle (zero area) in getMembraneStiffnessMatrix. Returning zero matrix." << std::endl;
        return Eigen::MatrixXd::Zero(9, 9);
    }

    const double A2 = 2 * elementArea;
    const double A4 = 4 * elementArea;
    const double h2 = 0.5 * thickness;
    const double volume = elementArea * thickness;

    const double LL21 = x21 * x21 + y21 * y21;
    const double LL32 = x32 * x32 + y32 * y32;
    const double LL13 = x13 * x13 + y13 * y13;

    L_mat(0, 0) = h2 * y23;
    L_mat(0, 2) = h2 * x32;
    L_mat(1, 1) = h2 * x32;
    L_mat(1, 2) = h2 * y23;
    L_mat(2, 0) = h2 * y23 * (y13 - y21) * ab;
    L_mat(2, 1) = h2 * x32 * (x31 - x12) * ab;
    L_mat(2, 2) = h2 * (x31 * y13 - x12 * y21) * 2 * ab;

    L_mat(3, 0) = h2 * y31;
    L_mat(3, 2) = h2 * x13;
    L_mat(4, 1) = h2 * x13;
    L_mat(4, 2) = h2 * y31;
    L_mat(5, 0) = h2 * y31 * (y21 - y32) * ab;
    L_mat(5, 1) = h2 * x13 * (x12 - x23) * ab;
    L_mat(5, 2) = h2 * (x12 * y21 - x23 * y32) * 2 * ab;

    L_mat(6, 0) = h2 * y12;
    L_mat(6, 2) = h2 * x21;
    L_mat(7, 1) = h2 * x21;
    L_mat(7, 2) = h2 * y12;
    L_mat(8, 0) = h2 * y12 * (y32 - y13) * ab;
    L_mat(8, 1) = h2 * x21 * (x23 - x31) * ab;
    L_mat(8, 2) = h2 * (x23 * y32 - x31 * y13) * 2 * ab;

    Kb = L_mat * inPlaneConstitutiveMatrix * L_mat.transpose();
    if (std::abs(volume) > 1e-12)
    {
        Kb = Kb / volume;
    }
    else
    {
        std::cerr << "Warning: Zero volume in getMembraneStiffnessMatrix for Kb calculation. Kb set to zero." << std::endl;
        Kb.setZero();
    }

    T0_mat(0, 0) = x32 / A4;
    T0_mat(0, 1) = y32 / A4;
    T0_mat(0, 2) = 1;
    T0_mat(0, 3) = x13 / A4;
    T0_mat(0, 4) = y13 / A4;
    T0_mat(0, 6) = x21 / A4;
    T0_mat(0, 7) = y21 / A4;

    T0_mat(1, 0) = x32 / A4;
    T0_mat(1, 1) = y32 / A4;
    T0_mat(1, 3) = x13 / A4;
    T0_mat(1, 4) = y13 / A4;
    T0_mat(1, 5) = 1;
    T0_mat(1, 6) = x21 / A4;
    T0_mat(1, 7) = y21 / A4;

    T0_mat(2, 0) = x32 / A4;
    T0_mat(2, 1) = y32 / A4;
    T0_mat(2, 3) = x13 / A4;
    T0_mat(2, 4) = y13 / A4;
    T0_mat(2, 6) = x21 / A4;
    T0_mat(2, 7) = y21 / A4;
    T0_mat(2, 8) = 1;

    const double A14 = 1.0 / (elementArea * A4);
    Te_mat(0, 0) = A14 * y23 * y13 * LL21;
    Te_mat(0, 1) = A14 * y31 * y21 * LL32;
    Te_mat(0, 2) = A14 * y12 * y32 * LL13;
    Te_mat(1, 0) = A14 * x23 * x13 * LL21;
    Te_mat(1, 1) = A14 * x31 * x21 * LL32;
    Te_mat(1, 2) = A14 * x12 * x32 * LL13;
    Te_mat(2, 0) = A14 * (y23 * x31 + x32 * y13) * LL21;
    Te_mat(2, 1) = A14 * (y31 * x12 + x13 * y21) * LL32;
    Te_mat(2, 2) = A14 * (y12 * x23 + x21 * y32) * LL13;

    const double A14b = A2 / 3.0;

    if (std::abs(LL21) < 1e-12 || std::abs(LL32) < 1e-12 || std::abs(LL13) < 1e-12)
    {
        std::cerr << "Warning: Zero length squared in getMembraneStiffnessMatrix for Q_mat calculation. Q_mats set to zero." << std::endl;
        Q1_mat.setZero();
        Q2_mat.setZero();
        Q3_mat.setZero();
    }
    else
    {
        Q1_mat(0, 0) = (A14b * b1) / LL21;
        Q1_mat(0, 1) = (A14b * b2) / LL21;
        Q1_mat(0, 2) = (A14b * b3) / LL21;
        Q1_mat(1, 0) = (A14b * b4) / LL32;
        Q1_mat(1, 1) = (A14b * b5) / LL32;
        Q1_mat(1, 2) = (A14b * b6) / LL32;
        Q1_mat(2, 0) = (A14b * b7) / LL13;
        Q1_mat(2, 1) = (A14b * b8) / LL13;
        Q1_mat(2, 2) = (A14b * b9) / LL13;

        Q2_mat(0, 0) = (A14b * b9) / LL21;
        Q2_mat(0, 1) = (A14b * b7) / LL21;
        Q2_mat(0, 2) = (A14b * b8) / LL21;
        Q2_mat(1, 0) = (A14b * b3) / LL32;
        Q2_mat(1, 1) = (A14b * b1) / LL32;
        Q2_mat(1, 2) = (A14b * b2) / LL32;
        Q2_mat(2, 0) = (A14b * b6) / LL13;
        Q2_mat(2, 1) = (A14b * b4) / LL13;
        Q2_mat(2, 2) = (A14b * b5) / LL13;

        Q3_mat(0, 0) = (A14b * b5) / LL21;
        Q3_mat(0, 1) = (A14b * b6) / LL21;
        Q3_mat(0, 2) = (A14b * b4) / LL21;
        Q3_mat(1, 0) = (A14b * b8) / LL32;
        Q3_mat(1, 1) = (A14b * b9) / LL32;
        Q3_mat(1, 2) = (A14b * b7) / LL32;
        Q3_mat(2, 0) = (A14b * b2) / LL13;
        Q3_mat(2, 1) = (A14b * b3) / LL13;
        Q3_mat(2, 2) = (A14b * b1) / LL13;
    }

    Q4_mat = (Q1_mat + Q2_mat) * 0.5;
    Q5_mat = (Q2_mat + Q3_mat) * 0.5;
    Q6_mat = (Q3_mat + Q1_mat) * 0.5;

    Eigen::MatrixXd naturalStiffnessMatrix = Te_mat.transpose() * inPlaneConstitutiveMatrix * Te_mat;

    KO = (Q4_mat.transpose() * naturalStiffnessMatrix * Q4_mat +
          Q5_mat.transpose() * naturalStiffnessMatrix * Q5_mat +
          Q6_mat.transpose() * naturalStiffnessMatrix * Q6_mat);

    if (std::abs(volume) > 1e-12)
    {
        KO = KO * ((3.0 / 4.0) * b0 * volume);
    }
    else
    {
        std::cerr << "Warning: Zero volume in getMembraneStiffnessMatrix for KO calculation. KO set to zero." << std::endl;
        KO.setZero();
    }

    Kh = T0_mat.transpose() * KO * T0_mat;

    Km = Kb + Kh;

    return Km;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// MEMBRANA DEL TRIÁNGULO como SAP2000 (6-oct-2026). Medida por FLEXIBILIDAD contra SAP2000 24 (un triángulo Shell-Thin,
// 5 geometrías: validation/pandeo_cascara/sap_tri_flex.py + proto_mem_tri.py):
//   u = Σ L_i u_i + Σ_lados 4 L_i L_j (l_ij/8)(θ_j − θ_i) n_ext          (Allman, la del ITW 1991)
//   K = ∫ t (B − B̄θ)ᵀ D (B − B̄θ) dA  (3 puntos: exacta)  +  γ A t (ω − θ)²|centro,   γ = 0.4 μ
//   B̄θ = media de las columnas de giro sobre el triángulo (la proyección de FEAP, como el tipo 8 del Q4).
// Con γ libre el ajuste da 0.400000 en las cinco; resto 4e-6…5e-5 de |K|, todo en el bloque θθ (SAP no es simétrico ante
// la reflexión del triángulo: algo suyo depende del orden de los nudos; sin explicar). Antes iba la «óptima» de Felippa
// sobre coordenadas GLOBALES: no pasaba el patch test (17 % en ux, giros espurios) y un triángulo vertical tenía área 0.
static Eigen::Matrix<double, 9, 9> membranaTriCSI(const double x[3], const double y[3], const Eigen::Matrix3d &Dm,
                                                  double mu, double t)
{
    const double A2 = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
    const double A = std::abs(A2) / 2.0;
    const double b[3] = {(y[1] - y[2]) / A2, (y[2] - y[0]) / A2, (y[0] - y[1]) / A2};
    const double c[3] = {(x[2] - x[1]) / A2, (x[0] - x[2]) / A2, (x[1] - x[0]) / A2};
    static const int LI[3] = {0, 1, 2}, LJ[3] = {1, 2, 0};
    auto campo = [&](const double L[3], Eigen::Matrix<double, 3, 9> &B, Eigen::Matrix<double, 1, 9> &W) {
        B.setZero(); W.setZero();
        for (int i = 0; i < 3; ++i) {
            B(0, 3 * i) = b[i]; B(1, 3 * i + 1) = c[i]; B(2, 3 * i) = c[i]; B(2, 3 * i + 1) = b[i];
            W(3 * i) = -0.5 * c[i]; W(3 * i + 1) = 0.5 * b[i]; W(3 * i + 2) = -L[i];
        }
        for (int s = 0; s < 3; ++s) {
            const int i = LI[s], j = LJ[s];
            const double cx = (y[j] - y[i]) / 8.0, cy = -(x[j] - x[i]) / 8.0;
            const double dx = 4.0 * (b[i] * L[j] + b[j] * L[i]), dy = 4.0 * (c[i] * L[j] + c[j] * L[i]);
            const int k2[2] = {j, i}; const double sg[2] = {1.0, -1.0};
            for (int q = 0; q < 2; ++q) {
                const int k = k2[q]; const double s1 = sg[q];
                B(0, 3 * k + 2) += s1 * dx * cx; B(1, 3 * k + 2) += s1 * dy * cy; B(2, 3 * k + 2) += s1 * (dy * cx + dx * cy);
                W(3 * k + 2) += s1 * 0.5 * (dx * cy - dy * cx);
            }
        }
    };
    const double Lc[3] = {1.0 / 3, 1.0 / 3, 1.0 / 3};
    Eigen::Matrix<double, 3, 9> Bc; Eigen::Matrix<double, 1, 9> Wc;
    campo(Lc, Bc, Wc);
    Eigen::Matrix<double, 9, 9> K = Eigen::Matrix<double, 9, 9>::Zero();
    static const double P3[3][3] = {{2.0 / 3, 1.0 / 6, 1.0 / 6}, {1.0 / 6, 2.0 / 3, 1.0 / 6}, {1.0 / 6, 1.0 / 6, 2.0 / 3}};
    for (int g = 0; g < 3; ++g) {
        Eigen::Matrix<double, 3, 9> B; Eigen::Matrix<double, 1, 9> W;
        campo(P3[g], B, W);
        for (int i = 0; i < 3; ++i) B.col(3 * i + 2) -= Bc.col(3 * i + 2);   // proyección: θ con media nula
        K += (A * t / 3.0) * B.transpose() * Dm * B;
    }
    K += (0.4 * mu * A * t) * Wc.transpose() * Wc;
    return K;
}

// Ejes locales del triángulo: los MISMOS de getTransformationMatrixShell (getTransformationMatrix.cpp).
// ───────────────────────────────────────────────────────────────────────────────────────────
// Placa GRUESA del TRIÁNGULO de CSI (Shell-Thick de SAP2000 24 / ETABS 22), forma cerrada (30-oct-2026).
// Sacada del binario (ETABS 19, emulando FUN_18097f8c0 con unicorn) y verificada contra SAP2000 y ETABS
// a 1e-12 (K, M de joints y V13/V23). Receta: registros/2026-10-30_placa_DKT_DKQ_hlisp.md.
//   · giros: 3 nodales L_i + 3 de LADO jerárquicos 4·La·Lb (2 comp. c/u), SIN burbuja
//   · cortantes de lado de Wilson (cap. 8, 8.7) g_k; cortante asumido CONSTANTE:
//       (γr, γs) = C·(g1·L1, g2·L2, g3·L3),  C = [2/3 -1/3 -1/3; 1/3 1/3 -2/3],  γ = J⁻¹(γr, γs)
//   · 3 puntos medios de lado, peso A/3; B-barra en las 6 columnas de lado (media de las 3 filas de curvatura)
//   · penalización 1000·tr(Db)·(div θ)²; condensación de las 6 internas saltando pivotes nulos
// GDL por nudo [w, θx, θy] (θx = ∂w/∂y, θy = −∂w/∂x). Devuelve la K 9×9 y, si se pide, la condensación
// u_int = Cnd·u (6×9) y los datos de recuperación.
// Datos para recuperar M y V despues de resolver (mismo elemento, una sola copia).
struct ThickTriRec
{
    double gL[3][2];
    Eigen::Matrix<double, 2, 15> Bsh;
    Eigen::Matrix<double, 3, 6> media;
    Eigen::Matrix<double, 6, 15> fila;   // fila de cada interna en el momento de eliminarla
    double piv[6];                       // 0 = pivote nulo, saltado
};

static Eigen::Matrix<double, 9, 9> thickTriCSI(const double x[3], const double y[3], const Eigen::Matrix3d &Db,
                                               const Eigen::Matrix2d &Ds, ThickTriRec *rec = nullptr)
{
    const double A2 = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
    const double A = 0.5 * A2;
    double gL[3][2] = {{(y[1] - y[2]) / A2, (x[2] - x[1]) / A2},
                       {(y[2] - y[0]) / A2, (x[0] - x[2]) / A2},
                       {(y[0] - y[1]) / A2, (x[1] - x[0]) / A2}};
    const int sa[3] = {0, 1, 2}, sb[3] = {1, 2, 0};
    Eigen::Matrix<double, 3, 15> Gs = Eigen::Matrix<double, 3, 15>::Zero();
    double Ls[3];
    for (int k = 0; k < 3; ++k)
    {
        const int a = sa[k], b = sb[k];
        const double dx = x[b] - x[a], dy = y[b] - y[a], L = std::hypot(dx, dy), ca = dx / L, sn = dy / L;
        Ls[k] = L;
        Gs(k, 3 * b) += 1.0 / L;
        Gs(k, 3 * a) -= 1.0 / L;
        for (int n : {a, b})
        {
            Gs(k, 3 * n + 1) -= sn / 2.0;
            Gs(k, 3 * n + 2) += ca / 2.0;
        }
        Gs(k, 9 + 2 * k) -= 2.0 / 3.0 * sn;
        Gs(k, 10 + 2 * k) += 2.0 / 3.0 * ca;
    }
    Eigen::Matrix<double, 2, 3> Cm;
    Cm << 2.0 / 3.0, -1.0 / 3.0, -1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0, -2.0 / 3.0;
    Eigen::Matrix2d J;
    J << x[1] - x[0], y[1] - y[0], x[2] - x[0], y[2] - y[0];
    Eigen::Matrix<double, 3, 3> LsD = Eigen::Matrix3d::Zero();
    for (int k = 0; k < 3; ++k) LsD(k, k) = Ls[k];
    const Eigen::Matrix<double, 2, 15> Bsh = J.inverse() * Cm * LsD * Gs;

    const double mid[3][3] = {{0.5, 0.5, 0.0}, {0.0, 0.5, 0.5}, {0.5, 0.0, 0.5}};
    Eigen::Matrix<double, 5, 15> B[3];
    Eigen::Matrix<double, 15, 1> v[3];
    for (int q = 0; q < 3; ++q)
    {
        B[q].setZero();
        v[q].setZero();
        auto giro = [&](int col, double a, double b, double fx, double fy) {
            B[q](0, col) += b * fx;
            B[q](1, col) -= a * fy;
            B[q](2, col) += b * fy - a * fx;
            v[q](col) += a * fx + b * fy;
        };
        for (int i = 0; i < 3; ++i)
        {
            giro(3 * i + 1, 1, 0, gL[i][0], gL[i][1]);
            giro(3 * i + 2, 0, 1, gL[i][0], gL[i][1]);
        }
        for (int k = 0; k < 3; ++k)
        {
            const int a = sa[k], b = sb[k];
            const double gx = 4.0 * (mid[q][a] * gL[b][0] + mid[q][b] * gL[a][0]);
            const double gy = 4.0 * (mid[q][a] * gL[b][1] + mid[q][b] * gL[a][1]);
            giro(9 + 2 * k, 1, 0, gx, gy);
            giro(10 + 2 * k, 0, 1, gx, gy);
        }
        B[q].block<2, 15>(3, 0) = Bsh;
    }
    Eigen::Matrix<double, 3, 6> media = Eigen::Matrix<double, 3, 6>::Zero();
    for (int q = 0; q < 3; ++q) media += B[q].block<3, 6>(0, 9);
    media /= 3.0;
    for (int q = 0; q < 3; ++q) B[q].block<3, 6>(0, 9) -= media;

    Eigen::Matrix<double, 5, 5> D = Eigen::Matrix<double, 5, 5>::Zero();
    D.block<3, 3>(0, 0) = Db;
    D.block<2, 2>(3, 3) = Ds;
    const double pen = 1000.0 * Db.trace();
    Eigen::Matrix<double, 15, 15> K = Eigen::Matrix<double, 15, 15>::Zero();
    for (int q = 0; q < 3; ++q)
        K += (B[q].transpose() * D * B[q] + pen * (v[q] * v[q].transpose())) * (A / 3.0);
    // condensación de las 6 internas (Gauss saltando pivotes nulos, como el kernel)
    if (rec)
    {
        for (int i = 0; i < 3; ++i) for (int j = 0; j < 2; ++j) rec->gL[i][j] = gL[i][j];
        rec->Bsh = Bsh; rec->media = media; rec->fila.setZero();
        for (int i = 0; i < 6; ++i) rec->piv[i] = 0.0;
    }
    const double esc = K.cwiseAbs().maxCoeff();
    if (esc > 0.0)
    {
        for (int i = 9; i < 15; ++i)
        {
            const double p = K(i, i);
            if (std::abs(p) <= 1e-14 * esc) continue;
            const Eigen::Matrix<double, 15, 1> col = K.col(i);
            const Eigen::Matrix<double, 1, 15> fila = K.row(i);
            if (rec) { rec->fila.row(i - 9) = fila; rec->piv[i - 9] = p; }
            K -= col * fila / p;
            K.row(i).setZero();
            K.col(i).setZero();
        }
    }
    return K.block<9, 9>(0, 0);
}

// Recuperacion de esfuerzos del TRIANGULO de placa en los 3 JOINTS, con el signo de CSI (30-oct-2026).
// Una sola copia del elemento: la K de arriba y esto salen del mismo codigo (antes M y V vivian tambien en TypeScript).
//   thin = 1 -> DKT (Shell-Thin): M = -Db·B(joint)·u ; V = -(dM11/dx+dM12/dy, dM22/dy+dM12/dx) del campo lineal por los 3 joints
//   thin = 0 -> Shell-Thick de CSI: M = -Db·kappa(joint) (B-barra, internas condensadas) ; V = Ds·gamma, constante
// xy = [x1,y1,x2,y2,x3,y3] locales; u9 = [w,thx,thy]x3; mods = [m11,m22,m12,v13,v23]; out = [M(3x3 por joint: M11,M22,M12), V13, V23].
extern "C" int tri_recovery(int thin, const double *xy, const double *u9, double E, double nu, double t, const double *mods,
                            double *out)
{
    const double x[3] = {xy[0], xy[2], xy[4]}, y[3] = {xy[1], xy[3], xy[5]};
    const double m11 = mods[0], m22 = mods[1], m12 = mods[2], v13 = std::max(0.0, mods[3]), v23 = std::max(0.0, mods[4]);
    const double D0 = E * t * t * t / (12.0 * (1.0 - nu * nu));
    const double cm = std::sqrt(std::max(0.0, m11 * m22));
    Eigen::Matrix3d Db;
    Db << D0 * m11, D0 * nu * cm, 0, D0 * nu * cm, D0 * m22, 0, 0, 0, D0 * (1 - nu) / 2 * m12;
    Eigen::Matrix<double, 9, 1> u;
    for (int i = 0; i < 9; ++i) u(i) = u9[i];
    double M[3][3];
    double V[2];
    if (thin)
    {
        Eigen::Matrix3d DbT;   // el DKT de la K usa el Db sin modificadores de flexion en la recuperacion (como analyze)
        const double Dn = D0;
        DbT << Dn, Dn * nu, 0, Dn * nu, Dn, 0, 0, 0, Dn * (1 - nu) / 2;
        const double pts[3][2] = {{0, 0}, {1, 0}, {0, 1}};
        for (int j = 0; j < 3; ++j)
        {
            double area;
            const Eigen::Vector3d k = dktB(x, y, pts[j][0], pts[j][1], area) * u;
            const Eigen::Vector3d m = -(DbT * k);
            for (int c = 0; c < 3; ++c) M[j][c] = m(c);
        }
        const double A2 = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
        auto gx = [&](int c) { return (M[0][c] * (y[1] - y[2]) + M[1][c] * (y[2] - y[0]) + M[2][c] * (y[0] - y[1])) / A2; };
        auto gy = [&](int c) { return (M[0][c] * (x[2] - x[1]) + M[1][c] * (x[0] - x[2]) + M[2][c] * (x[1] - x[0])) / A2; };
        V[0] = -(gx(0) + gy(2));
        V[1] = -(gy(1) + gx(2));
    }
    else
    {
        const double Gs = (5.0 / 6.0) * (E / (2.0 * (1.0 + nu))) * t;
        Eigen::Matrix2d Ds = Eigen::Matrix2d::Zero();
        Ds(0, 0) = Gs * v13; Ds(1, 1) = Gs * v23;
        ThickTriRec rec;
        thickTriCSI(x, y, Db, Ds, &rec);
        Eigen::Matrix<double, 15, 1> u15 = Eigen::Matrix<double, 15, 1>::Zero();
        u15.head<9>() = u;
        for (int i = 14; i >= 9; --i)
        {
            const double p = rec.piv[i - 9];
            if (p == 0.0) continue;
            Eigen::Matrix<double, 1, 15> f = rec.fila.row(i - 9);
            f(i) = 0.0;
            u15(i) = -(f * u15)(0) / p;
        }
        const int sa[3] = {0, 1, 2}, sb[3] = {1, 2, 0};
        const double Lv[3][3] = {{1, 0, 0}, {0, 1, 0}, {0, 0, 1}};
        for (int j = 0; j < 3; ++j)
        {
            Eigen::Matrix<double, 3, 15> B = Eigen::Matrix<double, 3, 15>::Zero();
            auto giro = [&](int col, double a, double b, double fx, double fy) {
                B(0, col) += b * fx; B(1, col) -= a * fy; B(2, col) += b * fy - a * fx;
            };
            for (int i = 0; i < 3; ++i) { giro(3 * i + 1, 1, 0, rec.gL[i][0], rec.gL[i][1]); giro(3 * i + 2, 0, 1, rec.gL[i][0], rec.gL[i][1]); }
            for (int k = 0; k < 3; ++k)
            {
                const int a = sa[k], b = sb[k];
                const double gxx = 4.0 * (Lv[j][a] * rec.gL[b][0] + Lv[j][b] * rec.gL[a][0]);
                const double gyy = 4.0 * (Lv[j][a] * rec.gL[b][1] + Lv[j][b] * rec.gL[a][1]);
                giro(9 + 2 * k, 1, 0, gxx, gyy); giro(10 + 2 * k, 0, 1, gxx, gyy);
            }
            B.block<3, 6>(0, 9) -= rec.media;
            const Eigen::Vector3d m = -(Db * (B * u15));
            for (int c = 0; c < 3; ++c) M[j][c] = m(c);
        }
        const Eigen::Vector2d g = rec.Bsh * u15;
        V[0] = Ds(0, 0) * g(0); V[1] = Ds(1, 1) * g(1);
    }
    for (int j = 0; j < 3; ++j) for (int c = 0; c < 3; ++c) out[3 * j + c] = M[j][c];
    out[9] = V[0]; out[10] = V[1];
    return 0;
}

// Recuperacion de esfuerzos del Q4 de placa en los 4 JOINTS, signo CSI (SIGNO_CSI = -1), 30-oct-2026.
//   thick = 0 -> Shell-Thin (DKQ): M en Gauss 2x2 extrapolado a las esquinas (modo 0) o evaluado en la esquina (modo 1);
//                V13/V23 = receta de CSI (campo bilineal de los M de Gauss, derivada en Gauss, extrapolada)
//   thick = 1 -> Shell-Thick (MITC4): curvatura bilineal de los giros en Gauss 2x2 extrapolada (los modos de Wilson no se recuperan)
// xy = [x1,y1,..,x4,y4] locales; u12 = [w,thx,thy]x4; out = [M(4x3: M11,M22,M12), V(4x2: V13,V23)]. Devuelve 1 si hay V.
extern "C" int q4_recovery(int thick, int modo, const double *xy, const double *u12, double E, double nu, double t,
                           double *out)
{
    double x[4], y[4];
    for (int i = 0; i < 4; ++i) { x[i] = xy[2 * i]; y[i] = xy[2 * i + 1]; }
    const double D0 = E * t * t * t / (12.0 * (1.0 - nu * nu));
    Eigen::Matrix3d Db;
    Db << D0, D0 * nu, 0, D0 * nu, D0, 0, 0, 0, D0 * (1 - nu) / 2;
    Eigen::Matrix<double, 12, 1> u;
    for (int i = 0; i < 12; ++i) u(i) = u12[i];
    const double esq[4][2] = {{-1, -1}, {1, -1}, {1, 1}, {-1, 1}};
    const double g = 1.0 / std::sqrt(3.0), r3 = std::sqrt(3.0);
    auto Men = [&](double xi, double et) -> Eigen::Vector3d {
        Eigen::Vector3d k;
        if (!thick)
        {
            double dJ;
            k = dkqBat(x, y, xi, et, dJ) * u;
        }
        else
        {
            const double dNxi[4] = {-0.25 * (1 - et), 0.25 * (1 - et), 0.25 * (1 + et), -0.25 * (1 + et)};
            const double dNet[4] = {-0.25 * (1 - xi), -0.25 * (1 + xi), 0.25 * (1 + xi), 0.25 * (1 - xi)};
            double J00 = 0, J01 = 0, J10 = 0, J11 = 0;
            for (int i = 0; i < 4; ++i) { J00 += dNxi[i] * x[i]; J01 += dNxi[i] * y[i]; J10 += dNet[i] * x[i]; J11 += dNet[i] * y[i]; }
            const double det = J00 * J11 - J01 * J10;
            const double i00 = J11 / det, i01 = -J01 / det, i10 = -J10 / det, i11 = J00 / det;
            double kx = 0, ky = 0, kxy = 0;
            for (int i = 0; i < 4; ++i)
            {
                const double dx = i00 * dNxi[i] + i01 * dNet[i], dy = i10 * dNxi[i] + i11 * dNet[i];
                const double thx = u(3 * i + 1), thy = u(3 * i + 2);
                kx += dx * thy; ky += -dy * thx; kxy += dy * thy - dx * thx;
            }
            k << kx, ky, kxy;
        }
        return Db * k;
    };
    // extrapolacion bilineal de 4 valores de Gauss a las esquinas
    auto ext = [&](const Eigen::Vector3d Mg[4], Eigen::Vector3d Mj[4]) {
        for (int j = 0; j < 4; ++j)
        {
            const double R = esq[j][0] * r3, S = esq[j][1] * r3;
            Mj[j].setZero();
            for (int k = 0; k < 4; ++k) Mj[j] += (((1 + esq[k][0] * R) * (1 + esq[k][1] * S)) / 4.0) * Mg[k];
        }
    };
    if (thick == 2)
    {
        // Shell-Thick de CSI (plateFormulations 8, hkplaca::kShellThickCSI), 26-dic-2026: el elemento tiene 22 GDL
        // (12 nodales + 8 de lado + 2 de burbuja). Se RECUPERAN los 10 internos (a = -Kaa^-1 Kau u) y el momento
        // sale de SU campo de curvatura (B-barra en las columnas internas), no del bilineal de MITC4.
        //   modo 0 = Gauss 2x2 extrapolado · modo 1 = evaluado en la esquina · modo 2 = 4 puntos de esquina ITW extrapolados
        using namespace hkplaca;
        const Eigen::MatrixXd K = csi::k22(x, y, E, nu, t);
        Eigen::Matrix<double, 22, 1> U = Eigen::Matrix<double, 22, 1>::Zero();
        U.head<12>() = u;
        const Eigen::MatrixXd Kaa = K.block(12, 12, 10, 10), Kau = K.block(12, 0, 10, 12);
        U.tail<10>() = -Kaa.completeOrthogonalDecomposition().solve(Kau * u);
        Eigen::Matrix<double, 4, 22> G; double L[4];
        csi::cortantesDeLado(x, y, G, L);
        double P[8][2], W[8]; csi::puntos8(P, W);
        Eigen::Matrix<double, 3, 10> media = Eigen::Matrix<double, 3, 10>::Zero(); double sw = 0.0;
        for (int p = 0; p < 8; ++p)
        {
            Eigen::Matrix<double, 5, 22> B; Eigen::Matrix<double, 22, 1> v; double adj;
            csi::BYDiv(x, y, P[p][0], P[p][1], G, L, B, v, adj);
            media += B.block<3, 10>(0, 12) * (W[p] * adj); sw += W[p] * adj;
        }
        media /= sw;
        auto McsI = [&](double r, double sq) -> Eigen::Vector3d {
            Eigen::Matrix<double, 5, 22> B; Eigen::Matrix<double, 22, 1> v; double adj;
            csi::BYDiv(x, y, r, sq, G, L, B, v, adj);
            B.block<3, 10>(0, 12) -= media;
            return Db * (B.topRows<3>() * U);
        };
        Eigen::Vector3d Mg2[4], Mj2[4];
        if (modo == 1) for (int j = 0; j < 4; ++j) Mj2[j] = McsI(esq[j][0], esq[j][1]);
        else
        {
            const double a = (modo == 2) ? std::sqrt(7.0 / 9.0) : g;
            for (int k = 0; k < 4; ++k) Mg2[k] = McsI(esq[k][0] * a, esq[k][1] * a);
            for (int j = 0; j < 4; ++j)
            {
                const double R = esq[j][0] / a, S = esq[j][1] / a;
                Mj2[j].setZero();
                for (int k = 0; k < 4; ++k) Mj2[j] += (((1 + esq[k][0] * R) * (1 + esq[k][1] * S)) / 4.0) * Mg2[k];
            }
        }
        for (int j = 0; j < 4; ++j) for (int c = 0; c < 3; ++c) out[3 * j + c] = -Mj2[j](c);
        for (int i = 12; i < 20; ++i) out[i] = 0.0;
        return 0;
    }
    Eigen::Vector3d Mg[4], Mj[4];
    for (int k = 0; k < 4; ++k) Mg[k] = Men(esq[k][0] * g, esq[k][1] * g);
    if (!thick && modo == 1) for (int j = 0; j < 4; ++j) Mj[j] = Men(esq[j][0], esq[j][1]);
    else ext(Mg, Mj);
    for (int j = 0; j < 4; ++j) for (int c = 0; c < 3; ++c) out[3 * j + c] = -Mj[j](c);
    if (thick) { for (int i = 12; i < 20; ++i) out[i] = 0.0; return 0; }
    // V13/V23: campo bilineal de los Mj; derivada con el jacobiano de cada punto de Gauss; extrapolada
    Eigen::Vector3d MjG[4];   // M de Batoz extrapolados desde Gauss (el campo bilineal de la receta, aunque M salga en la esquina)
    ext(Mg, MjG);
    Eigen::Vector3d Vg[4];   // (Vx, Vy, 0)
    for (int p = 0; p < 4; ++p)
    {
        const double xi = esq[p][0] * g, et = esq[p][1] * g;
        const double dNxi[4] = {-(1 - et) / 4, (1 - et) / 4, (1 + et) / 4, -(1 + et) / 4};
        const double dNet[4] = {-(1 - xi) / 4, -(1 + xi) / 4, (1 + xi) / 4, (1 - xi) / 4};
        double J11 = 0, J12 = 0, J21 = 0, J22 = 0;
        for (int i = 0; i < 4; ++i) { J11 += dNxi[i] * x[i]; J12 += dNxi[i] * y[i]; J21 += dNet[i] * x[i]; J22 += dNet[i] * y[i]; }
        const double dJ = J11 * J22 - J12 * J21, i11 = J22 / dJ, i12 = -J12 / dJ, i21 = -J21 / dJ, i22 = J11 / dJ;
        auto d = [&](int c, const double *dN) { double a = 0; for (int k = 0; k < 4; ++k) a += dN[k] * MjG[k](c); return a; };
        auto dX = [&](int c) { return i11 * d(c, dNxi) + i12 * d(c, dNet); };
        auto dY = [&](int c) { return i21 * d(c, dNxi) + i22 * d(c, dNet); };
        Vg[p] << -(dX(0) + dY(2)), -(dY(1) + dX(2)), 0.0;
    }
    Eigen::Vector3d Vj[4];
    ext(Vg, Vj);
    for (int j = 0; j < 4; ++j) { out[12 + 2 * j] = -Vj[j](0); out[13 + 2 * j] = -Vj[j](1); }
    return 1;
}

// Entradas para el WASM de la recuperacion en los joints (recuperacionJoints.h). xy = [x1,y1,..,x4,y4] locales.
// mod: 3 doubles (f11,f22,f12) para la membrana, 5 (m11,m22,m12,v13,v23) para la placa AT; hayMod = 0 si no hay.
extern "C" int itw_recovery(int tipo, double gammaFac, int hayMod, const double *mod, const double *xy, const double *u12, double E,
                            double nu, double t, double *out)
{
    const double x[4] = {xy[0], xy[2], xy[4], xy[6]}, y[4] = {xy[1], xy[3], xy[5], xy[7]};
    return itwJointForces(x, y, u12, E, nu, t, tipo, gammaFac, hayMod ? mod : nullptr, out) ? 1 : 0;
}
extern "C" int itw_k12(int tipo, double gammaFac, int hayMod, const double *mod, const double *xy, double E, double nu, double t,
                       double *out)
{
    const double x[4] = {xy[0], xy[2], xy[4], xy[6]}, y[4] = {xy[1], xy[3], xy[5], xy[7]};
    return itwK12(x, y, E, nu, t, tipo, gammaFac, hayMod ? mod : nullptr, out) ? 1 : 0;
}
extern "C" int at_recovery(int hayMod, const double *mod, const double *xy, const double *u12, double E, double nu, double t, double *out)
{
    const double x[4] = {xy[0], xy[2], xy[4], xy[6]}, y[4] = {xy[1], xy[3], xy[5], xy[7]};
    atJointMoments(x, y, u12, E, nu, t, hayMod ? mod : nullptr, out);
    return 1;
}

Eigen::Matrix3d ejesTriangulo(const Node &n0, const Node &n1, const Node &n2)
{
    const Eigen::Vector3d p0(n0[0], n0[1], n0[2]), p1(n1[0], n1[1], n1[2]), p2(n2[0], n2[1], n2[2]);
    Eigen::Vector3d z = (p1 - p0).cross(p2 - p0);
    Eigen::Matrix3d R = Eigen::Matrix3d::Zero();
    if (z.norm() < 1e-12) return R;
    z.normalize();
    Eigen::Vector3d x = std::abs(z.x()) > 1.0 - 1e-10 ? Eigen::Vector3d(0, 0, 1) - z.z() * z : Eigen::Vector3d(1, 0, 0) - z.x() * z;
    x.normalize(); Eigen::Vector3d y = z.cross(x); y.normalize();
    R.row(0) = x.transpose(); R.row(1) = y.transpose(); R.row(2) = z.transpose();
    return R;
}

// Constitutiva de membrana con los modificadores de CSI (f11 f22 f12; fuera de la diagonal √(f11·f22)) o el escalar.
Eigen::Matrix3d membranaConModificadores(const ElementInputs &ei, int index, double E, double nu)
{
    const double f = E / (1 - nu * nu);
    Eigen::Matrix3d D; D << f, f * nu, 0, f * nu, f, 0, 0, 0, f * (1 - nu) / 2;
    auto it = ei.shellModifiers.find(index);
    if (it != ei.shellModifiers.end() && it->second.size() >= 3) {
        const double f11 = it->second[0], f22 = it->second[1], f12 = it->second[2];
        D(0, 0) *= f11; D(1, 1) *= f22; D(2, 2) *= f12; const double cc = std::sqrt(std::max(0.0, f11 * f22));
        D(0, 1) *= cc; D(1, 0) *= cc;
    } else {
        auto itm = ei.membraneModifiers.find(index);
        if (itm != ei.membraneModifiers.end()) D *= itm->second;
    }
    return D;
}

Eigen::MatrixXd getLocalStiffnessMatrixShell(
    const std::vector<Node> &nodesGlob,
    const ElementInputs &elementInputs,
    int index)
{
    if (nodesGlob.size() != 3)
    {
        throw std::runtime_error("Shell element must have 3 nodes.");
    }
    // Coordenadas LOCALES (6-oct-2026): antes se usaban x, y GLOBALES, así que un triángulo vertical (muro) salía de área
    // nula y uno inclinado con la geometría proyectada. T (getTransformationMatrixShell) ya giraba a estos ejes.
    std::vector<Node> nodes(3, Node(3, 0.0));
    {
        const Eigen::Matrix3d R = ejesTriangulo(nodesGlob[0], nodesGlob[1], nodesGlob[2]);
        for (int k = 0; k < 3; ++k) {
            const Eigen::Vector3d d(nodesGlob[k][0] - nodesGlob[0][0], nodesGlob[k][1] - nodesGlob[0][1], nodesGlob[k][2] - nodesGlob[0][2]);
            const Eigen::Vector3d l = R * d; nodes[k][0] = l(0); nodes[k][1] = l(1); nodes[k][2] = 0.0;
        }
    }

    double E = getMapValueOrDefault(elementInputs.elasticities, index, 0.0);
    double Eo = getMapValueOrDefault(elementInputs.elasticitiesOrthogonal, index, 0.0);
    double nu = getMapValueOrDefault(elementInputs.poissonsRatios, index, 0.0);
    double Gxy = getMapValueOrDefault(elementInputs.shearModuli, index, 0.0);
    double t = getMapValueOrDefault(elementInputs.thicknesses, index, 0.0);

    Eigen::Matrix3d bendingStiffnessMatrix;
    if (Eo != 0.0)
    {
        bendingStiffnessMatrix = buildOrthotropicDb(E, Eo, Gxy, nu, t);
    }
    else
    {
        bendingStiffnessMatrix = buildIsoDb(E, nu, t);
    }

    Eigen::Matrix2d shearStiffnessMatrix;
    if (Eo != 0.0)
    {
        shearStiffnessMatrix = buildOrthotropicDs(Gxy, t);
    }
    else
    {
        shearStiffnessMatrix = buildIsoDs(E, nu, t);
    }

    Eigen::Matrix3d inPlaneConstitutiveMatrix;
    if (Eo != 0.0)
    {
        inPlaneConstitutiveMatrix = getOrthotropicInPlaneConstitutiveMatrix(E, Eo, Gxy, nu);
    }
    else
    {
        inPlaneConstitutiveMatrix = getIsotropicInPlaneConstitutiveMatrix(E, nu);
    }

    double x1 = nodes[0][0], y1 = nodes[0][1];
    double x2 = nodes[1][0], y2 = nodes[1][1];
    double x3 = nodes[2][0], y3 = nodes[2][1];

    double x21 = x2 - x1;
    double x31 = x3 - x1;
    double y12 = y1 - y2;
    double y31 = y3 - y1;
    double Ae = 0.5 * (x21 * y31 - x31 * -y12);

    if (std::abs(Ae) < 1e-12)
    {
        std::cerr << "Warning: Degenerate triangle (zero area) detected in getLocalStiffnessMatrixShell. Returning zero matrix." << std::endl;
        return Eigen::MatrixXd::Zero(18, 18);
    }

    // Modificadores de flexión (m11 m22 m12) y escalar, como la DKQ (shellThin.cpp). Antes el triángulo no los leía.
    {
        auto it = elementInputs.shellModifiers.find(index);
        if (it != elementInputs.shellModifiers.end() && it->second.size() >= 6) {
            const double m11 = it->second[3], m22 = it->second[4], m12 = it->second[5];
            bendingStiffnessMatrix(0, 0) *= m11; bendingStiffnessMatrix(1, 1) *= m22; bendingStiffnessMatrix(2, 2) *= m12;
            const double cm = std::sqrt(std::max(0.0, m11 * m22));
            bendingStiffnessMatrix(0, 1) *= cm; bendingStiffnessMatrix(1, 0) *= cm;
        } else {
            auto itb = elementInputs.bendingModifiers.find(index);
            if (itb != elementInputs.bendingModifiers.end()) bendingStiffnessMatrix *= itb->second;
        }
    }
    Eigen::MatrixXd shearStrainDisplacementMatrix = getShearStrainDisplacementMatrix(nodes);
    Eigen::MatrixXd bendingStrainDisplacementMatrix = getBendingStrainDisplacementMatrix(nodes);
    Eigen::MatrixXd membraneStiffnessMatrix9x9;
    if (Eo != 0.0)
        membraneStiffnessMatrix9x9 = getMembraneStiffnessMatrix(nodes, inPlaneConstitutiveMatrix, t);   // ortótropo: la de antes
    else {
        const double xm[3] = {x1, x2, x3}, ym[3] = {y1, y2, y3};
        // la penalización del giro va por f12 (medido en SAP2000, como en el Q4)
        auto itF = elementInputs.shellModifiers.find(index);
        const double f12 = (itF != elementInputs.shellModifiers.end() && itF->second.size() >= 3) ? itF->second[2] : 1.0;
        membraneStiffnessMatrix9x9 = membranaTriCSI(xm, ym, membranaConModificadores(elementInputs, index, E, nu),
                                                    f12 * E / (2.0 * (1.0 + nu)), t);
    }

    Eigen::MatrixXd shearTerm = shearStrainDisplacementMatrix.transpose() * shearStiffnessMatrix * shearStrainDisplacementMatrix;
    Eigen::MatrixXd bendingTerm = bendingStrainDisplacementMatrix.transpose() * bendingStiffnessMatrix * bendingStrainDisplacementMatrix;

    Eigen::MatrixXd Kp = (shearTerm + bendingTerm) * Ae;

    // Shell-Thin (plateFormulations = 1): la flexion del triangulo es la DKT, no la
    // placa gruesa de arriba. Antes el `shelltype thin` no llegaba a los triangulos.
    auto itPF = elementInputs.plateFormulations.find(index);
    const bool esThinTri = (itPF != elementInputs.plateFormulations.end() && itPF->second == 1);
    if (!esThinTri)
    {
        // Shell-Thick del triángulo = el de CSI en forma cerrada (thickTriCSI, 30-oct-2026); sustituye al CS-DSG3.
        Eigen::Matrix2d DsT = shearStiffnessMatrix;
        auto itV = elementInputs.shellModifiers.find(index);
        if (itV != elementInputs.shellModifiers.end() && itV->second.size() >= 8)
        {
            const double s1 = std::sqrt(std::max(0.0, itV->second[6])), s2 = std::sqrt(std::max(0.0, itV->second[7]));
            Eigen::Matrix2d S = Eigen::Matrix2d::Zero();
            S(0, 0) = s1; S(1, 1) = s2;
            DsT = S * shearStiffnessMatrix * S;
        }
        const double xd[3] = {x1, x2, x3}, yd[3] = {y1, y2, y3};
        const Eigen::Matrix<double, 9, 9> Kt = thickTriCSI(xd, yd, bendingStiffnessMatrix, DsT);
        const int map[9] = {2, 3, 4, 8, 9, 10, 14, 15, 16};
        Kp = Eigen::MatrixXd::Zero(18, 18);
        for (int r = 0; r < 9; ++r)
            for (int c = 0; c < 9; ++c)
                Kp(map[r], map[c]) = Kt(r, c);
    }
    if (esThinTri)
    {
        const double xd[3] = {x1, x2, x3}, yd[3] = {y1, y2, y3};
        const Eigen::Matrix<double, 9, 9> Kb = dktK(xd, yd, bendingStiffnessMatrix);
        const int map[9] = {2, 3, 4, 8, 9, 10, 14, 15, 16};   // w, thx, thy de cada nudo
        Kp = Eigen::MatrixXd::Zero(18, 18);
        for (int r = 0; r < 9; ++r)
            for (int c = 0; c < 9; ++c)
                Kp(map[r], map[c]) = Kb(r, c);
    }

    Eigen::MatrixXd localStiffnessMatrix = Eigen::MatrixXd::Zero(18, 18);

    localStiffnessMatrix = Kp;

    std::vector<int> mem_global_indices = {0, 1, 5, 6, 7, 11, 12, 13, 17};

    for (int r_mem = 0; r_mem < 9; ++r_mem)
    {
        for (int c_mem = 0; c_mem < 9; ++c_mem)
        {
            localStiffnessMatrix(mem_global_indices[r_mem], mem_global_indices[c_mem]) += membraneStiffnessMatrix9x9(r_mem, c_mem);
        }
    }

    return localStiffnessMatrix;
}

// ──────────────────────────────────────────────────────────────────────
// 4-node zero-thickness interface element (Goodman, 1968)
//
// Nodes: 0,1 = bottom side (wall), 2,3 = top side (soil)
// Pairs: (0,3) coincident, (1,2) coincident
// Interface direction: from pair(0,3) to pair(1,2)
//
// Properties via existing maps:
//   elasticities[i]  → kn (normal stiffness, force/length³)
//   shearModuli[i]   → ks (tangential stiffness, force/length³)
//
// Returns 24×24 matrix (4 nodes × 6 DOFs) in GLOBAL coordinates.
// Transformation matrix should be Identity for this element type.
// ──────────────────────────────────────────────────────────────────────
Eigen::MatrixXd getLocalStiffnessMatrixInterface(
    const std::vector<Node> &nodes,
    const ElementInputs &elementInputs,
    int index)
{
    double kn = getMapValueOrDefault(elementInputs.elasticities, index, 0.0);
    double ks = getMapValueOrDefault(elementInputs.shearModuli, index, 0.0);

    // Interface direction: from node 0 to node 1 (bottom edge)
    double dx = nodes[1][0] - nodes[0][0];
    double dy = nodes[1][1] - nodes[0][1];
    double L = std::sqrt(dx * dx + dy * dy);

    if (L < 1e-12)
    {
        std::cerr << "Warning: Zero-length interface element. Returning zero matrix." << std::endl;
        return Eigen::MatrixXd::Zero(24, 24);
    }

    // Unit tangent (s) and normal (n) vectors
    double sx = dx / L;
    double sy = dy / L;
    double nx = -sy; // normal pointing from bottom to top (CCW 90°)
    double ny = sx;

    // 8 active DOFs: [u0x, u0y, u1x, u1y, u2x, u2y, u3x, u3y]
    // Sign: -1 for bottom nodes (0,1), +1 for top nodes (2,3)
    // Shape function index: 0=N1 for pairs at (0,3), 1=N2 for pairs at (1,2)
    // Direction components for s and n per DOF
    double signs[8] = {-1, -1, -1, -1, 1, 1, 1, 1};
    int    shapes[8] = {0, 0, 1, 1, 1, 1, 0, 0};
    double s_dirs[8] = {sx, sy, sx, sy, sx, sy, sx, sy};
    double n_dirs[8] = {nx, ny, nx, ny, nx, ny, nx, ny};

    // Analytical integration: ∫₀ᴸ N_a(s)*N_b(s) ds
    // N1 = 1-s/L, N2 = s/L
    // ∫ N1² = L/3, ∫ N2² = L/3, ∫ N1·N2 = L/6
    double integ[2][2] = {{L / 3.0, L / 6.0}, {L / 6.0, L / 3.0}};

    // Build 8×8 stiffness in global coordinates
    // K(i,j) = (ks · si_s · sj_s + kn · si_n · sj_n) · sign_i · sign_j · integral(shape_i, shape_j)
    Eigen::MatrixXd K8 = Eigen::MatrixXd::Zero(8, 8);
    for (int i = 0; i < 8; i++)
    {
        for (int j = 0; j < 8; j++)
        {
            double val = 0;
            val += ks * s_dirs[i] * s_dirs[j];
            val += kn * n_dirs[i] * n_dirs[j];
            val *= signs[i] * signs[j] * integ[shapes[i]][shapes[j]];
            K8(i, j) = val;
        }
    }

    // Embed 8×8 into 24×24 (4 nodes × 6 DOFs each)
    // DOF mapping: 8×8 index → 24×24 index
    //   u0x=0→0, u0y=1→1, u1x=2→6, u1y=3→7,
    //   u2x=4→12, u2y=5→13, u3x=6→18, u3y=7→19
    int map8to24[8] = {0, 1, 6, 7, 12, 13, 18, 19};

    Eigen::MatrixXd K24 = Eigen::MatrixXd::Zero(24, 24);
    for (int i = 0; i < 8; i++)
    {
        for (int j = 0; j < 8; j++)
        {
            K24(map8to24[i], map8to24[j]) = K8(i, j);
        }
    }

    return K24;
}