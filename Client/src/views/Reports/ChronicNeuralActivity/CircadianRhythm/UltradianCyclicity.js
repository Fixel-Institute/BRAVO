const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;

// Seeded PRNG (mulberry32) so bootstrap results are reproducible
const createRng = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// Power at k cycles/day of a real signal (equivalent to |rfft(x)[k]|^2)
const dftPower = (x, k) => {
  const N = x.length;
  let re = 0, im = 0;
  for (let n = 0; n < N; n++) {
    const phi = 2 * Math.PI * k * n / N;
    re += x[n] * Math.cos(phi);
    im -= x[n] * Math.sin(phi);
  }
  return re * re + im * im;
};

// Equivalent of scipy.signal.find_peaks(x, height=0): returns peak indices
const findPeaks = (x, minHeight = 0) => {
  const peaks = [];
  let i = 1;
  const last = x.length - 1;
  while (i < last) {
    if (x[i - 1] < x[i]) {
      let ahead = i + 1;
      while (ahead < last && x[ahead] === x[i]) ahead++;
      if (x[ahead] < x[i]) {
        const left = i;
        const right = ahead - 1;
        if (x[left] >= minHeight) peaks.push(Math.floor((left + right) / 2));
        i = ahead;
      }
    }
    i++;
  }
  return peaks;
};

// Equivalent of np.percentile (linear interpolation) on a sorted array
const percentileSorted = (sorted, q) => {
  const pos = (q / 100) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/**
 * @param {number[][]} X Array of shape (nDays, nBins); nBins = 240 -> 10 bins per hour
 * @returns {{ultradian_power_ratio:number, daytime_acf_peak:number, estimated_cycle_hours:number,
 *   acf_peak_95ci:[number, number], is_daytime_cyclic:boolean}}
 */
export function analyzeDaytimeCyclicity(X, dayStartHr = 6, dayEndHr = 24, nBoot = 2000, seed = 42) {
  const nDays = X.length;
  const nBins = X[0].length;
  const binsPerHr = Math.floor(nBins / 24);

  const columnMean = (rows) => {
    const out = new Array(nBins).fill(0);
    for (const row of rows) for (let j = 0; j < nBins; j++) out[j] += row[j];
    return out.map((v) => v / rows.length);
  };
  const meanCurve = columnMean(X);

  // 1. Harmonic ratio on the 24h mean profile
  const mu = mean(meanCurve);
  const centered = meanCurve.map((v) => v - mu);
  const pCircadian = dftPower(centered, 1);
  let pUltradian = 0;
  for (let k = 3; k <= 6; k++) pUltradian += dftPower(centered, k);
  const ultradianRatio = pUltradian / (pCircadian + pUltradian + 1e-12);

  // 2. Daytime-only autocorrelation
  const getDaytimeAcfPeak = (curve) => {
    const raw = curve.slice(dayStartHr * binsPerHr, dayEndHr * binsPerHr);
    const m = mean(raw);
    const seg = raw.map((v) => v - m);
    const n = seg.length;
    if (n === 0 || Math.sqrt(mean(seg.map((v) => v * v))) === 0) return [0.0, NaN];

    const acf = new Array(n);
    for (let lag = 0; lag < n; lag++) {
      let s = 0;
      for (let i = 0; i + lag < n; i++) s += seg[i + lag] * seg[i];
      acf[lag] = s;
    }
    const acf0 = acf[0];
    for (let i = 0; i < n; i++) acf[i] /= acf0;

    const minLag = 3 * binsPerHr;
    const maxLag = Math.min(10 * binsPerHr, n - 1);
    const peaks = findPeaks(acf.slice(minLag, maxLag), 0);
    if (peaks.length === 0) return [0.0, NaN];

    let best = peaks[0];
    for (const p of peaks) if (acf[minLag + p] > acf[minLag + best]) best = p;
    const bestIdx = best + minLag;
    return [acf[bestIdx], bestIdx / binsPerHr];
  };

  const [obsPeak, peakLagHr] = getDaytimeAcfPeak(meanCurve);

  // Bootstrap across days for the 95% CI of the secondary ACF peak
  const rng = createRng(seed);
  const bootPeaks = new Array(nBoot);
  for (let b = 0; b < nBoot; b++) {
    const sample = new Array(nDays);
    for (let d = 0; d < nDays; d++) sample[d] = X[Math.floor(rng() * nDays)];
    bootPeaks[b] = getDaytimeAcfPeak(columnMean(sample))[0];
  }
  bootPeaks.sort((a, b) => a - b);
  const ciLow = percentileSorted(bootPeaks, 2.5);
  const ciHigh = percentileSorted(bootPeaks, 97.5);

  return {
    ultradian_power_ratio: ultradianRatio,
    daytime_acf_peak: obsPeak,
    estimated_cycle_hours: peakLagHr,
    acf_peak_95ci: [ciLow, ciHigh],
    is_daytime_cyclic: ciLow > 0.1,
  };
}

export default analyzeDaytimeCyclicity;
