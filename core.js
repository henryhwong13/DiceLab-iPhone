(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ParityCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MIN_ROLLS = 1;
  const MAX_ROLLS = 10000;
  const QUICK_COUNTS = [100, 1000, 5000, 10000];
  const RESULT = Object.freeze({
    EVEN: 0,
    ODD: 1
  });
  const SCORE_TARGET = 0;

  function assertInteger(value, name) {
    if (!Number.isInteger(value)) {
      throw new TypeError(name + ' 必须是整数');
    }
  }

  /**
   * 使用 Web Crypto CSPRNG 生成 count 个独立的随机比特。
   * 每个随机字节的 256 种取值等概率；其最低位为 0 或 1 的数量各占一半，
   * 因此 0=双数、1=单数各为严格的 50%，不存在取模偏差或可预测种子。
   */
  function secureRandomBits(count, cryptoImpl) {
    assertInteger(count, 'count');
    if (count < 0) {
      throw new RangeError('count 不能为负数');
    }

    const source = cryptoImpl || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
    if (!source || typeof source.getRandomValues !== 'function') {
      throw new Error('当前环境缺少密码学随机源 crypto.getRandomValues');
    }

    const bits = new Uint8Array(count);
    const CHUNK = 65536;
    for (let offset = 0; offset < count; offset += CHUNK) {
      const length = Math.min(CHUNK, count - offset);
      const bytes = new Uint8Array(length);
      source.getRandomValues(bytes);
      for (let i = 0; i < length; i += 1) {
        bits[offset + i] = bytes[i] & 1;
      }
    }
    return bits;
  }

  function generateRolls(count, cryptoImpl) {
    assertInteger(count, 'count');
    if (count < MIN_ROLLS || count > MAX_ROLLS) {
      throw new RangeError('投掷次数必须在 ' + MIN_ROLLS + '–' + MAX_ROLLS + ' 之间');
    }
    return secureRandomBits(count, cryptoImpl);
  }

  function parseRollCount(input) {
    const text = String(input == null ? '' : input).replace(/[,\s]/g, '');
    if (!/^\d+$/.test(text)) {
      return { ok: false, error: '请输入 ' + MIN_ROLLS + '–' + MAX_ROLLS + ' 之间的整数' };
    }
    const value = Number(text);
    if (!Number.isSafeInteger(value) || value < MIN_ROLLS || value > MAX_ROLLS) {
      return { ok: false, error: '请输入 ' + MIN_ROLLS + '–' + MAX_ROLLS + ' 之间的整数' };
    }
    return { ok: true, value };
  }

  // 以 0.01% 为一单位，输入最多支持两位小数；返回整数基准点以避免浮点误差。
  function parseTargetPercent(input) {
    const text = String(input == null ? '' : input).trim();
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(text)) {
      return { ok: false, error: '请输入 0–100 之间的胜率，最多两位小数' };
    }
    const value = Number(text);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      return { ok: false, error: '请输入 0–100 之间的胜率，最多两位小数' };
    }
    return { ok: true, value, basisPoints: Math.round(value * 100) };
  }

  function normalizeTarget(target) {
    const side = Number(target && target.side);
    if (side !== RESULT.ODD && side !== RESULT.EVEN) {
      throw new RangeError('target.side 只能是 1（单数）或 0（双数）');
    }
    const basisPoints = Number(target && target.basisPoints);
    if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 10000) {
      throw new RangeError('target.basisPoints 必须是 0–10000 之间的整数');
    }
    return { side, basisPoints };
  }

  // 精确比较：累计胜率（%）= wins / total * 100，与目标 basisPoints / 100 比较。
  function qualifies(wins, total, basisPoints) {
    return wins * 10000 >= basisPoints * total;
  }

  function buildSeries(rolls, targetSide) {
    const side = Number(targetSide);
    if (side !== RESULT.ODD && side !== RESULT.EVEN) {
      throw new RangeError('targetSide 只能是 1（单数）或 0（双数）');
    }
    const length = rolls.length;
    const wins = new Uint32Array(length + 1);
    const rates = new Float64Array(length);
    let running = 0;
    for (let i = 0; i < length; i += 1) {
      if ((rolls[i] & 1) === side) {
        running += 1;
      }
      const total = i + 1;
      wins[total] = running;
      rates[i] = (running / total) * 100;
    }
    return { side, wins, rates };
  }

  /**
   * 返回满足累计胜率 ≥ 目标的投掷位置。
   * mode='all'：每一个达标的前缀位置；
   * mode='new'：上一次尚未达标、本次首次达标（含第 1 次即达标）的位置。
   */
  function findMoments(series, basisPoints, mode) {
    const targetBp = Number(basisPoints);
    if (!Number.isInteger(targetBp) || targetBp < 0 || targetBp > 10000) {
      throw new RangeError('basisPoints 必须是 0–10000 之间的整数');
    }
    const selectedMode = mode == null ? 'all' : mode;
    if (selectedMode !== 'all' && selectedMode !== 'new') {
      throw new RangeError('mode 只能是 all 或 new');
    }
    const length = series.rates.length;
    const moments = [];
    let previousQualified = false;
    for (let total = 1; total <= length; total += 1) {
      const wins = series.wins[total];
      const isQualified = qualifies(wins, total, targetBp);
      if (isQualified && (selectedMode === 'all' || !previousQualified)) {
        moments.push({
          roll: total,
          wins,
          total,
          rate: series.rates[total - 1]
        });
      }
      previousQualified = isQualified;
    }
    return moments;
  }

  /**
   * 加减分机制（只统计被单数从前后两侧包围的完整双数段）。
   *
   * 规则：
   * - 单个双数段恰好 2 次：遇到紧接着的下一个单数时 +1 分；
   * - 单个双数段恰好 3 次：不加不减；
   * - 单个双数段 ≥ 4 次：遇到紧接着的下一个单数时 −2 分（每段只扣一次）；
   * - 连续双数段只有 1 次、位于序列开头缺少前置单数、或位于当前前缀末尾
   *   尚未被单数闭合时，均不加减分。
   *
   * 返回值中 scores[i] 是看完前 i+1 次后的累计总分；deltas[i] 是第 i+1 次
   * 结算带来的分数变化（通常为 0；结算单数处可能为 +1 或 −2）。
   * plusCounts / zeroCounts / minusCounts 分别记录截至前 i+1 次已经结算的
   * 「+1 分 / 0 分 / −2 分」连续双数段次数。0 分次数只统计规则中的连续 3 次
   * 双数段；连续 1 次双数、开头或结尾未闭合的连续双数段不计入三种情况。
   */
  function buildScoreSeries(rolls) {
    const length = rolls.length;
    const scores = new Int32Array(length);
    const deltas = new Int8Array(length);
    const plusCounts = new Uint32Array(length);
    const zeroCounts = new Uint32Array(length);
    const minusCounts = new Uint32Array(length);
    let score = 0;
    let evenRun = 0;
    let hasLeadingOdd = false;
    let plusTotal = 0;
    let zeroTotal = 0;
    let minusTotal = 0;
    for (let i = 0; i < length; i += 1) {
      const isEven = (rolls[i] & 1) === RESULT.EVEN;
      if (isEven) {
        if (evenRun === 0) {
          hasLeadingOdd = i > 0 && (rolls[i - 1] & 1) === RESULT.ODD;
        }
        evenRun += 1;
      } else if (evenRun > 0) {
        let delta = 0;
        if (hasLeadingOdd) {
          if (evenRun === 2) {
            delta = 1;
            plusTotal += 1;
          } else if (evenRun === 3) {
            zeroTotal += 1;
          } else if (evenRun >= 4) {
            delta = -2;
            minusTotal += 1;
          }
        }
        if (delta !== 0) {
          score += delta;
          deltas[i] = delta;
        }
        evenRun = 0;
        hasLeadingOdd = false;
      }
      scores[i] = score;
      plusCounts[i] = plusTotal;
      zeroCounts[i] = zeroTotal;
      minusCounts[i] = minusTotal;
    }
    return { scores, deltas, plusCounts, zeroCounts, minusCounts };
  }

  /**
   * 返回累计总分 ≥ 0 的投掷位置。
   * mode='all'：每一个总分 ≥ 0 的前缀位置；
   * mode='new'：上一次总分低于 0、这一次结算后总分首次回到 ≥ 0 的位置
   * （第 1 次初始总分为 0，也属于突破时刻）。
   */
  function findScoreMoments(scoreSeries, mode) {
    const selectedMode = mode == null ? 'all' : mode;
    if (selectedMode !== 'all' && selectedMode !== 'new') {
      throw new RangeError('mode 只能是 all 或 new');
    }
    const scores = scoreSeries.scores;
    const deltas = scoreSeries.deltas || new Int8Array(scores.length);
    const moments = [];
    let previousQualified = false;
    for (let i = 0; i < scores.length; i += 1) {
      const score = scores[i];
      const isQualified = score >= SCORE_TARGET;
      if (isQualified && (selectedMode === 'all' || !previousQualified)) {
        moments.push({
          roll: i + 1,
          score,
          delta: deltas[i] || 0
        });
      }
      previousQualified = isQualified;
    }
    return moments;
  }

  // 把前缀结果按列分组：每列 rows 次，从上到下读取，满列后向右开新列。
  function groupRolls(rolls, rows, limit) {
    assertInteger(rows, 'rows');
    if (rows < 1) {
      throw new RangeError('rows 必须大于 0');
    }
    const end = limit == null ? rolls.length : Math.max(0, Math.min(rolls.length, Math.floor(limit)));
    const columns = [];
    for (let start = 0; start < end; start += rows) {
      const column = [];
      for (let i = start; i < Math.min(start + rows, end); i += 1) {
        column.push({
          roll: i + 1,
          value: rolls[i] & 1
        });
      }
      columns.push(column);
    }
    return columns;
  }

  function computeSummary(rolls, limit) {
    const end = limit == null ? rolls.length : Math.max(0, Math.min(rolls.length, Math.floor(limit)));
    let odd = 0;
    for (let i = 0; i < end; i += 1) {
      odd += rolls[i] & 1;
    }
    const even = end - odd;
    return {
      total: end,
      odd,
      even,
      oddRate: end ? (odd / end) * 100 : 0,
      evenRate: end ? (even / end) * 100 : 0
    };
  }

  return Object.freeze({
    MIN_ROLLS,
    MAX_ROLLS,
    QUICK_COUNTS,
    RESULT,
    SCORE_TARGET,
    secureRandomBits,
    generateRolls,
    parseRollCount,
    parseTargetPercent,
    normalizeTarget,
    qualifies,
    buildSeries,
    findMoments,
    buildScoreSeries,
    findScoreMoments,
    groupRolls,
    computeSummary
  });
});
