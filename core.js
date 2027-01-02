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
   * 加减分机制（按每次投掷即时更新）。
   *
   * 规则与结算时机：
   * - 连续 2 次双数：后面紧接着出现单数、并且这段双数前面也是单数时，
   *   在这个闭合单数处 +1 分；开头缺少前置单数的 2 连双数不算。
   * - 连续 3 次双数：当后面紧接着的单数出现、确认这段恰好只有 3 次时，
   *   记一次 0 分（不加不减）；开头紧接单数的 3 连双数同样计入。
   * - 连续 ≥ 4 次双数：连续双数数到第 4 次的那一投立即 −2 分并记一次
   *   −2 分次数；同一段继续延长到 5、6…次不会重复扣分，也不需要等后面的单数。
   * - 连续 1 次双数、开头没有前置单数的 2 连双数：不加减分、不计次数。
   *
   * 返回值中 scores[i] 是看完前 i+1 次后的累计总分；deltas[i] 是第 i+1 次
   * 这一投带来的分数变化（−2 在恰好第 4 次双数处，+1 在 2 连双数的闭合单数处）。
   * plusCounts / zeroCounts / minusCounts 分别记录截至前 i+1 次累计出现的
   * 「+1 分 / 0 分 / −2 分」次数。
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
        // 连续双数数到第 4 次就立即扣分；继续变成 5、6…次只算同一段。
        if (evenRun === 4) {
          score -= 2;
          deltas[i] = -2;
          minusTotal += 1;
        }
      } else if (evenRun > 0) {
        if (evenRun === 2 && hasLeadingOdd) {
          // 只有被前后单数包围的 2 连双数，才在闭合单数处加 1 分。
          score += 1;
          deltas[i] = 1;
          plusTotal += 1;
        } else if (evenRun === 3) {
          // 恰好 3 连双数在下一个单数确认后记一次 0 分；开头也计入。
          zeroTotal += 1;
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
   * 加减分分析二。
   *
   * - 连续 2 次双数且前后都是单数：在后面的单数处 +1 分（与分析一相同）；
   * - 连续双数一旦到达第 3 次：当投立即 −1 分并记一次 −1 分次数；
   *   同一段继续延长到 4、5…次不重复扣分，也不需要等后面的单数；
   * - 连续 1 次双数、开头没有前置单数的 2 连双数：不加减分。
   */
  function buildScoreSeriesTwo(rolls) {
    const length = rolls.length;
    const scores = new Int32Array(length);
    const deltas = new Int8Array(length);
    const plusCounts = new Uint32Array(length);
    const minusOneCounts = new Uint32Array(length);
    let score = 0;
    let evenRun = 0;
    let hasLeadingOdd = false;
    let plusTotal = 0;
    let minusOneTotal = 0;
    for (let i = 0; i < length; i += 1) {
      const isEven = (rolls[i] & 1) === RESULT.EVEN;
      if (isEven) {
        if (evenRun === 0) {
          hasLeadingOdd = i > 0 && (rolls[i - 1] & 1) === RESULT.ODD;
        }
        evenRun += 1;
        if (evenRun === 3) {
          score -= 1;
          deltas[i] = -1;
          minusOneTotal += 1;
        }
      } else if (evenRun > 0) {
        if (evenRun === 2 && hasLeadingOdd) {
          score += 1;
          deltas[i] = 1;
          plusTotal += 1;
        }
        evenRun = 0;
        hasLeadingOdd = false;
      }
      scores[i] = score;
      plusCounts[i] = plusTotal;
      minusOneCounts[i] = minusOneTotal;
    }
    return { scores, deltas, plusCounts, minusOneCounts };
  }

  /**
   * 加减分分析三。
   *
   * - 恰好连续 3 次双数，且这 3 次双数前一位、后一位都是单数：
   *   在后面的单数处 +1 分，并计入出现+1分次数；
   * - 连续 4 次及以上双数：第 4 次双数这一投立即 −1 分并计入出现-1分次数，
   *   同一段继续延长到第 5、6…次不重复扣分；
   * - 其余情况不加减分。开头没有前置单数的 3 连双数不 +1。
   */
  function buildScoreSeriesThree(rolls) {
    const length = rolls.length;
    const scores = new Int32Array(length);
    const deltas = new Int8Array(length);
    const plusCounts = new Uint32Array(length);
    const minusOneCounts = new Uint32Array(length);
    let score = 0;
    let evenRun = 0;
    let hasLeadingOdd = false;
    let plusTotal = 0;
    let minusOneTotal = 0;
    for (let i = 0; i < length; i += 1) {
      const isEven = (rolls[i] & 1) === RESULT.EVEN;
      if (isEven) {
        if (evenRun === 0) {
          hasLeadingOdd = i > 0 && (rolls[i - 1] & 1) === RESULT.ODD;
        }
        evenRun += 1;
        if (evenRun === 4) {
          score -= 1;
          deltas[i] = -1;
          minusOneTotal += 1;
        }
      } else if (evenRun > 0) {
        if (evenRun === 3 && hasLeadingOdd) {
          score += 1;
          deltas[i] = 1;
          plusTotal += 1;
        }
        evenRun = 0;
        hasLeadingOdd = false;
      }
      scores[i] = score;
      plusCounts[i] = plusTotal;
      minusOneCounts[i] = minusOneTotal;
    }
    return { scores, deltas, plusCounts, minusOneCounts };
  }

  /**
   * 横路加减分通用规则（四珠横路使用 rows=4，六珠横路使用 rows=6）。
   *
   * 排列仍按列自上而下填 rows 次后向右开新列；每一横排从左到右独立判断，
   * 相当于把位于同一行的结果按列顺序抽成一条序列，再套用加减分分析一的规则：
   * - 恰好连续 2 个双数，且这两个双数所在横排的前后紧邻都是单数：在后面的单数处 +1；
   * - 恰好连续 3 个双数，后面紧接着单数确认：记一次 0 分（开头三连也计）；
   * - 连续达到 4 个双数：第 4 个双数当投立即 −2，每段一次；
   * - 其余情况不加减分。最后一列不完整时，按已经显示的结果接在对应行尾。
   */
  function buildHorizontalScoreSeries(rolls, rows) {
    assertInteger(rows, 'rows');
    if (rows < 1) {
      throw new RangeError('rows 必须大于 0');
    }
    const length = rolls.length;
    const scores = new Int32Array(length);
    const deltas = new Int8Array(length);
    const plusCounts = new Uint32Array(length);
    const zeroCounts = new Uint32Array(length);
    const minusCounts = new Uint32Array(length);
    const runLengths = new Uint32Array(rows);
    const leadingOdds = new Uint8Array(rows);
    let score = 0;
    let plusTotal = 0;
    let zeroTotal = 0;
    let minusTotal = 0;
    for (let i = 0; i < length; i += 1) {
      const lane = i % rows;
      const isEven = (rolls[i] & 1) === RESULT.EVEN;
      if (isEven) {
        if (runLengths[lane] === 0) {
          leadingOdds[lane] = i >= rows && (rolls[i - rows] & 1) === RESULT.ODD ? 1 : 0;
        }
        runLengths[lane] += 1;
        if (runLengths[lane] === 4) {
          score -= 2;
          deltas[i] = -2;
          minusTotal += 1;
        }
      } else if (runLengths[lane] > 0) {
        if (runLengths[lane] === 2 && leadingOdds[lane]) {
          score += 1;
          deltas[i] = 1;
          plusTotal += 1;
        } else if (runLengths[lane] === 3) {
          zeroTotal += 1;
        }
        runLengths[lane] = 0;
        leadingOdds[lane] = 0;
      }
      scores[i] = score;
      plusCounts[i] = plusTotal;
      zeroCounts[i] = zeroTotal;
      minusCounts[i] = minusTotal;
    }
    return { scores, deltas, plusCounts, zeroCounts, minusCounts };
  }

  function buildFourHorizontalScoreSeries(rolls) {
    return buildHorizontalScoreSeries(rolls, 4);
  }

  function buildSixHorizontalScoreSeries(rolls) {
    return buildHorizontalScoreSeries(rolls, 6);
  }

  /**
   * 四珠路专用。
   *
   * 按四格排列的列分组：第 1–4 次为第 1 列，第 5–8 次为第 2 列……
   * 每列四个结果读成四位图案（单数记 1、双数记 0；红蓝互换不影响分类）。
   * 每列只在第 4 个结果出现时结算一次，最后不足 4 次的尾列不结算：
   * - +2 分：1101、0010；
   * - +1 分：0111、1000、0100、1011；
   * -  0 分：1110、0001、0011、1100；
   * - −1 分：0101、1010、0110、1001；
   * - −2 分：1111、0000。
   */
  function buildFourScoreSeries(rolls) {
    const length = rolls.length;
    const scores = new Int32Array(length);
    const deltas = new Int8Array(length);
    const plusTwoCounts = new Uint32Array(length);
    const plusOneCounts = new Uint32Array(length);
    const zeroCounts = new Uint32Array(length);
    const minusOneCounts = new Uint32Array(length);
    const minusTwoCounts = new Uint32Array(length);
    const plusTwoCodes = new Set([13, 2]);
    const plusOneCodes = new Set([7, 8, 4, 11]);
    const zeroCodes = new Set([14, 1, 3, 12]);
    const minusOneCodes = new Set([5, 10, 6, 9]);
    const minusTwoCodes = new Set([15, 0]);
    let score = 0;
    let plusTwoTotal = 0;
    let plusOneTotal = 0;
    let zeroTotal = 0;
    let minusOneTotal = 0;
    let minusTwoTotal = 0;
    for (let i = 0; i < length; i += 1) {
      if (i % 4 === 3) {
        const start = i - 3;
        const code = ((rolls[start] & 1) << 3) | ((rolls[start + 1] & 1) << 2) |
          ((rolls[start + 2] & 1) << 1) | (rolls[start + 3] & 1);
        if (plusTwoCodes.has(code)) {
          score += 2;
          deltas[i] = 2;
          plusTwoTotal += 1;
        } else if (plusOneCodes.has(code)) {
          score += 1;
          deltas[i] = 1;
          plusOneTotal += 1;
        } else if (zeroCodes.has(code)) {
          zeroTotal += 1;
        } else if (minusOneCodes.has(code)) {
          score -= 1;
          deltas[i] = -1;
          minusOneTotal += 1;
        } else if (minusTwoCodes.has(code)) {
          score -= 2;
          deltas[i] = -2;
          minusTwoTotal += 1;
        }
      }
      scores[i] = score;
      plusTwoCounts[i] = plusTwoTotal;
      plusOneCounts[i] = plusOneTotal;
      zeroCounts[i] = zeroTotal;
      minusOneCounts[i] = minusOneTotal;
      minusTwoCounts[i] = minusTwoTotal;
    }
    return { scores, deltas, plusTwoCounts, plusOneCounts, zeroCounts, minusOneCounts, minusTwoCounts };
  }

  const FOUR_TWO_OUTCOMES = Object.freeze({
    PENDING: 0,
    NEUTRAL: 1,
    PLUS_TWO: 2,
    PLUS_ZERO: 3,
    MINUS_TWO: 4
  });

  /**
   * 四珠路专用2。
   *
   * 分组和结算时机与四珠路专用相同，但颜色固定：双数（红色）记 1，单数（蓝色）记 0。
   * 只有 11 开头的完整四格列参与判分：
   * - 1100：+2 分；
   * - 1101、1110：加 0 分，累计总分不变，但单独计入出现+0分次数；
   * - 1111：−2 分；
   * - 其余 12 种（00、01、10 开头）：不加不减，不单独计次数。
   * 不足 4 次的尾列不结算，outcomes 保持 PENDING。
   */
  function buildFourTwoScoreSeries(rolls) {
    const length = rolls.length;
    const scores = new Int32Array(length);
    const deltas = new Int8Array(length);
    const plusTwoCounts = new Uint32Array(length);
    const plusZeroCounts = new Uint32Array(length);
    const minusTwoCounts = new Uint32Array(length);
    const outcomes = new Uint8Array(length);
    let score = 0;
    let plusTwoTotal = 0;
    let plusZeroTotal = 0;
    let minusTwoTotal = 0;
    for (let i = 0; i < length; i += 1) {
      if (i % 4 === 3) {
        const start = i - 3;
        let code = 0;
        for (let k = start; k <= i; k += 1) {
          code = (code << 1) | ((rolls[k] & 1) === RESULT.EVEN ? 1 : 0);
        }
        let delta = 0;
        let outcome = FOUR_TWO_OUTCOMES.NEUTRAL;
        if (code === 12) {
          delta = 2;
          outcome = FOUR_TWO_OUTCOMES.PLUS_TWO;
          plusTwoTotal += 1;
        } else if (code === 15) {
          delta = -2;
          outcome = FOUR_TWO_OUTCOMES.MINUS_TWO;
          minusTwoTotal += 1;
        } else if (code === 13 || code === 14) {
          outcome = FOUR_TWO_OUTCOMES.PLUS_ZERO;
          plusZeroTotal += 1;
        }
        deltas[i] = delta;
        score += delta;
        for (let k = start; k <= i; k += 1) {
          outcomes[k] = outcome;
        }
      }
      scores[i] = score;
      plusTwoCounts[i] = plusTwoTotal;
      plusZeroCounts[i] = plusZeroTotal;
      minusTwoCounts[i] = minusTwoTotal;
    }
    return { scores, deltas, plusTwoCounts, plusZeroCounts, minusTwoCounts, outcomes };
  }

  /**
   * 四珠路专用3。
   *
   * 分组和结算时机与前两个四珠路分析相同，固定双数（红色）= 1、单数（蓝色）= 0。
   * 完整四格列：
   * - 1101、1100、0110：+1 分；
   * - 1110、1111、0111：−1 分；
   * - 其余 10 种：不加不减，不改变总分，也不计入任何次数。
   * 不足 4 次的尾列不结算、不计次数。
   */
  function buildFourThreeScoreSeries(rolls) {
    const length = rolls.length;
    const scores = new Int32Array(length);
    const deltas = new Int8Array(length);
    const plusOneCounts = new Uint32Array(length);
    const minusOneCounts = new Uint32Array(length);
    let score = 0;
    let plusOneTotal = 0;
    let minusOneTotal = 0;
    for (let i = 0; i < length; i += 1) {
      if (i % 4 === 3) {
        let code = 0;
        for (let k = i - 3; k <= i; k += 1) {
          code = (code << 1) | ((rolls[k] & 1) === RESULT.EVEN ? 1 : 0);
        }
        let delta = 0;
        if (code === 13 || code === 12 || code === 6) {
          delta = 1;
          plusOneTotal += 1;
        } else if (code === 14 || code === 15 || code === 7) {
          delta = -1;
          minusOneTotal += 1;
        }
        deltas[i] = delta;
        score += delta;
      }
      scores[i] = score;
      plusOneCounts[i] = plusOneTotal;
      minusOneCounts[i] = minusOneTotal;
    }
    return { scores, deltas, plusOneCounts, minusOneCounts };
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
    buildScoreSeriesTwo,
    buildScoreSeriesThree,
    buildHorizontalScoreSeries,
    buildFourHorizontalScoreSeries,
    buildSixHorizontalScoreSeries,
    buildFourScoreSeries,
    FOUR_TWO_OUTCOMES,
    buildFourTwoScoreSeries,
    buildFourThreeScoreSeries,
    findScoreMoments,
    groupRolls,
    computeSummary
  });
});
