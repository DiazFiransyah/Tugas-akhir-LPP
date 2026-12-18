const EPS = 1e-8;

function toSubscript(num) {
  const subs = '₀₁₂₃₄₅₆₇₈₉';
  return String(num)
    .split('')
    .map((ch) => subs[Number(ch)] || ch)
    .join('');
}

/**
 * Merepresentasikan satu kendala linear: sum(a_j * x_j) <= b
 */
class ConstraintEntity {
  constructor(resourceName, coefficients, rhsLimit, unit = 'unit', numVars = null) {
    this.resourceName = resourceName;
    const raw = Array.isArray(coefficients) ? coefficients.map((v) => parseFloat(v) || 0) : [];
    if (numVars !== null) {
      while (raw.length < numVars) raw.push(0);
      this.coefficients = raw.slice(0, numVars);
    } else {
      this.coefficients = raw;
    }
    this.b = parseFloat(rhsLimit) || 0;
    this.unit = unit || 'unit';
  }

  calculateUsage(values) {
    return this.coefficients.reduce((sum, a, j) => sum + a * (values[j] || 0), 0);
  }

  isSatisfied(values, tolerance = 1e-6) {
    return this.calculateUsage(values) <= this.b + tolerance;
  }

  calculateSlack(values) {
    const slack = this.b - this.calculateUsage(values);
    return Math.abs(slack) < 1e-6 ? 0 : slack;
  }
}

/**
 * Menyelesaikan maksimasi Z = sum(c_j * x_j) untuk n >= 1 variabel
 * dengan Two-Phase Simplex Method (mendukung <=, >=, dan =).
 */
function solveTwoPhaseSimplex(numVars, objCoeffs, rawConstraints) {
  if (numVars <= 0) {
    return { status: 'Infeasible', values: [], maxProfit: 0, iterations: 0 };
  }

  if (rawConstraints.length === 0) {
    const unbounded = objCoeffs.some((c) => c > EPS);
    return {
      status: unbounded ? 'Unbounded' : 'Optimal',
      values: Array(numVars).fill(0),
      maxProfit: 0,
      iterations: 0
    };
  }

  // Normalisasi agar setiap RHS >= 0
  const norm = rawConstraints.map((c) => {
    const coeffs = c.coeffs.slice(0, numVars).map((v) => Number(v) || 0);
    while (coeffs.length < numVars) coeffs.push(0);
    let rhs = Number(c.rhs) || 0;
    let op = c.op || '<=';

    if (rhs < -EPS) {
      for (let j = 0; j < numVars; j++) coeffs[j] = -coeffs[j];
      rhs = -rhs;
      if (op === '<=') op = '>=';
      else if (op === '>=') op = '<=';
    }
    if (Math.abs(rhs) <= EPS) rhs = 0;
    return { coeffs, op, rhs };
  });

  // Alokasi kolom variabel slack, surplus, dan artificial
  let totalVars = numVars;
  const meta = norm.map((c) => {
    if (c.op === '<=') {
      return { s: totalVars++, e: -1, a: -1 };
    }
    if (c.op === '>=') {
      return { s: -1, e: totalVars++, a: totalVars++ };
    }
    return { s: -1, e: -1, a: totalVars++ };
  });

  const m = norm.length;
  const rhsCol = totalVars;
  const tableau = Array.from({ length: m + 1 }, () => Array(totalVars + 1).fill(0));
  const basis = Array(m).fill(-1);
  const artificialSet = new Set();

  for (let i = 0; i < m; i++) {
    for (let j = 0; j < numVars; j++) {
      tableau[i][j] = norm[i].coeffs[j];
    }
    tableau[i][rhsCol] = norm[i].rhs;

    if (meta[i].s !== -1) {
      tableau[i][meta[i].s] = 1;
      basis[i] = meta[i].s;
    } else if (meta[i].e !== -1) {
      tableau[i][meta[i].e] = -1;
      tableau[i][meta[i].a] = 1;
      basis[i] = meta[i].a;
      artificialSet.add(meta[i].a);
    } else {
      tableau[i][meta[i].a] = 1;
      basis[i] = meta[i].a;
      artificialSet.add(meta[i].a);
    }
  }

  let totalIterations = 0;

  const pivot = (leave, enter) => {
    const pivotVal = tableau[leave][enter];
    for (let j = 0; j <= rhsCol; j++) {
      tableau[leave][j] /= pivotVal;
    }
    for (let r = 0; r <= m; r++) {
      if (r === leave) continue;
      const factor = tableau[r][enter];
      if (Math.abs(factor) > 1e-12) {
        for (let j = 0; j <= rhsCol; j++) {
          tableau[r][j] -= factor * tableau[leave][j];
        }
      }
    }
    basis[leave] = enter;
  };

  const runSimplexLoop = (activeRows) => {
    let localIter = 0;
    const maxIter = 1000;

    while (localIter < maxIter) {
      // Gunakan aturan Dantzig di awal, pindah ke Bland jika iterasi panjang (cegah cycling)
      const useBland = localIter > 50;
      let enter = -1;
      let mostNeg = -EPS;

      for (let j = 0; j < totalVars; j++) {
        if (artificialSet.has(j)) continue;
        const val = tableau[m][j];
        if (val < -EPS) {
          if (useBland) {
            enter = j;
            break;
          }
          if (val < mostNeg) {
            mostNeg = val;
            enter = j;
          }
        }
      }

      if (enter === -1) return 'Optimal';

      let leave = -1;
      let minRatio = Infinity;
      let leaveBasis = Infinity;

      for (const i of activeRows) {
        const a = tableau[i][enter];
        if (a > 1e-9) {
          const rhsVal = tableau[i][rhsCol] < 0 && tableau[i][rhsCol] > -EPS ? 0 : tableau[i][rhsCol];
          const ratio = rhsVal / a;
          if (ratio < minRatio - 1e-10 || (Math.abs(ratio - minRatio) <= 1e-10 && basis[i] < leaveBasis)) {
            minRatio = ratio;
            leave = i;
            leaveBasis = basis[i];
          }
        }
      }

      if (leave === -1) return 'Unbounded';

      pivot(leave, enter);
      localIter++;
      totalIterations++;
    }

    return 'Optimal';
  };

  let activeRows = Array.from({ length: m }, (_, i) => i);

  // Fase I (hanya jika ada variabel artificial dari kendala >= atau =)
  if (artificialSet.size > 0) {
    tableau[m].fill(0);
    for (const a of artificialSet) {
      tableau[m][a] = 1;
    }
    for (let i = 0; i < m; i++) {
      if (artificialSet.has(basis[i])) {
        for (let j = 0; j <= rhsCol; j++) {
          tableau[m][j] -= tableau[i][j];
        }
      }
    }

    runSimplexLoop(activeRows);

    if (tableau[m][rhsCol] < -1e-5) {
      return {
        status: 'Infeasible',
        values: Array(numVars).fill(0),
        maxProfit: 0,
        iterations: totalIterations
      };
    }

    // Keluarkan variabel artificial dari basis (atau tandai baris redundan)
    const remainingRows = [];
    for (const i of activeRows) {
      if (artificialSet.has(basis[i])) {
        let swapped = false;
        for (let j = 0; j < totalVars; j++) {
          if (!artificialSet.has(j) && Math.abs(tableau[i][j]) > EPS) {
            pivot(i, j);
            swapped = true;
            break;
          }
        }
        if (swapped) remainingRows.push(i);
      } else {
        remainingRows.push(i);
      }
    }
    activeRows = remainingRows;
  }

  // Fase II: optimasi fungsi tujuan asli
  tableau[m].fill(0);
  for (let j = 0; j < numVars; j++) {
    tableau[m][j] = -(Number(objCoeffs[j]) || 0);
  }
  for (const i of activeRows) {
    const b = basis[i];
    const factor = tableau[m][b];
    if (Math.abs(factor) > 1e-12) {
      for (let j = 0; j <= rhsCol; j++) {
        tableau[m][j] -= factor * tableau[i][j];
      }
    }
  }

  const finalStatus = runSimplexLoop(activeRows);
  if (finalStatus !== 'Optimal') {
    return {
      status: finalStatus,
      values: Array(numVars).fill(0),
      maxProfit: 0,
      iterations: totalIterations
    };
  }

  const rawValues = Array(numVars).fill(0);
  for (const i of activeRows) {
    if (basis[i] < numVars) {
      rawValues[basis[i]] = Math.abs(tableau[i][rhsCol]) < 1e-7 ? 0 : tableau[i][rhsCol];
    }
  }

  const cleanValues = rawValues.map((v) => Number(v.toFixed(4)));
  const rawZ = objCoeffs.reduce((sum, c, j) => sum + (Number(c) || 0) * rawValues[j], 0);
  const maxProfit = Math.abs(rawZ) < 1e-6 ? 0 : Number(rawZ.toFixed(2));

  return {
    status: 'Optimal',
    values: cleanValues,
    maxProfit,
    iterations: totalIterations
  };
}

/**
 * Class LinearProgrammingSolver
 * Mendukung 1, 2, hingga n variabel keputusan.
 * - n = 2: menampilkan pula tabel Corner Point Enumeration & grafik garis 2D.
 * - n != 2: diselesaikan dengan Two-Phase Simplex & visualisasi grafik batang.
 */
class LinearProgrammingSolver {
  constructor(products = [], rawConstraints = []) {
    this.products = products.map((p, idx) => {
      if (typeof p === 'object' && p !== null) {
        return {
          name: (p.name || `Produk ${idx + 1}`).trim(),
          profit: parseFloat(p.profit) || 0
        };
      }
      return { name: `Produk ${idx + 1}`, profit: parseFloat(p) || 0 };
    });

    this.numVars = this.products.length;
    this.objCoeffs = this.products.map((p) => p.profit);
    this.constraints = rawConstraints.map(
      (c) => new ConstraintEntity(c.resourceName, c.coefficients, c.rhsLimit, c.unit, this.numVars)
    );
  }

  getBaseConstraints() {
    return this.constraints.map((c) => ({
      coeffs: c.coefficients,
      op: '<=',
      rhs: c.b
    }));
  }

  evaluateObjective(values) {
    return this.objCoeffs.reduce((sum, c, j) => sum + c * (values[j] || 0), 0);
  }

  // Pencarian titik pojok (khusus n = 2 untuk tabel & grafik daerah layak)
  evaluate2DCornerPoints(optimalValues, integerMode = false) {
    const isFeasible = (x, y) => x >= -1e-6 && y >= -1e-6 &&
      this.constraints.every((c) => c.isSatisfied([x, y], 1e-5));

    const snapToFeasibleInteger = (ptX, ptY) => {
      const rx = Math.round(ptX);
      const ry = Math.round(ptY);
      if (Math.abs(ptX - rx) < 1e-6 && Math.abs(ptY - ry) < 1e-6) {
        return isFeasible(rx, ry) ? { x: rx, y: ry, rounded: false } : null;
      }

      const list = [];
      const seen = new Set();
      [Math.floor(ptX), Math.ceil(ptX)].forEach((ix) => {
        [Math.floor(ptY), Math.ceil(ptY)].forEach((iy) => {
          const key = `${ix},${iy}`;
          if (ix < 0 || iy < 0 || seen.has(key)) return;
          seen.add(key);
          if (isFeasible(ix, iy)) {
            list.push({
              x: ix,
              y: iy,
              z: this.evaluateObjective([ix, iy]),
              dist: Math.hypot(ix - ptX, iy - ptY)
            });
          }
        });
      });

      const fx = Math.max(0, Math.floor(ptX));
      const fy = Math.max(0, Math.floor(ptY));
      const fKey = `${fx},${fy}`;
      if (!seen.has(fKey) && isFeasible(fx, fy)) {
        list.push({
          x: fx,
          y: fy,
          z: this.evaluateObjective([fx, fy]),
          dist: Math.hypot(fx - ptX, fy - ptY)
        });
      }

      if (list.length === 0) return null;
      list.sort((a, b) => (b.z - a.z) || (a.dist - b.dist));
      return {
        x: list[0].x,
        y: list[0].y,
        rounded: true,
        origX: Number(ptX.toFixed(2)),
        origY: Number(ptY.toFixed(2))
      };
    };

    const candidates = [{ x1: 0, x2: 0, source: 'Titik asal (0, 0)', isIntersection: false }];

    this.constraints.forEach((c) => {
      const [a1, a2] = c.coefficients;
      if (Math.abs(a1) > 1e-9) {
        candidates.push({
          x1: c.b / a1,
          x2: 0,
          source: `Kendala: ${c.resourceName} (potong sumbu X₁)`,
          isIntersection: false
        });
      }
      if (Math.abs(a2) > 1e-9) {
        candidates.push({
          x1: 0,
          x2: c.b / a2,
          source: `Kendala: ${c.resourceName} (potong sumbu X₂)`,
          isIntersection: false
        });
      }
    });

    // Perpotongan antar 2 kendala (Aturan Cramer)
    for (let i = 0; i < this.constraints.length; i++) {
      for (let j = i + 1; j < this.constraints.length; j++) {
        const cA = this.constraints[i];
        const cB = this.constraints[j];
        const [a1, a2] = cA.coefficients;
        const [b1, b2] = cB.coefficients;
        const det = a1 * b2 - a2 * b1;

        if (Math.abs(det) > 1e-9) {
          const x1 = (cA.b * b2 - cB.b * a2) / det;
          const x2 = (a1 * cB.b - b1 * cA.b) / det;
          candidates.push({
            x1,
            x2,
            source: `Perpotongan kendala: ${cA.resourceName} ∩ ${cB.resourceName}`,
            isIntersection: true
          });
        }
      }
    }

    const normalized = [];
    candidates.forEach((pt) => {
      const cx1 = Math.abs(pt.x1) < 1e-7 ? 0 : pt.x1;
      const cx2 = Math.abs(pt.x2) < 1e-7 ? 0 : pt.x2;

      if (integerMode) {
        if (!isFeasible(cx1, cx2)) return;
        const snapped = snapToFeasibleInteger(cx1, cx2);
        if (!snapped) return;
        const src = snapped.rounded
          ? `${pt.source} (dibulatkan layak dari ${snapped.origX}, ${snapped.origY})`
          : pt.source;
        normalized.push({
          x1: snapped.x,
          x2: snapped.y,
          source: src,
          isIntersection: Boolean(pt.isIntersection)
        });
      } else {
        normalized.push({
          x1: cx1,
          x2: cx2,
          source: pt.source,
          isIntersection: Boolean(pt.isIntersection)
        });
      }
    });

    // Deduplikasi titik berimpit; prioritaskan tanda titik potong jika berimpit dengan titik sumbu
    const unique = [];
    normalized.forEach((pt) => {
      const existing = unique.find((u) => Math.abs(u.x1 - pt.x1) < 1e-5 && Math.abs(u.x2 - pt.x2) < 1e-5);
      if (!existing) {
        unique.push({ ...pt });
      } else if (pt.isIntersection && !existing.isIntersection) {
        existing.isIntersection = true;
        existing.source = pt.source;
      }
    });

    if (integerMode && optimalValues && optimalValues.length >= 2) {
      const ox = Math.round(optimalValues[0]);
      const oy = Math.round(optimalValues[1]);
      if (!unique.some((u) => Math.abs(u.x1 - ox) < 1e-4 && Math.abs(u.x2 - oy) < 1e-4)) {
        unique.push({
          x1: ox,
          x2: oy,
          source: 'Solusi optimal Integer (Branch & Bound)',
          isIntersection: false
        });
      }
    }

    const p1Name = (this.products[0] && this.products[0].name) || 'Produk 1';
    const p2Name = (this.products[1] && this.products[1].name) || 'Produk 2';
    let optimalMarked = false;

    return unique.map((pt) => {
      const feasible = isFeasible(pt.x1, pt.x2);
      const rx1 = integerMode ? Math.round(pt.x1) : Number(pt.x1.toFixed(4));
      const rx2 = integerMode ? Math.round(pt.x2) : Number(pt.x2.toFixed(4));
      const zCoords = integerMode ? [rx1, rx2] : [pt.x1, pt.x2];
      const zValue = Number(this.evaluateObjective(zCoords).toFixed(2));
      const isOpt = feasible && !optimalMarked && optimalValues &&
        Math.abs(rx1 - optimalValues[0]) < 1e-4 &&
        Math.abs(rx2 - optimalValues[1]) < 1e-4;
      if (isOpt) optimalMarked = true;

      return {
        x1: rx1,
        x2: rx2,
        productionLabel: `${p1Name}: ${rx1} unit, ${p2Name}: ${rx2} unit`,
        zValue,
        feasible,
        isIntersection: Boolean(pt.isIntersection),
        source: pt.source,
        isOptimal: isOpt
      };
    });
  }

  buildResourceAnalysis(optimalValues) {
    return this.constraints.map((c) => {
      const used = Number(c.calculateUsage(optimalValues).toFixed(2));
      const slack = Number(c.calculateSlack(optimalValues).toFixed(2));
      const utilizationPct = c.b > 0
        ? Math.min(100, Number(((used / c.b) * 100).toFixed(1)))
        : (used > 0 ? 100 : 0);

      return {
        resourceName: c.resourceName,
        coefficients: c.coefficients,
        rhsLimit: c.b,
        unit: c.unit,
        used,
        slack,
        utilizationPct,
        isBinding: slack === 0
      };
    });
  }

  buildChartData(optimalValues, maxProfit, evaluatedPoints = []) {
    if (this.numVars === 2) {
      const feasiblePoints = evaluatedPoints.filter((p) => p.feasible);
      const maxX = Math.max(...feasiblePoints.map((p) => p.x1), optimalValues[0] || 0, 10) * 1.35;
      const maxY = Math.max(...feasiblePoints.map((p) => p.x2), optimalValues[1] || 0, 10) * 1.35;

      const lines = this.constraints.map((c) => {
        const [a1, a2] = c.coefficients;
        let coords = [];
        if (Math.abs(a1) > 1e-9 && Math.abs(a2) > 1e-9) {
          coords = [
            { x: 0, y: Number((c.b / a2).toFixed(2)) },
            { x: Number((c.b / a1).toFixed(2)), y: 0 }
          ];
        } else if (Math.abs(a1) > 1e-9) {
          const xVal = Number((c.b / a1).toFixed(2));
          coords = [{ x: xVal, y: 0 }, { x: xVal, y: Number(maxY.toFixed(2)) }];
        } else if (Math.abs(a2) > 1e-9) {
          const yVal = Number((c.b / a2).toFixed(2));
          coords = [{ x: 0, y: yVal }, { x: Number(maxX.toFixed(2)), y: yVal }];
        }
        return {
          label: `${c.resourceName} (${a1}X₁ + ${a2}X₂ ≤ ${c.b})`,
          data: coords
        };
      });

      return {
        mode: '2d',
        xLabel: `${this.products[0].name} (X₁)`,
        yLabel: `${this.products[1].name} (X₂)`,
        lines,
        feasiblePoints: feasiblePoints.map((p) => ({
          x: p.x1,
          y: p.x2,
          z: p.zValue,
          source: p.source,
          production: p.productionLabel
        })),
        optimalPoint: {
          x: optimalValues[0],
          y: optimalValues[1],
          z: maxProfit,
          production: `${this.products[0].name}: ${optimalValues[0]} unit, ${this.products[1].name}: ${optimalValues[1]} unit`
        }
      };
    }

    return {
      mode: 'bar',
      labels: this.products.map((p, i) => `X${toSubscript(i + 1)}: ${p.name}`),
      quantities: optimalValues,
      profits: this.products.map((p, i) => Number((p.profit * (optimalValues[i] || 0)).toFixed(2)))
    };
  }

  buildResultObject(status, method, optimalValues, maxProfit, iterations, lpRelaxationProfit = null, integerMode = false) {
    if (status !== 'Optimal') {
      return {
        status,
        method,
        numVars: this.numVars,
        optimalValues: Array(this.numVars).fill(0),
        optimalPoint: this.numVars === 2 ? { x1: 0, x2: 0 } : null,
        maxProfit: 0,
        lpRelaxationProfit,
        iterations,
        evaluatedPoints: [],
        resourceAnalysis: [],
        chartData: { mode: this.numVars === 2 ? '2d' : 'bar', lines: [], feasiblePoints: [], optimalPoint: null, labels: [], quantities: [], profits: [] }
      };
    }

    const evaluatedPoints = this.numVars === 2 ? this.evaluate2DCornerPoints(optimalValues, integerMode) : [];
    const resourceAnalysis = this.buildResourceAnalysis(optimalValues);
    const chartData = this.buildChartData(optimalValues, maxProfit, evaluatedPoints);

    return {
      status,
      method,
      numVars: this.numVars,
      optimalValues,
      optimalPoint: this.numVars === 2 ? { x1: optimalValues[0], x2: optimalValues[1] } : null,
      maxProfit,
      lpRelaxationProfit,
      iterations,
      evaluatedPoints,
      resourceAnalysis,
      chartData
    };
  }

  solve() {
    const method = this.numVars === 2
      ? 'Linear Programming (Corner Point & Cramer / Simplex)'
      : 'Linear Programming (Two-Phase Simplex)';

    const res = solveTwoPhaseSimplex(this.numVars, this.objCoeffs, this.getBaseConstraints());
    return this.buildResultObject(res.status, method, res.values, res.maxProfit, res.iterations);
  }
}

/**
 * Class IntegerProgrammingSolver
 * Mencari solusi bilangan bulat optimal dengan Branch & Bound di atas Simplex.
 */
class IntegerProgrammingSolver extends LinearProgrammingSolver {
  solve() {
    const method = 'Integer Programming (Branch & Bound + Simplex)';
    const baseConstraints = this.getBaseConstraints();
    const rootLP = solveTwoPhaseSimplex(this.numVars, this.objCoeffs, baseConstraints);

    if (rootLP.status !== 'Optimal') {
      return this.buildResultObject(rootLP.status, method, [], 0, rootLP.iterations, null, true);
    }

    let bestValues = null;
    let bestZ = -Infinity;
    let totalIterations = rootLP.iterations;
    let nodesExplored = 0;
    const MAX_NODES = 1000;

    // Stack DFS (Branch & Bound)
    const stack = [{ extraBounds: [], lpResult: rootLP }];

    while (stack.length > 0 && nodesExplored < MAX_NODES) {
      const node = stack.pop();
      nodesExplored++;

      const lp = node.lpResult || solveTwoPhaseSimplex(
        this.numVars,
        this.objCoeffs,
        baseConstraints.concat(node.extraBounds)
      );
      if (!node.lpResult) totalIterations += lp.iterations;

      if (lp.status !== 'Optimal') continue;
      if (bestValues !== null && lp.maxProfit <= bestZ + 1e-7) continue;

      // Cari variabel pecahan yang paling dekat ke 0.5
      let fracIdx = -1;
      let bestDist = Infinity;
      for (let j = 0; j < this.numVars; j++) {
        const v = lp.values[j];
        const frac = v - Math.floor(v);
        const distToInt = Math.min(frac, 1 - frac);
        if (distToInt > 1e-5) {
          const distToHalf = Math.abs(frac - 0.5);
          if (distToHalf < bestDist) {
            bestDist = distToHalf;
            fracIdx = j;
          }
        }
      }

      if (fracIdx === -1) {
        const intVals = lp.values.map((v) => Math.round(v));
        const intZ = Number(this.evaluateObjective(intVals).toFixed(2));
        if (intZ > bestZ + 1e-7) {
          bestZ = intZ;
          bestValues = intVals;
        }
        continue;
      }

      const val = lp.values[fracIdx];
      const unitVec = Array(this.numVars).fill(0);
      unitVec[fracIdx] = 1;

      stack.push({
        extraBounds: node.extraBounds.concat([{ coeffs: unitVec, op: '<=', rhs: Math.floor(val) }])
      });
      stack.push({
        extraBounds: node.extraBounds.concat([{ coeffs: unitVec, op: '>=', rhs: Math.ceil(val) }])
      });
    }

    if (!bestValues) {
      return this.buildResultObject('Infeasible', method, [], 0, totalIterations, rootLP.maxProfit, true);
    }

    return this.buildResultObject('Optimal', method, bestValues, bestZ, totalIterations, rootLP.maxProfit, true);
  }
}

class SolverFactory {
  static create(solverType, products, rawConstraints) {
    if (solverType === 'INTEGER') {
      return new IntegerProgrammingSolver(products, rawConstraints);
    }
    return new LinearProgrammingSolver(products, rawConstraints);
  }
}

module.exports = {
  ConstraintEntity,
  LinearProgrammingSolver,
  IntegerProgrammingSolver,
  SolverFactory,
  toSubscript
};