/**
 * Class AIExplanationService
 * Memakai AI (Gemini API) untuk menjelaskan opsi Paling Optimal saja
 * (titik potong antar dua garis kendala yang layak), BUKAN opsi Paling Untung.
 * Pada mode INTEGER, seluruh output unit dibulatkan layak ke bilangan bulat.
 *
 * Konfigurasi (file .env atau environment variable):
 *   GEMINI_API_KEY = API key dari Google AI Studio (aistudio.google.com)
 *   GEMINI_MODEL   = (opsional) nama model, default 'gemini-3.5-flash-lite'
 */

function toSubscript(num) {
  const subs = '₀₁₂₃₄₅₆₇₈₉';
  return String(num)
    .split('')
    .map((ch) => subs[Number(ch)] || ch)
    .join('');
}

function roundNum(val, digits = 2) {
  const n = Number(Number(val).toFixed(digits));
  return Object.is(n, -0) ? 0 : n;
}

class AIExplanationService {
  constructor() {
    this.baseUrl = 'https://generativelanguage.googleapis.com/v1beta/models';
    this.timeoutMs = 45000;
    this.maxOptionsInPrompt = 15;
  }

  get apiKey() {
    return (process.env.GEMINI_API_KEY || '').trim();
  }

  get model() {
    return (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  }

  isConfigured() {
    return this.apiKey !== '';
  }

  isFeasible2D(x, y, reduced) {
    return x >= -1e-6 && y >= -1e-6 &&
      reduced.every((c) => c.aX * x + c.aY * y <= c.rhs + 1e-5);
  }

  // Membulatkan titik layak kontinu ke tetangga bilangan bulat layak dengan Z tertinggi
  snapToFeasibleInteger2D(ptX, ptY, reduced, profitX, profitY, fixedZ) {
    const rx = Math.round(ptX);
    const ry = Math.round(ptY);
    if (Math.abs(ptX - rx) < 1e-6 && Math.abs(ptY - ry) < 1e-6) {
      return this.isFeasible2D(rx, ry, reduced) ? { x: rx, y: ry, rounded: false } : null;
    }

    const candidates = [];
    const seen = new Set();
    [Math.floor(ptX), Math.ceil(ptX)].forEach((ix) => {
      [Math.floor(ptY), Math.ceil(ptY)].forEach((iy) => {
        const key = `${ix},${iy}`;
        if (ix < 0 || iy < 0 || seen.has(key)) return;
        seen.add(key);
        if (this.isFeasible2D(ix, iy, reduced)) {
          candidates.push({
            x: ix,
            y: iy,
            z: profitX * ix + profitY * iy + fixedZ,
            dist: Math.hypot(ix - ptX, iy - ptY)
          });
        }
      });
    });

    const fx = Math.max(0, Math.floor(ptX));
    const fy = Math.max(0, Math.floor(ptY));
    const floorKey = `${fx},${fy}`;
    if (!seen.has(floorKey) && this.isFeasible2D(fx, fy, reduced)) {
      candidates.push({
        x: fx,
        y: fy,
        z: profitX * fx + profitY * fy + fixedZ,
        dist: Math.hypot(fx - ptX, fy - ptY)
      });
    }

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => (b.z - a.z) || (a.dist - b.dist));
    const best = candidates[0];
    return {
      x: best.x,
      y: best.y,
      rounded: true,
      origX: roundNum(ptX, 2),
      origY: roundNum(ptY, 2)
    };
  }

  // Menghitung pemakaian dan sisa (slack) seluruh bahan/sumber daya untuk satu kombinasi produksi
  computeResourceUsage(values, constraints) {
    return (constraints || []).map((c) => {
      const coeffs = Array.isArray(c.coefficients) ? c.coefficients : [];
      const rhs = Number(c.rhsLimit) || 0;
      const rawUsed = coeffs.reduce(
        (sum, coef, idx) => sum + (Number(coef) || 0) * (Number(values[idx]) || 0),
        0
      );
      const used = roundNum(rawUsed, 2);
      const rawSlack = rhs - rawUsed;
      const slack = Math.abs(rawSlack) < 1e-6 ? 0 : roundNum(rawSlack, 2);

      return {
        resourceName: c.resourceName,
        used,
        rhsLimit: rhs,
        unit: c.unit || 'unit',
        slack,
        isBinding: slack === 0
      };
    });
  }

  formatProductionText(products, fullValues) {
    if (products.length <= 6) {
      return products
        .map((p, idx) => `${p.name} (X${toSubscript(idx + 1)}): ${fullValues[idx] ?? 0} unit`)
        .join(', ');
    }

    const nonZero = products
      .map((p, idx) => ({ name: p.name, sym: `X${toSubscript(idx + 1)}`, qty: fullValues[idx] ?? 0 }))
      .filter((item) => Math.abs(item.qty) > 1e-6);

    if (nonZero.length === 0) return 'semua produk 0 unit';
    return nonZero.map((item) => `${item.name} (${item.sym}): ${item.qty} unit`).join(', ') +
      ' (produk lain: 0 unit)';
  }

  // Menyaring khusus opsi Paling Optimal (titik potong kendala) dan mengecualikan Paling Untung
  selectOptimalOptions(allFeasible) {
    const allIntersections = allFeasible.filter((o) => o.isIntersection);
    const optimalOnly = allIntersections.filter((o) => !o.isMaxProfit);

    if (optimalOnly.length > 0) {
      return {
        mode: 'OPTIMAL_ONLY',
        selected: optimalOnly,
        modeNote: ''
      };
    }

    if (allIntersections.length > 0) {
      return {
        mode: 'COINCIDES_WITH_MAX',
        selected: allIntersections,
        modeNote: 'Pada skenario ini, tidak ada titik potong kendala yang terpisah; satu-satunya titik potong layak kebetulan berada pada koordinat keuntungan tertinggi.'
      };
    }

    return {
      mode: 'NONE',
      selected: [],
      modeNote: 'Pada skenario ini tidak ditemukan titik potong layak antar dua garis kendala.'
    };
  }

  // Menyusun opsi Paling Optimal (sinkron dengan aturan irisan & mode INTEGER pada views/results.ejs)
  evaluateOptimalOptions(scenario, solution) {
    const products = scenario.products || [];
    const constraints = scenario.constraints || [];
    const optimalValues = solution.optimalValues || [];
    const isIntegerMode = scenario.solverType === 'INTEGER';

    if (products.length < 2 || solution.status !== 'Optimal') {
      return {
        sliceNote: '',
        coordHeader: '',
        mode: 'NONE',
        modeNote: products.length < 2
          ? 'Skenario hanya memiliki 1 produk sehingga tidak terdapat titik potong antar dua garis kendala.'
          : `Status solusi: ${solution.status}.`,
        options: [],
        totalCount: 0
      };
    }

    // Pasangan sumbu default yang sama dengan views/results.ejs
    const activeIndices = optimalValues
      .map((val, idx) => ({ val: Number(val) || 0, idx }))
      .filter((item) => item.val > 1e-6)
      .map((item) => item.idx);

    let pair = [];
    if (activeIndices.length >= 2) {
      pair = [activeIndices[0], activeIndices[1]].sort((a, b) => a - b);
    } else if (activeIndices.length === 1) {
      const only = activeIndices[0];
      const other = only === 0 ? 1 : 0;
      pair = [only, other].sort((a, b) => a - b);
    } else {
      pair = [0, 1];
    }

    const [xIdx, yIdx] = pair;
    const subX = `X${toSubscript(xIdx + 1)}`;
    const subY = `X${toSubscript(yIdx + 1)}`;
    const coordHeader = `Koordinat (${subX}, ${subY})`;

    const fixedPairs = products
      .map((p, idx) => (idx !== xIdx && idx !== yIdx
        ? `X${toSubscript(idx + 1)} (${p.name}) = ${isIntegerMode ? Math.round(Number(optimalValues[idx]) || 0) : roundNum(optimalValues[idx] ?? 0, 4)} unit`
        : null))
      .filter(Boolean);
    const sliceNote = fixedPairs.length > 0
      ? `Karena terdapat ${products.length} produk, pencarian titik potong memakai irisan 2D (${products[xIdx].name} & ${products[yIdx].name}) dengan variabel lain dikunci pada nilai optimal: ${fixedPairs.join(', ')}.`
      : '';

    const reduced = constraints.map((c) => {
      const coeffs = Array.isArray(c.coefficients) ? c.coefficients : [];
      let fixedUsage = 0;
      coeffs.forEach((coef, idx) => {
        if (idx !== xIdx && idx !== yIdx) {
          fixedUsage += (Number(coef) || 0) * (Number(optimalValues[idx]) || 0);
        }
      });
      const rawRhs = (Number(c.rhsLimit) || 0) - fixedUsage;
      return {
        resourceName: c.resourceName,
        aX: Number(coeffs[xIdx]) || 0,
        aY: Number(coeffs[yIdx]) || 0,
        rhs: Math.abs(rawRhs) < 1e-7 ? 0 : rawRhs
      };
    });

    let fixedZ = 0;
    products.forEach((p, idx) => {
      if (idx !== xIdx && idx !== yIdx) {
        fixedZ += (Number(p.profit) || 0) * (Number(optimalValues[idx]) || 0);
      }
    });
    const profitX = Number((products[xIdx] && products[xIdx].profit) || 0);
    const profitY = Number((products[yIdx] && products[yIdx].profit) || 0);

    // Kumpulkan kandidat titik pojok (termasuk potong sumbu untuk penentuan maxFeasibleZ yang akurat)
    const rawCandidates = [{ x: 0, y: 0, source: 'Titik asal (0, 0)', isIntersection: false }];
    reduced.forEach((c) => {
      if (Math.abs(c.aX) > 1e-9) {
        rawCandidates.push({
          x: c.rhs / c.aX,
          y: 0,
          source: `Kendala: ${c.resourceName} (potong sumbu ${subX})`,
          isIntersection: false
        });
      }
      if (Math.abs(c.aY) > 1e-9) {
        rawCandidates.push({
          x: 0,
          y: c.rhs / c.aY,
          source: `Kendala: ${c.resourceName} (potong sumbu ${subY})`,
          isIntersection: false
        });
      }
    });

    for (let i = 0; i < reduced.length; i++) {
      for (let j = i + 1; j < reduced.length; j++) {
        const A = reduced[i];
        const B = reduced[j];
        const det = A.aX * B.aY - A.aY * B.aX;
        if (Math.abs(det) > 1e-9) {
          rawCandidates.push({
            x: (A.rhs * B.aY - B.rhs * A.aY) / det,
            y: (A.aX * B.rhs - B.aX * A.rhs) / det,
            source: `Perpotongan kendala: ${A.resourceName} ∩ ${B.resourceName}`,
            isIntersection: true
          });
        }
      }
    }

    // Saring titik layak; bila mode INTEGER aktif, bulatkan ke tetangga bilangan bulat layak
    const feasibleCandidates = [];
    rawCandidates.forEach((pt) => {
      const cx = Math.abs(pt.x) < 1e-7 ? 0 : pt.x;
      const cy = Math.abs(pt.y) < 1e-7 ? 0 : pt.y;
      if (!this.isFeasible2D(cx, cy, reduced)) return;

      if (isIntegerMode) {
        const snapped = this.snapToFeasibleInteger2D(cx, cy, reduced, profitX, profitY, fixedZ);
        if (!snapped) return;
        const sourceText = snapped.rounded
          ? `${pt.source} (dibulatkan layak dari ${snapped.origX}, ${snapped.origY})`
          : pt.source;
        feasibleCandidates.push({
          x: snapped.x,
          y: snapped.y,
          source: sourceText,
          isIntersection: Boolean(pt.isIntersection)
        });
      } else {
        feasibleCandidates.push({
          x: cx,
          y: cy,
          source: pt.source,
          isIntersection: Boolean(pt.isIntersection)
        });
      }
    });

    // Deduplikasi titik berimpit; prioritaskan tanda titik potong jika berimpit dengan titik sumbu
    const uniqueCandidates = [];
    feasibleCandidates.forEach((pt) => {
      const existing = uniqueCandidates.find(
        (u) => Math.abs(u.x - pt.x) < 1e-5 && Math.abs(u.y - pt.y) < 1e-5
      );
      if (!existing) {
        uniqueCandidates.push({ ...pt });
      } else if (pt.isIntersection && !existing.isIntersection) {
        existing.isIntersection = true;
        existing.source = pt.source;
      }
    });

    const buildFullValues = (rx, ry) => products.map((_, idx) => {
      if (idx === xIdx) return rx;
      if (idx === yIdx) return ry;
      return isIntegerMode ? Math.round(Number(optimalValues[idx]) || 0) : roundNum(optimalValues[idx] ?? 0, 4);
    });

    const feasiblePoints = uniqueCandidates.map((pt) => {
      const rx = isIntegerMode ? Math.round(pt.x) : roundNum(pt.x, 4);
      const ry = isIntegerMode ? Math.round(pt.y) : roundNum(pt.y, 4);
      const fullValues = buildFullValues(rx, ry);
      return {
        x: rx,
        y: ry,
        fullValues,
        isIntersection: pt.isIntersection,
        source: pt.source,
        coordText: `(${rx}, ${ry})`,
        zValue: roundNum(profitX * rx + profitY * ry + fixedZ, 2)
      };
    });

    // Sertakan solusi optimal Branch & Bound agar perhitungan maxFeasibleZ akurat
    const optX = isIntegerMode ? Math.round(Number(optimalValues[xIdx]) || 0) : roundNum(optimalValues[xIdx] ?? 0, 4);
    const optY = isIntegerMode ? Math.round(Number(optimalValues[yIdx]) || 0) : roundNum(optimalValues[yIdx] ?? 0, 4);
    const hasOptPoint = feasiblePoints.some(
      (pt) => Math.abs(pt.x - optX) < 1e-4 && Math.abs(pt.y - optY) < 1e-4
    );
    if (!hasOptPoint) {
      feasiblePoints.push({
        x: optX,
        y: optY,
        fullValues: buildFullValues(optX, optY),
        isIntersection: false,
        source: 'Solusi optimal Integer (Branch & Bound)',
        coordText: `(${optX}, ${optY})`,
        zValue: roundNum(solution.maxProfit, 2)
      });
    }

    const maxFeasibleZ = feasiblePoints.length > 0
      ? Math.max(...feasiblePoints.map((p) => p.zValue))
      : 0;

    const enriched = feasiblePoints
      .map((pt) => {
        const isMaxProfit = maxFeasibleZ > 1e-6 && Math.abs(pt.zValue - maxFeasibleZ) < 1e-4;
        const resources = this.computeResourceUsage(pt.fullValues, constraints);
        const bindingNames = resources.filter((r) => r.isBinding).map((r) => r.resourceName);
        const looseItems = resources.filter((r) => !r.isBinding);
        const looseText = looseItems.length > 0
          ? looseItems
              .map((r) => `${r.resourceName} (${r.slack.toLocaleString('id-ID')} ${r.unit})`)
              .join(', ')
          : 'tidak ada (semua habis)';

        return {
          ...pt,
          isMaxProfit,
          productionText: this.formatProductionText(products, pt.fullValues),
          resources,
          bindingNames,
          looseText
        };
      })
      .sort((a, b) => b.zValue - a.zValue);

    const { mode, selected, modeNote } = this.selectOptimalOptions(enriched);
    const totalCount = selected.length;
    const options = selected.slice(0, this.maxOptionsInPrompt);

    return { sliceNote, coordHeader, mode, modeNote, options, totalCount };
  }

  formatOptionLine(opt, idx) {
    const rupiah = (n) => Number(n || 0).toLocaleString('id-ID');
    const bindingText = opt.bindingNames.length > 0 ? opt.bindingNames.join(', ') : 'tidak ada';
    return (
      `${idx + 1}. [Paling Optimal] ${opt.productionText} | ${opt.coordText} | ` +
      `Asal: ${opt.source} | Keuntungan Z = Rp ${rupiah(opt.zValue)} | ` +
      `Bahan habis (bottleneck): ${bindingText} | Bahan tersisa: ${opt.looseText}.`
    );
  }

  buildPrompt(scenario, solution) {
    const rupiah = (n) => Number(n || 0).toLocaleString('id-ID');
    const products = scenario.products || [];
    const constraints = scenario.constraints || [];

    const objectiveExpr = products
      .map((p, i) => `${rupiah(p.profit)} X${i + 1} (${p.name})`)
      .join(' + ');

    const constraintList = constraints
      .map((c) => {
        const coeffs = Array.isArray(c.coefficients) ? c.coefficients : [];
        const lhs = coeffs.map((coef, i) => `${coef} X${i + 1}`).join(' + ');
        return `- ${c.resourceName}: ${lhs} <= ${c.rhsLimit} ${c.unit || 'unit'}`;
      })
      .join('\n');

    if (solution.status !== 'Optimal') {
      return [
        'Kamu adalah asisten untuk mahasiswa Teknik Industri. Jelaskan status hasil optimasi produksi berikut ',
        'dengan bahasa Indonesia yang sederhana tanpa tabel dan tanpa simbol markdown.\n\n',
        `Skenario: ${scenario.title}\n`,
        `Metode: ${solution.method || 'Linear Programming'}\n`,
        `Status: ${solution.status}\n`,
        `Kendala:\n${constraintList}\n\n`,
        'Jelaskan secara singkat arti status tersebut dan saran perbaikan data kendala.'
      ].join('');
    }

    const { sliceNote, coordHeader, mode, modeNote, options, totalCount } =
      this.evaluateOptimalOptions(scenario, solution);

    if (mode === 'NONE' || options.length === 0) {
      return [
        'Kamu adalah asisten untuk mahasiswa Teknik Industri. ',
        'Jelaskan secara singkat (2 paragraf pendek, teks biasa tanpa tabel dan tanpa simbol markdown) ',
        'mengapa tidak ada opsi Paling Optimal (titik potong antar dua garis kendala yang layak) pada skenario berikut, ',
        'beserta saran praktis cara memeriksa atau menyesuaikan kendala. JANGAN membahas atau menyebut opsi Paling Untung.\n\n',
        `Skenario: ${scenario.title}\n`,
        `Catatan: ${modeNote}\n`,
        `Kendala:\n${constraintList}`
      ].join('');
    }

    const optionsText = options.map((opt, idx) => this.formatOptionLine(opt, idx)).join('\n');
    const truncatedNote = totalCount > options.length
      ? `\n(Catatan: ditampilkan ${options.length} titik Paling Optimal teratas dari total ${totalCount} titik.)\n`
      : '';

    const restrictionLine = mode === 'OPTIMAL_ONLY'
      ? '- WAJIB jelaskan HANYA opsi Paling Optimal (titik potong kendala) pada daftar di atas. JANGAN membahas, membandingkan, menyebut, atau menyarankan opsi Paling Untung.\n'
      : '- Jelaskan titik potong kendala tersebut dari sudut pandang opsi Paling Optimal (sampaikan secara netral catatan bahwa pada skenario ini titik potong tersebut berimpit dengan keuntungan tertinggi).\n';

    const integerRule = scenario.solverType === 'INTEGER'
      ? '- Karena metode yang dipakai adalah Integer Programming, tulis jumlah unit produksi persis sebagai bilangan bulat sesuai data.\n'
      : '';

    return [
      'Kamu adalah asisten untuk mahasiswa Teknik Industri. Jelaskan HANYA opsi Paling Optimal ',
      '(titik potong antar dua garis kendala yang layak) di bawah ini dengan bahasa Indonesia yang sederhana dan mudah dipahami.\n\n',
      `Skenario: ${scenario.title}\n`,
      `Metode: ${solution.method || 'Linear Programming'}\n`,
      `Fungsi tujuan: maksimasi Z = ${objectiveExpr}\n`,
      `Kapasitas kendala:\n${constraintList}\n`,
      sliceNote ? `Catatan irisan: ${sliceNote}\n` : '',
      modeNote ? `Catatan titik potong: ${modeNote}\n` : '',
      `\nData opsi Paling Optimal (format ${coordHeader}):\n`,
      `${optionsText}\n${truncatedNote}\n`,
      'Aturan penulisan (WAJIB ditaati):\n',
      '- Tulis dalam teks biasa tanpa tabel dan tanpa simbol markdown (jangan pakai **, #, atau |).\n',
      restrictionLine,
      integerRule,
      '- Sebutkan nama produk, jumlah unit, nilai keuntungan (Rp), asal perpotongan kendala, bahan/sumber daya yang habis (bottleneck), dan sisa bahannya persis sesuai data.\n',
      '- Jangan mengarang angka di luar data.\n\n',
      'Tulis dalam 3 paragraf pendek:\n',
      '1) Arti hasil Paling Optimal: kombinasi jumlah unit tiap produk, nilai keuntungan, serta bahwa titik tersebut berasal dari perpotongan garis kendala.\n',
      '2) Penggunaan sumber daya: bahan/sumber daya mana yang habis terpakai (bottleneck) dan mana yang masih bersisa.\n',
      '3) Satu atau dua saran praktis untuk meningkatkan hasil produksi pada kombinasi titik potong ini (misalnya menambah kapasitas bahan bottleneck atau memanfaatkan sisa bahan).'
    ].join('');
  }

  async callGemini(prompt) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const activeModel = this.model;
    const url = `${this.baseUrl}/${encodeURIComponent(activeModel)}:generateContent`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 4096 }
        })
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const reason = (data.error && data.error.message) || `HTTP ${response.status}`;
        throw new Error(reason);
      }

      const candidate = (data.candidates || [])[0];
      const parts = (candidate && candidate.content && candidate.content.parts) || [];
      const text = parts
        .filter((part) => part.text && !part.thought)
        .map((part) => part.text)
        .join('\n')
        .trim();

      if (!text) {
        const blockReason =
          (data.promptFeedback && data.promptFeedback.blockReason) ||
          (candidate && candidate.finishReason);
        throw new Error(blockReason ? `Respons AI kosong (${blockReason}).` : 'Respons AI kosong.');
      }

      return { text, source: 'AI', model: activeModel };
    } finally {
      clearTimeout(timer);
    }
  }

  buildFallback(scenario, solution) {
    if (solution.status !== 'Optimal') {
      return `Status solusi: ${solution.status}. Periksa kembali data kendala dan keuntungan pada skenario ini.`;
    }

    const { sliceNote, mode, modeNote, options } = this.evaluateOptimalOptions(scenario, solution);
    if (mode === 'NONE' || options.length === 0) {
      return `${modeNote} Periksa kembali koefisien atau kapasitas kendala jika ingin memunculkan kombinasi titik potong dua kendala.`;
    }

    const listLines = options.map((opt, idx) => this.formatOptionLine(opt, idx)).join('\n');
    const primary = options[0];

    const header = sliceNote
      ? `Berikut penjelasan opsi Paling Optimal (${sliceNote}):`
      : 'Berikut penjelasan opsi Paling Optimal (titik potong antar dua garis kendala):';
    const extraNote = modeNote ? `\nCatatan: ${modeNote}` : '';
    const p1 = `${header}${extraNote}\n${listLines}`;

    const bindingText = primary.bindingNames.length > 0
      ? `Sumber daya yang habis terpakai (bottleneck): ${primary.bindingNames.join(', ')}. Sisa sumber daya lain: ${primary.looseText}.`
      : `Tidak ada sumber daya yang terpakai penuh pada kombinasi ini. Sisa sumber daya: ${primary.looseText}.`;

    const p3 = primary.bindingNames.length > 0
      ? `Untuk meningkatkan hasil pada kombinasi Paling Optimal ini, prioritaskan penambahan kapasitas pada ${primary.bindingNames.join(', ')} dan manfaatkan sisa bahan yang masih tersedia.`
      : 'Kapasitas masih longgar pada kombinasi ini, pertimbangkan menyesuaikan kapasitas atau target produksi.';

    return [p1, bindingText, p3].join('\n\n');
  }

  async explain(scenario, solution) {
    if (!this.isConfigured()) {
      return {
        text: this.buildFallback(scenario, solution),
        source: 'FALLBACK',
        note: 'API key belum diisi, jadi ini penjelasan otomatis tanpa AI. Isi GEMINI_API_KEY di file .env.'
      };
    }

    try {
      return await this.callGemini(this.buildPrompt(scenario, solution));
    } catch (error) {
      const reason = error.name === 'AbortError' ? 'koneksi ke AI timeout' : error.message;
      return {
        text: this.buildFallback(scenario, solution),
        source: 'FALLBACK',
        note: `AI tidak bisa dihubungi (${reason}). Ditampilkan penjelasan otomatis tanpa AI.`
      };
    }
  }
}

module.exports = new AIExplanationService();