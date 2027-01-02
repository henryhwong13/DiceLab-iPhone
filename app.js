(function () {
  'use strict';

  const Core = window.ParityCore;
  if (!Core) {
    throw new Error('ParityCore 未加载，无法启动骰子实验室。');
  }

  const IS_APP_MODE = new URLSearchParams(window.location.search).get('app') === '1';
  const SETTINGS_KEY = 'parity-lab.settings.v1';
  const INTEGER_FORMAT = new Intl.NumberFormat('en-US');
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');
  const COLOR_SCHEME_QUERY = window.matchMedia('(prefers-color-scheme: dark)');
  const FORMAT_ROWS = [2, 3, 4, 6, 7];
  const FORMAT_NAMES = { 2: '两格', 3: '三格', 4: '四格', 6: '六格', 7: '七格' };
  const THEME_CHOICES = ['system', 'light', 'dark'];
  const NATIVE_DIALOG = typeof HTMLDialogElement === 'function' &&
    typeof HTMLDialogElement.prototype.showModal === 'function' &&
    typeof HTMLDialogElement.prototype.close === 'function';
  if (!NATIVE_DIALOG) {
    document.documentElement.classList.add('no-native-dialog');
  }
  const HANDLE_DB_NAME = 'parity-lab-files-v1';
  const HANDLE_STORE = 'handles';
  const EXPORT_DIR_KEY = 'csvExportDirectory';
  const HISTORY_DB_NAME = 'parity-lab-history-v1';
  const HISTORY_STORE = 'runs';
  const HISTORY_LIMIT = 20;
  const els = {};
  let toastTimer = 0;
  let chartResizeFrame = 0;
  let chartViewFrame = 0;
  const chartPointers = new Map();
  let chartDrag = null;
  let chartPinch = null;
  let chartSuppressClickUntil = 0;
  let scrollButtonsFrame = 0;
  let exportDirectoryHandle = null;
  let exportDirPickBusy = false;
  let handleDbPromise = null;
  let historyDbPromise = null;
  const simulationHistory = [];

  const state = {
    rolls: null,
    summary: null,
    series: null,
    scoreSeries: null,
    scoreSeries2: null,
    scoreSeries3: null,
    fourScoreSeries: null,
    four2ScoreSeries: null,
    four3ScoreSeries: null,
    fourHScoreSeries: null,
    sixHScoreSeries: null,
    eventsAll: [],
    eventsNew: [],
    scoreEventsAll: [],
    scoreEventsNew: [],
    scoreEventsAll2: [],
    scoreEventsNew2: [],
    scoreEventsAll3: [],
    scoreEventsNew3: [],
    fourScoreEventsAll: [],
    fourScoreEventsNew: [],
    four2ScoreEventsAll: [],
    four2ScoreEventsNew: [],
    four3ScoreEventsAll: [],
    four3ScoreEventsNew: [],
    fourHScoreEventsAll: [],
    fourHScoreEventsNew: [],
    sixHScoreEventsAll: [],
    sixHScoreEventsNew: [],
    analysisMode: 'score',
    activeRoll: null,
    targetSide: 1,
    targetBp: 5500,
    mode: 'all',
    count: 1000,
    theme: 'system',
    runNumber: 0,
    currentHistoryId: null,
    snapshotRoll: null,
    snapshotMode: null,
    snapshotRows: 2,
    chartHoverRoll: null,
    chartWidth: 0,
    chartGeom: null,
    chartView: { start: 0, end: 1 }
  };

  function isScoreAnalysis(mode) {
    return mode === 'score' || mode === 'score2' || mode === 'score3' || mode === 'four' || mode === 'four2' || mode === 'four3' || mode === 'fourH' || mode === 'sixH';
  }

  function scoreSeriesFor(mode) {
    if (mode === 'score2') return state.scoreSeries2;
    if (mode === 'score3') return state.scoreSeries3;
    if (mode === 'four') return state.fourScoreSeries;
    if (mode === 'four2') return state.four2ScoreSeries;
    if (mode === 'four3') return state.four3ScoreSeries;
    if (mode === 'fourH') return state.fourHScoreSeries;
    if (mode === 'sixH') return state.sixHScoreSeries;
    return state.scoreSeries;
  }

  function activeScoreSeries() {
    return scoreSeriesFor(state.analysisMode);
  }

  function scoreEventsFor(mode, selection) {
    if (mode === 'four2') {
      return selection === 'new' ? state.four2ScoreEventsNew : state.four2ScoreEventsAll;
    }
    if (mode === 'four3') {
      return selection === 'new' ? state.four3ScoreEventsNew : state.four3ScoreEventsAll;
    }
    if (mode === 'fourH') {
      return selection === 'new' ? state.fourHScoreEventsNew : state.fourHScoreEventsAll;
    }
    if (mode === 'sixH') {
      return selection === 'new' ? state.sixHScoreEventsNew : state.sixHScoreEventsAll;
    }
    if (mode === 'four') {
      return selection === 'new' ? state.fourScoreEventsNew : state.fourScoreEventsAll;
    }
    if (mode === 'score2') {
      return selection === 'new' ? state.scoreEventsNew2 : state.scoreEventsAll2;
    }
    if (mode === 'score3') {
      return selection === 'new' ? state.scoreEventsNew3 : state.scoreEventsAll3;
    }
    return selection === 'new' ? state.scoreEventsNew : state.scoreEventsAll;
  }

  // ── small helpers ───────────────────────────────────────────────────────

  function byId(id) {
    return document.getElementById(id);
  }

  function formatInt(value) {
    return INTEGER_FORMAT.format(Number(value));
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function formatPercent(rate) {
    return (Math.round(rate * 100) / 100).toFixed(2) + '%';
  }

  function formatSignedScore(score) {
    const value = Number(score) || 0;
    if (value > 0) {
      return '+' + formatInt(value) + ' 分';
    }
    if (value < 0) {
      return '−' + formatInt(Math.abs(value)) + ' 分';
    }
    return '0 分';
  }

  function formatScoreTick(score) {
    const value = Number(score) || 0;
    if (value > 0) {
      return '+' + formatInt(value);
    }
    if (value < 0) {
      return '−' + formatInt(Math.abs(value));
    }
    return '0';
  }

  function targetText() {
    return (state.targetBp / 100).toFixed(2);
  }

  function sideLabel(side) {
    return (side == null ? state.targetSide : side) === Core.RESULT.ODD ? '单数' : '双数';
  }

  function otherSideLabel(side) {
    return (side == null ? state.targetSide : side) === Core.RESULT.ODD ? '双数' : '单数';
  }

  function hasData() {
    return Boolean(state.rolls && state.rolls.length > 0);
  }

  function safeStorageGet() {
    try {
      return window.localStorage.getItem(SETTINGS_KEY);
    } catch (error) {
      return null;
    }
  }

  function safeStorageSet(value) {
    try {
      window.localStorage.setItem(SETTINGS_KEY, value);
    } catch (error) {
      // The app still works fully if storage is unavailable (e.g. strict file:// policies).
    }
  }

  function loadSettings() {
    const raw = safeStorageGet();
    if (!raw) {
      return;
    }
    try {
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') {
        return;
      }
      const countResult = Core.parseRollCount(String(saved.count));
      if (countResult.ok) {
        state.count = countResult.value;
      }
      if (saved.targetSide === 0 || saved.targetSide === 1) {
        state.targetSide = saved.targetSide;
      }
      if (typeof saved.targetPercent === 'number' && Number.isFinite(saved.targetPercent)) {
        const bp = Math.round(saved.targetPercent * 100);
        if (bp >= 0 && bp <= 10000) {
          state.targetBp = bp;
        }
      }
      if (saved.mode === 'new' || saved.mode === 'all') {
        state.mode = saved.mode;
      }
      if (THEME_CHOICES.indexOf(saved.theme) !== -1) {
        state.theme = saved.theme;
      }
    } catch (error) {
      // Ignore corrupt settings and continue with defaults.
    }
  }

  function saveSettings() {
    safeStorageSet(
      JSON.stringify({
        version: 1,
        count: state.count,
        targetSide: state.targetSide,
        targetPercent: state.targetBp / 100,
        mode: state.mode,
        theme: state.theme
      })
    );
  }

  // ── theme (light / dark / follow system) ────────────────────────────────

  function resolvedTheme() {
    if (state.theme === 'light' || state.theme === 'dark') {
      return state.theme;
    }
    return COLOR_SCHEME_QUERY.matches ? 'dark' : 'light';
  }

  function applyTheme() {
    const resolved = resolvedTheme();
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themePreference = state.theme;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', resolved === 'dark' ? '#0b0d11' : '#eef1f6');
    }
    syncThemeButtons();
  }

  function syncThemeButtons() {
    if (!els.themeButtons) {
      return;
    }
    els.themeButtons.forEach(function (button) {
      const active = button.dataset.themeChoice === state.theme;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function setTheme(theme) {
    if (THEME_CHOICES.indexOf(theme) === -1 || state.theme === theme) {
      return;
    }
    state.theme = theme;
    applyTheme();
    saveSettings();
  }

  function showToast(message, duration) {
    window.clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    toastTimer = window.setTimeout(function () {
      els.toast.classList.remove('is-visible');
    }, duration || 2300);
  }

  function announce(message) {
    els.liveStatus.textContent = '';
    window.requestAnimationFrame(function () {
      els.liveStatus.textContent = message;
    });
  }

  // ── element cache ───────────────────────────────────────────────────────

  function cacheElements() {
    Object.assign(els, {
      rollCountInput: byId('rollCountInput'),
      countField: byId('countField'),
      countError: byId('countError'),
      simulateBtn: byId('simulateBtn'),
      simulateBtnText: byId('simulateBtnText'),
      resetBtn: byId('resetBtn'),
      aboutBtn: byId('aboutBtn'),
      randomInfoBtn: byId('randomInfoBtn'),
      exportBtn: byId('exportBtn'),
      workspace: byId('workspace'),
      runBadge: byId('runBadge'),
      syncPill: byId('syncPill'),
      syncText: byId('syncText'),
      statTotal: byId('statTotal'),
      statOdd: byId('statOdd'),
      statEven: byId('statEven'),
      statOddRate: byId('statOddRate'),
      statEvenRate: byId('statEvenRate'),
      oddBar: byId('oddBar'),
      evenBar: byId('evenBar'),
      oddFill: byId('oddFill'),
      evenFill: byId('evenFill'),
      totalFoot: byId('totalFoot'),
      resultsEmpty: byId('resultsEmpty'),
      resultsEmptyTitle: byId('resultsEmptyTitle'),
      resultsEmptyText: byId('resultsEmptyText'),
      resultGrids: byId('resultGrids'),
      resultsHint: byId('resultsHint'),
      grid2: byId('grid2'),
      grid3: byId('grid3'),
      grid4: byId('grid4'),
      grid6: byId('grid6'),
      grid7: byId('grid7'),
      gridScroll2: byId('gridScroll2'),
      gridScroll3: byId('gridScroll3'),
      gridScroll4: byId('gridScroll4'),
      gridScroll6: byId('gridScroll6'),
      gridScroll7: byId('gridScroll7'),
      colCount2: byId('colCount2'),
      colCount3: byId('colCount3'),
      colCount4: byId('colCount4'),
      colCount6: byId('colCount6'),
      colCount7: byId('colCount7'),
      historyList: byId('historyList'),
      historyCount: byId('historyCount'),
      historyPrevBtn: byId('historyPrevBtn'),
      historyNextBtn: byId('historyNextBtn'),
      analysisEmpty: byId('analysisEmpty'),
      analysisEmptyTitle: byId('analysisEmptyTitle'),
      analysisEmptyText: byId('analysisEmptyText'),
      analysisEyebrow: byId('analysisEyebrow'),
      analysisTitle: byId('analysisTitle'),
      analysisSubtitle: byId('analysisSubtitle'),
      analysisTabs: byId('analysisTabs'),
      rateControls: byId('rateControls'),
      scoreRules: byId('scoreRules'),
      scoreRulesTwo: byId('scoreRulesTwo'),
      scoreRulesThree: byId('scoreRulesThree'),
      fourRules: byId('fourRules'),
      four2Rules: byId('four2Rules'),
      four3Rules: byId('four3Rules'),
      fourHRules: byId('fourHRules'),
      sixHRules: byId('sixHRules'),
      analysisContent: byId('analysisContent'),
      sideToggle: byId('sideToggle'),
      modeToggle: byId('modeToggle'),
      targetInput: byId('targetInput'),
      targetError: byId('targetError'),
      targetBadge: byId('targetBadge'),
      chartTitle: byId('chartTitle'),
      chartSubtitle: byId('chartSubtitle'),
      chartLegendValue: byId('chartLegendValue'),
      chartLegendTarget: byId('chartLegendTarget'),
      chartLegendBand: byId('chartLegendBand'),
      chartWrap: byId('chartWrap'),
      rateChart: byId('rateChart'),
      chartTooltip: byId('chartTooltip'),
      chartZoom: byId('chartZoom'),
      chartZoomIn: byId('chartZoomIn'),
      chartZoomOut: byId('chartZoomOut'),
      chartZoomReset: byId('chartZoomReset'),
      chartZoomRange: byId('chartZoomRange'),
      chartZoomReadout: byId('chartZoomReadout'),
      momentCount: byId('momentCount'),
      momentsSub: byId('momentsSub'),
      momentsList: byId('momentsList'),
      momentsFoot: byId('momentsFoot'),
      snapshotDialog: byId('snapshotDialog'),
      snapshotTitle: byId('snapshotTitle'),
      snapshotSubtitle: byId('snapshotSubtitle'),
      snapshotClose: byId('snapshotClose'),
      snapshotCloseBtn: byId('snapshotCloseBtn'),
      snapshotRateBlock: byId('snapshotRateBlock'),
      snapshotScoreStats: byId('snapshotScoreStats'),
      snapshotRateLabel: byId('snapshotRateLabel'),
      snapshotStatus: byId('snapshotStatus'),
      snapshotRate: byId('snapshotRate'),
      snapshotTarget: byId('snapshotTarget'),
      snapshotTotal: byId('snapshotTotal'),
      snapshotOdd: byId('snapshotOdd'),
      snapshotEven: byId('snapshotEven'),
      snapshotScoreStatsTitle: byId('snapshotScoreStatsTitle'),
      snapshotZeroLabel: byId('snapshotZeroLabel'),
      snapshotPlusTwoStat: byId('snapshotPlusTwoStat'),
      snapshotPlusStat: byId('snapshotPlusStat'),
      snapshotZeroStat: byId('snapshotZeroStat'),
      snapshotMinusOneStat: byId('snapshotMinusOneStat'),
      snapshotMinusTwoStat: byId('snapshotMinusTwoStat'),
      snapshotPlusTwoCount: byId('snapshotPlusTwoCount'),
      snapshotMinusOneCount: byId('snapshotMinusOneCount'),
      snapshotMinusCount: byId('snapshotMinusCount'),
      snapshotPlusCount: byId('snapshotPlusCount'),
      snapshotZeroCount: byId('snapshotZeroCount'),
      snapshotDisclaimer: byId('snapshotDisclaimer'),
      snapshotGridMeta: byId('snapshotGridMeta'),
      snapshotViewport: byId('snapshotViewport'),
      snapshotGrid: byId('snapshotGrid'),
      snapshotFootNote: byId('snapshotFootNote'),
      snapStartBtn: byId('snapStartBtn'),
      snapEndBtn: byId('snapEndBtn'),
      snapTab2: byId('snapTab2'),
      snapTab3: byId('snapTab3'),
      snapTab4: byId('snapTab4'),
      snapTab6: byId('snapTab6'),
      snapTab7: byId('snapTab7'),
      snapFocusNumber: byId('snapFocusNumber'),
      settingsBtn: byId('settingsBtn'),
      settingsDialog: byId('settingsDialog'),
      settingsClose: byId('settingsClose'),
      settingsDoneBtn: byId('settingsDoneBtn'),
      settingsCount: byId('settingsCount'),
      settingsCountField: byId('settingsCountField'),
      settingsCountError: byId('settingsCountError'),
      settingsTarget: byId('settingsTarget'),
      settingsTargetField: byId('settingsTargetField'),
      settingsTargetError: byId('settingsTargetError'),
      settingsSideToggle: byId('settingsSideToggle'),
      settingsModeToggle: byId('settingsModeToggle'),
      themePicker: byId('themePicker'),
      exportPathDescription: byId('exportPathDescription'),
      exportFolderDisplay: byId('exportFolderDisplay'),
      exportFolderName: byId('exportFolderName'),
      pickExportDirBtn: byId('pickExportDirBtn'),
      clearExportDirBtn: byId('clearExportDirBtn'),
      resetSettingsBtn: byId('resetSettingsBtn'),
      aboutDialog: byId('aboutDialog'),
      aboutClose: byId('aboutClose'),
      aboutCloseBtn: byId('aboutCloseBtn'),
      toast: byId('toast'),
      liveStatus: byId('liveStatus')
    });
    els.targetInputShell = els.targetInput.closest('.target-input-shell');
    els.presetButtons = Array.from(document.querySelectorAll('.preset-chip'));
    els.sideButtons = Array.from(document.querySelectorAll('#sideToggle .segmented-btn'));
    els.modeButtons = Array.from(document.querySelectorAll('#modeToggle .mode-btn'));
    els.analysisTabButtons = Array.from(document.querySelectorAll('#analysisTabs .analysis-tab'));
    els.analysisTabs.classList.toggle('analysis-tabs--many', els.analysisTabButtons.length >= 6);
    els.analysisTabs.classList.toggle('analysis-tabs--seven', els.analysisTabButtons.length === 7);
    els.analysisTabs.classList.toggle('analysis-tabs--nine', els.analysisTabButtons.length >= 8);
    els.themeButtons = Array.from(document.querySelectorAll('#themePicker .theme-option'));
    els.settingsSideButtons = Array.from(document.querySelectorAll('#settingsSideToggle .segmented-btn'));
    els.settingsModeButtons = Array.from(document.querySelectorAll('#settingsModeToggle .segmented-btn'));
    els.gridFormats = [
      { rows: 2, grid: els.grid2, scroller: els.gridScroll2, colCount: els.colCount2 },
      { rows: 3, grid: els.grid3, scroller: els.gridScroll3, colCount: els.colCount3 },
      { rows: 4, grid: els.grid4, scroller: els.gridScroll4, colCount: els.colCount4 },
      { rows: 6, grid: els.grid6, scroller: els.gridScroll6, colCount: els.colCount6 },
      { rows: 7, grid: els.grid7, scroller: els.gridScroll7, colCount: els.colCount7 }
    ];
    els.snapshotTabs = [els.snapTab2, els.snapTab3, els.snapTab4, els.snapTab6, els.snapTab7];
    els.scrollButtons = Array.from(document.querySelectorAll('.scroll-btn'));
  }

  // ── input validation & settings sync ────────────────────────────────────

  function syncPresetUI() {
    els.presetButtons.forEach(function (button) {
      const active = Number(button.dataset.count) === state.count;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function validateCountInput(options) {
    const showError = !options || options.showError !== false;
    const result = Core.parseRollCount(els.rollCountInput.value);
    els.countField.classList.toggle('is-invalid', !result.ok);
    els.rollCountInput.setAttribute('aria-invalid', String(!result.ok));
    if (showError) {
      els.countError.hidden = result.ok;
      els.countError.textContent = result.ok ? '' : result.error;
    }
    if (result.ok) {
      state.count = result.value;
      saveSettings();
    }
    syncPresetUI();
    return result;
  }

  function validateTargetInput(options) {
    const showError = !options || options.showError !== false;
    const result = Core.parseTargetPercent(els.targetInput.value);
    els.targetInputShell.classList.toggle('is-invalid', !result.ok);
    els.targetInput.setAttribute('aria-invalid', String(!result.ok));
    if (showError) {
      els.targetError.hidden = result.ok || state.analysisMode !== 'rate';
      els.targetError.textContent = result.ok ? '' : result.error;
    }
    return result;
  }

  function syncSelectionUI() {
    syncPresetUI();
    els.sideButtons.forEach(function (button) {
      const active = Number(button.dataset.side) === state.targetSide;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    els.modeButtons.forEach(function (button) {
      const active = button.dataset.mode === state.mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    els.settingsSideButtons.forEach(function (button) {
      const active = Number(button.dataset.settingsSide) === state.targetSide;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    els.settingsModeButtons.forEach(function (button) {
      const active = button.dataset.settingsMode === state.mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  // ── recent simulation history (last 20 runs, persisted in IndexedDB) ────

  function openHistoryDb() {
    if (historyDbPromise) {
      return historyDbPromise;
    }
    historyDbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      let request;
      try {
        request = window.indexedDB.open(HISTORY_DB_NAME, 1);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = function () {
        const db = request.result;
        if (!db.objectStoreNames.contains(HISTORY_STORE)) {
          const store = db.createObjectStore(HISTORY_STORE, { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error || new Error('IndexedDB unavailable'));
      };
      request.onblocked = function () {
        reject(new Error('IndexedDB blocked'));
      };
    });
    historyDbPromise.catch(function () {
      historyDbPromise = null;
    });
    return historyDbPromise;
  }

  function packRolls(rolls) {
    const chars = new Array(rolls.length);
    for (let i = 0; i < rolls.length; i += 1) {
      chars[i] = rolls[i] === Core.RESULT.ODD ? '1' : '0';
    }
    return chars.join('');
  }

  function unpackRolls(sequence) {
    const rolls = new Uint8Array(sequence.length);
    for (let i = 0; i < sequence.length; i += 1) {
      rolls[i] = sequence.charCodeAt(i) === 49 ? 1 : 0;
    }
    return rolls;
  }

  function makeHistoryId() {
    const bits = Core.secureRandomBits(16);
    let suffix = '';
    for (let i = 0; i < bits.length; i += 1) {
      suffix += bits[i].toString(16);
    }
    return 'run-' + Date.now().toString(36) + '-' + suffix;
  }

  function normalizeHistoryRecord(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.sequence !== 'string') {
      return null;
    }
    const sequence = raw.sequence;
    const count = sequence.length;
    if (count < 1 || count > Core.MAX_ROLLS || !/^[01]+$/.test(sequence)) {
      return null;
    }
    let odd = 0;
    for (let i = 0; i < count; i += 1) {
      if (sequence.charCodeAt(i) === 49) {
        odd += 1;
      }
    }
    const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now();
    const runNo = Number.isInteger(Number(raw.runNo)) && Number(raw.runNo) > 0 ? Number(raw.runNo) : 0;
    return {
      id: String(raw.id || makeHistoryId()),
      runNo: runNo,
      createdAt: createdAt,
      count: count,
      odd: odd,
      even: count - odd,
      sequence: sequence
    };
  }

  function applyHistoryStoreChange(putRecord, deleteIds) {
    return openHistoryDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          let tx;
          try {
            tx = db.transaction(HISTORY_STORE, 'readwrite');
          } catch (error) {
            reject(error);
            return;
          }
          const store = tx.objectStore(HISTORY_STORE);
          if (putRecord) {
            store.put(putRecord);
          }
          (deleteIds || []).forEach(function (id) {
            store.delete(id);
          });
          tx.oncomplete = function () {
            resolve();
          };
          tx.onerror = function () {
            reject(tx.error || new Error('Unable to save history'));
          };
          tx.onabort = function () {
            reject(tx.error || new Error('Unable to save history'));
          };
        });
      })
      .catch(function () {
        // If persistent storage is blocked, the session still keeps its history in memory.
      });
  }

  async function loadSimulationHistory() {
    try {
      const db = await openHistoryDb();
      const raw = await new Promise(function (resolve, reject) {
        const tx = db.transaction(HISTORY_STORE, 'readonly');
        const request = tx.objectStore(HISTORY_STORE).getAll();
        request.onsuccess = function () {
          resolve(request.result || []);
        };
        request.onerror = function () {
          reject(request.error || new Error('Unable to read history'));
        };
      });
      const clean = [];
      raw.forEach(function (item) {
        const record = normalizeHistoryRecord(item);
        if (record) {
          clean.push(record);
        }
      });
      clean.sort(function (a, b) {
        return b.createdAt - a.createdAt || b.runNo - a.runNo;
      });
      const kept = clean.slice(0, HISTORY_LIMIT);
      simulationHistory.length = 0;
      Array.prototype.push.apply(simulationHistory, kept);
      if (clean.length > kept.length) {
        await applyHistoryStoreChange(null, clean.slice(HISTORY_LIMIT).map(function (item) {
          return item.id;
        }));
      }
    } catch (error) {
      simulationHistory.length = 0;
    }
    renderHistory();
  }

  function nextRunNumber() {
    let max = 0;
    for (let i = 0; i < simulationHistory.length; i += 1) {
      if (simulationHistory[i].runNo > max) {
        max = simulationHistory[i].runNo;
      }
    }
    return max + 1;
  }

  function makeHistoryRecord(rolls, runNo) {
    const summary = Core.computeSummary(rolls);
    return {
      id: makeHistoryId(),
      runNo: runNo,
      createdAt: Date.now(),
      count: rolls.length,
      odd: summary.odd,
      even: summary.even,
      sequence: packRolls(rolls)
    };
  }

  async function addHistoryRecord(record) {
    simulationHistory.unshift(record);
    const removed = [];
    while (simulationHistory.length > HISTORY_LIMIT) {
      removed.push(simulationHistory.pop());
    }
    state.currentHistoryId = record.id;
    await applyHistoryStoreChange(record, removed.map(function (item) {
      return item.id;
    }));
    renderHistory({ scrollToNewest: true });
  }

  function formatRunTime(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) {
      return '—';
    }
    const now = new Date();
    const time = String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
    if (date.toDateString() === now.toDateString()) {
      return '今天 ' + time;
    }
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) {
      return '昨天 ' + time;
    }
    const monthDay = String(date.getMonth() + 1).padStart(2, '0') + '/' + String(date.getDate()).padStart(2, '0');
    if (date.getFullYear() !== now.getFullYear()) {
      return date.getFullYear() + '/' + monthDay + ' ' + time;
    }
    return monthDay + ' ' + time;
  }

  function renderHistory(options) {
    if (!els.historyList) {
      return;
    }
    els.historyCount.textContent = simulationHistory.length + ' / ' + HISTORY_LIMIT;
    els.historyCount.classList.toggle('is-full', simulationHistory.length >= HISTORY_LIMIT);

    if (simulationHistory.length === 0) {
      els.historyList.innerHTML =
        '<div class="history-empty">' +
        '<span class="history-empty-icon" aria-hidden="true"><svg class="icon"><use href="#i-clock"></use></svg></span>' +
        '<div><strong>还没有保存的模拟</strong><p>完成一次模拟后会自动保存在这里，最多保留最近 20 组。</p></div>' +
        '</div>';
      window.requestAnimationFrame(updateHistoryScrollButtons);
      return;
    }

    const chunks = [];
    for (let i = 0; i < simulationHistory.length; i += 1) {
      const record = simulationHistory[i];
      const active = record.id === state.currentHistoryId;
      const oddRate = record.count ? (record.odd / record.count) * 100 : 0;
      const label = '第 ' + pad2(record.runNo) + ' 组';
      chunks.push(
        '<article class="history-run' + (active ? ' is-active' : '') + '" data-history-id="' + record.id + '">' +
          '<button type="button" class="history-open" data-history-open="' + record.id + '" aria-pressed="' + active +
            '" title="查看' + label + '历史结果（' + formatInt(record.count) + ' 次）">' +
            '<span class="history-run-head"><span class="history-run-no">' + label + '</span><span class="history-run-time">' +
              formatRunTime(record.createdAt) + '</span></span>' +
            '<span class="history-run-count"><strong>' + formatInt(record.count) + '</strong><small>次投掷</small></span>' +
            '<span class="history-mini-bar" aria-hidden="true"><i style="width:' + oddRate.toFixed(2) + '%"></i><b></b></span>' +
            '<span class="history-run-meta"><span><i class="mini-ring mini-ring--odd" aria-hidden="true"></i>单 ' +
              formatInt(record.odd) + '</span><span><i class="mini-ring mini-ring--even" aria-hidden="true"></i>双 ' +
              formatInt(record.even) + '</span></span>' +
          '</button>' +
          '<button type="button" class="history-export-btn" data-history-export="' + record.id + '" aria-label="导出' +
            label + ' CSV" title="导出' + label + ' CSV"><svg class="icon" aria-hidden="true"><use href="#i-download"></use></svg></button>' +
        '</article>'
      );
    }
    els.historyList.innerHTML = chunks.join('');
    if (options && options.scrollToNewest) {
      els.historyList.scrollLeft = 0;
    }
    window.requestAnimationFrame(updateHistoryScrollButtons);
  }

  function updateHistoryActiveState() {
    if (!els.historyList) {
      return;
    }
    const items = els.historyList.querySelectorAll('.history-run');
    for (let i = 0; i < items.length; i += 1) {
      const active = items[i].dataset.historyId === state.currentHistoryId;
      items[i].classList.toggle('is-active', active);
      const open = items[i].querySelector('.history-open');
      if (open) {
        open.setAttribute('aria-pressed', String(active));
      }
    }
  }

  function updateHistoryScrollButtons() {
    if (!els.historyNextBtn) {
      return;
    }
    const list = els.historyList;
    const max = list.scrollWidth - list.clientWidth;
    const empty = simulationHistory.length === 0 || max <= 1;
    els.historyPrevBtn.disabled = empty || list.scrollLeft <= 2;
    els.historyNextBtn.disabled = empty || list.scrollLeft >= max - 2;
  }

  function loadHistoryRecord(id, options) {
    let record = null;
    for (let i = 0; i < simulationHistory.length; i += 1) {
      if (simulationHistory[i].id === id) {
        record = simulationHistory[i];
        break;
      }
    }
    if (!record) {
      return false;
    }
    if (dialogIsOpen(els.snapshotDialog)) {
      closeDialog(els.snapshotDialog);
    }
    state.rolls = unpackRolls(record.sequence);
    state.runNumber = record.runNo || 1;
    state.currentHistoryId = record.id;
    els.rollCountInput.value = formatInt(record.count);
    validateCountInput({ showError: true });
    state.activeRoll = null;
    state.chartHoverRoll = null;
    state.snapshotRoll = null;
    state.chartWidth = 0;
    rebuildSeries();
    renderFull();
    updateHistoryActiveState();
    if (!options || !options.initial) {
      showToast('已载入第 ' + pad2(state.runNumber) + ' 组历史结果，可继续回看与达标分析');
      announce('已载入第 ' + pad2(state.runNumber) + ' 组历史结果。');
      scrollWorkspaceToTop();
    }
    return true;
  }

  // ── simulation ──────────────────────────────────────────────────────────

  function recomputeEvents() {
    if (!state.series || !state.scoreSeries || !state.scoreSeries2 || !state.scoreSeries3 || !state.fourScoreSeries || !state.four2ScoreSeries || !state.four3ScoreSeries || !state.fourHScoreSeries || !state.sixHScoreSeries) {
      state.eventsAll = [];
      state.eventsNew = [];
      state.scoreEventsAll = [];
      state.scoreEventsNew = [];
      state.scoreEventsAll2 = [];
      state.scoreEventsNew2 = [];
      state.scoreEventsAll3 = [];
      state.scoreEventsNew3 = [];
      state.fourScoreEventsAll = [];
      state.fourScoreEventsNew = [];
      state.four2ScoreEventsAll = [];
      state.four2ScoreEventsNew = [];
      state.four3ScoreEventsAll = [];
      state.four3ScoreEventsNew = [];
      state.fourHScoreEventsAll = [];
      state.fourHScoreEventsNew = [];
      state.sixHScoreEventsAll = [];
      state.sixHScoreEventsNew = [];
      return;
    }
    state.eventsAll = Core.findMoments(state.series, state.targetBp, 'all');
    state.eventsNew = Core.findMoments(state.series, state.targetBp, 'new');
    state.scoreEventsAll = Core.findScoreMoments(state.scoreSeries, 'all');
    state.scoreEventsNew = Core.findScoreMoments(state.scoreSeries, 'new');
    state.scoreEventsAll2 = Core.findScoreMoments(state.scoreSeries2, 'all');
    state.scoreEventsNew2 = Core.findScoreMoments(state.scoreSeries2, 'new');
    state.scoreEventsAll3 = Core.findScoreMoments(state.scoreSeries3, 'all');
    state.scoreEventsNew3 = Core.findScoreMoments(state.scoreSeries3, 'new');
    state.fourScoreEventsAll = Core.findScoreMoments(state.fourScoreSeries, 'all');
    state.fourScoreEventsNew = Core.findScoreMoments(state.fourScoreSeries, 'new');
    state.four2ScoreEventsAll = Core.findScoreMoments(state.four2ScoreSeries, 'all');
    state.four2ScoreEventsNew = Core.findScoreMoments(state.four2ScoreSeries, 'new');
    state.four3ScoreEventsAll = Core.findScoreMoments(state.four3ScoreSeries, 'all');
    state.four3ScoreEventsNew = Core.findScoreMoments(state.four3ScoreSeries, 'new');
    state.fourHScoreEventsAll = Core.findScoreMoments(state.fourHScoreSeries, 'all');
    state.fourHScoreEventsNew = Core.findScoreMoments(state.fourHScoreSeries, 'new');
    state.sixHScoreEventsAll = Core.findScoreMoments(state.sixHScoreSeries, 'all');
    state.sixHScoreEventsNew = Core.findScoreMoments(state.sixHScoreSeries, 'new');
  }

  function rebuildSeries() {
    if (hasData()) {
      state.series = Core.buildSeries(state.rolls, state.targetSide);
      state.scoreSeries = Core.buildScoreSeries(state.rolls);
      state.scoreSeries2 = Core.buildScoreSeriesTwo(state.rolls);
      state.scoreSeries3 = Core.buildScoreSeriesThree(state.rolls);
      state.fourScoreSeries = Core.buildFourScoreSeries(state.rolls);
      state.four2ScoreSeries = Core.buildFourTwoScoreSeries(state.rolls);
      state.four3ScoreSeries = Core.buildFourThreeScoreSeries(state.rolls);
      state.fourHScoreSeries = Core.buildFourHorizontalScoreSeries(state.rolls);
      state.sixHScoreSeries = Core.buildSixHorizontalScoreSeries(state.rolls);
    } else {
      state.series = null;
      state.scoreSeries = null;
      state.scoreSeries2 = null;
      state.scoreSeries3 = null;
      state.fourScoreSeries = null;
      state.four2ScoreSeries = null;
      state.four3ScoreSeries = null;
      state.fourHScoreSeries = null;
      state.sixHScoreSeries = null;
    }
    recomputeEvents();
  }

  async function runSimulation(options) {
    const isInitial = Boolean(options && options.initial);
    const countResult = validateCountInput({ showError: true });
    if (!countResult.ok) {
      els.rollCountInput.focus();
      return false;
    }

    let rolls;
    try {
      rolls = Core.generateRolls(countResult.value);
    } catch (error) {
      showToast('无法取得系统随机源：' + (error && error.message ? error.message : '未知错误'));
      announce('随机源不可用，模拟未开始。');
      return false;
    }

    const runNo = nextRunNumber();
    state.rolls = rolls;
    state.count = countResult.value;
    state.runNumber = runNo;
    state.currentHistoryId = null;
    state.activeRoll = null;
    state.chartHoverRoll = null;
    state.snapshotRoll = null;
    state.chartWidth = 0;
    rebuildSeries();
    saveSettings();
    syncSelectionUI();
    renderFull();

    const record = makeHistoryRecord(rolls, runNo);
    await addHistoryRecord(record);

    const message = '已生成 ' + formatInt(rolls.length) + ' 次独立随机结果';
    if (!isInitial) {
      showToast(message + '，已保存至模拟历史');
      announce(message + '，已保存至模拟历史。' + state.eventsAll.length + ' 次达到当前目标。');
      scrollWorkspaceToTop();
    } else {
      announce(message + '。');
    }
    return true;
  }

  function resetSimulation() {
    if (!hasData()) {
      return;
    }
    if (dialogIsOpen(els.snapshotDialog)) {
      closeDialog(els.snapshotDialog);
    }
    state.rolls = null;
    state.summary = null;
    state.series = null;
    state.scoreSeries = null;
    state.scoreSeries2 = null;
    state.scoreSeries3 = null;
    state.fourScoreSeries = null;
    state.four2ScoreSeries = null;
    state.four3ScoreSeries = null;
    state.fourHScoreSeries = null;
    state.sixHScoreSeries = null;
    state.eventsAll = [];
    state.eventsNew = [];
    state.scoreEventsAll = [];
    state.scoreEventsNew = [];
    state.scoreEventsAll2 = [];
    state.scoreEventsNew2 = [];
    state.scoreEventsAll3 = [];
    state.scoreEventsNew3 = [];
    state.fourScoreEventsAll = [];
    state.fourScoreEventsNew = [];
    state.four2ScoreEventsAll = [];
    state.four2ScoreEventsNew = [];
    state.four3ScoreEventsAll = [];
    state.four3ScoreEventsNew = [];
    state.fourHScoreEventsAll = [];
    state.fourHScoreEventsNew = [];
    state.sixHScoreEventsAll = [];
    state.sixHScoreEventsNew = [];
    resetChartView();
    state.activeRoll = null;
    state.runNumber = 0;
    state.currentHistoryId = null;
    state.snapshotRoll = null;
    state.chartHoverRoll = null;
    state.chartWidth = 0;
    state.chartGeom = null;
    renderFull();
    hideChartHover();
    els.rateChart.innerHTML = '';
    els.momentsList.innerHTML = '';
    updateHistoryActiveState();
    showToast('已清空当前视图，最近 20 次模拟历史仍保留');
    announce('已清空当前视图，最近 20 次模拟历史仍保留。');
    scrollWorkspaceToTop();
  }

  function scrollWorkspaceToTop() {
    if (window.innerWidth > 900) {
      els.workspace.scrollTo({ top: 0, behavior: REDUCED_MOTION.matches ? 'auto' : 'smooth' });
    }
  }

  // ── rendering: header, stats, result grids ──────────────────────────────

  function renderHeader() {
    const data = hasData();
    els.runBadge.hidden = !data;
    els.runBadge.textContent = '#' + pad2(state.runNumber);
    els.runBadge.title = data ? '当前查看第 ' + pad2(state.runNumber) + ' 组模拟' : '';
    els.syncPill.classList.toggle('is-synced', data);
    els.syncText.textContent = data ? '分析已同步' : '等待模拟';
    els.exportBtn.disabled = !data;
    els.resetBtn.disabled = !data;
    els.simulateBtn.classList.toggle('has-data', data);
    els.simulateBtnText.textContent = data ? '重新模拟' : '开始模拟';
  }

  function renderStats() {
    const summary = state.summary;
    if (!summary) {
      els.statTotal.textContent = '—';
      els.statOdd.textContent = '—';
      els.statEven.textContent = '—';
      els.statOddRate.textContent = '—';
      els.statEvenRate.textContent = '—';
      els.oddBar.style.width = '0%';
      els.evenBar.style.width = '0%';
      els.oddFill.style.width = '0%';
      els.evenFill.style.width = '0%';
      els.totalFoot.textContent = '等待开始模拟';
      return;
    }
    els.statTotal.textContent = formatInt(summary.total);
    els.statOdd.textContent = formatInt(summary.odd);
    els.statEven.textContent = formatInt(summary.even);
    els.statOddRate.textContent = formatPercent(summary.oddRate);
    els.statEvenRate.textContent = formatPercent(summary.evenRate);
    els.oddBar.style.width = summary.oddRate + '%';
    els.evenBar.style.width = summary.evenRate + '%';
    els.oddFill.style.width = summary.oddRate + '%';
    els.evenFill.style.width = summary.evenRate + '%';
    els.totalFoot.innerHTML = '<span>独立随机生成</span><span>期望 50 : 50</span>';
  }

  function columnsToHTML(columns, highlightedRoll) {
    const chunks = [];
    const highlight = highlightedRoll == null ? null : Number(highlightedRoll);
    for (let c = 0; c < columns.length; c += 1) {
      const column = columns[c];
      chunks.push('<div class="roll-col">');
      for (let i = 0; i < column.length; i += 1) {
        const item = column[i];
        const odd = item.value === Core.RESULT.ODD;
        const focused = highlight !== null && item.roll === highlight;
        chunks.push(
          '<span class="roll-dot ' + (odd ? 'odd' : 'even') + (focused ? ' is-focus' : '') + '" data-roll="' +
            item.roll + '" title="第 ' + formatInt(item.roll) + ' 次 · ' + (odd ? '单数' : '双数') +
            (focused ? ' · 本次查看位置' : '') + '" aria-hidden="true"></span>'
        );
      }
      chunks.push('</div>');
    }
    return chunks.join('');
  }

  function renderResultGrids() {
    const data = hasData();
    els.resultsEmpty.hidden = data;
    els.resultGrids.hidden = !data;
    els.resultsHint.hidden = !data;

    if (!data) {
      const hasHistory = simulationHistory.length > 0;
      els.resultsEmptyTitle.textContent = hasHistory ? '当前没有正在查看的结果' : '等待第一组随机结果';
      els.resultsEmptyText.textContent = hasHistory
        ? '点击上方「模拟历史」中的任意一组即可随时查看，或在左侧开始一组新模拟。'
        : '在左侧设定投掷次数，然后点击「开始模拟」。';
      els.gridFormats.forEach(function (format) {
        format.grid.innerHTML = '';
        format.grid.setAttribute('aria-label', '尚无' + FORMAT_NAMES[format.rows] + '排列结果');
        format.colCount.textContent = '0 列';
        format.scroller.scrollLeft = 0;
      });
      return;
    }

    const summary = state.summary;
    els.gridFormats.forEach(function (format) {
      const columns = Core.groupRolls(state.rolls, format.rows);
      format.grid.innerHTML = columnsToHTML(columns);
      format.grid.setAttribute(
        'aria-label',
        '全部 ' + formatInt(summary.total) + ' 次结果的' + FORMAT_NAMES[format.rows] + '排列：每列自上而下 ' +
          format.rows + ' 次，满列后向右开新列；单数 ' + formatInt(summary.odd) + ' 次，双数 ' +
          formatInt(summary.even) + ' 次。'
      );
      format.colCount.textContent = formatInt(columns.length) + ' 列';
      format.scroller.scrollLeft = 0;
    });
  }

  // ── rendering: analysis card ────────────────────────────────────────────

  function syncAnalysisTexts() {
    const data = hasData();
    const isScore = isScoreAnalysis(state.analysisMode);
    const isScore1 = state.analysisMode === 'score';
    const isScore2 = state.analysisMode === 'score2';
    const isScore3 = state.analysisMode === 'score3';
    const isFour = state.analysisMode === 'four';
    const isFour2 = state.analysisMode === 'four2';
    const isFour3 = state.analysisMode === 'four3';
    const isFourH = state.analysisMode === 'fourH';
    const isSixH = state.analysisMode === 'sixH';
    els.analysisEmpty.hidden = data;
    if (!data) {
      const hasHistory = simulationHistory.length > 0;
      if (isScore) {
        els.analysisEmptyTitle.textContent = hasHistory ? '选择一组历史结果，或开始新的模拟' : '模拟之后，' + (isFourH ? '四珠横路加减分' : isSixH ? '六珠横路加减分' : isFour3 ? '四珠路专用3' : isFour2 ? '四珠路专用2' : isFour ? '四珠路专用' : isScore3 ? '加减分分析三' : '加减分分析') + '会出现在这里';
        els.analysisEmptyText.textContent = hasHistory
          ? '点击上方「模拟历史」中的任意一组，累计分数轨迹与达标时刻会重新显示在这里。'
          : '你会看到累计分数轨迹、加减分规则与所有达标时刻，点击任一次数即可回看当时的排列。';
      } else {
        els.analysisEmptyTitle.textContent = hasHistory ? '选择一组历史结果，或开始新的模拟' : '模拟之后，分析会出现在这里';
        els.analysisEmptyText.textContent = hasHistory
          ? '点击上方「模拟历史」中的任意一组，累计胜率轨迹与达标时刻会重新显示在这里。'
          : '你会看到累计胜率轨迹与所有达标时刻，点击任一次数即可回看当时的排列。';
      }
    }
    els.analysisContent.hidden = !data;
    els.analysisContent.dataset.side = String(state.targetSide);
    els.analysisContent.dataset.analysis = state.analysisMode;
    els.chartWrap.dataset.side = String(state.targetSide);
    els.analysisTabButtons.forEach(function (button) {
      const active = button.dataset.analysisTab === state.analysisMode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    els.analysisEyebrow.textContent = isFourH ? 'FOUR-BEAD ROWS' : isSixH ? 'SIX-BEAD ROWS' : isFour3 ? 'FOUR-BEAD ROAD 03' : isFour2 ? 'FOUR-BEAD ROAD 02' : isFour ? 'FOUR-BEAD ROAD' : isScore3 ? 'SCORE ANALYSIS 03' : isScore2 ? 'SCORE ANALYSIS 02' : isScore1 ? 'SCORE ANALYSIS 01' : 'TARGET ANALYSIS';
    els.analysisTitle.textContent = isFourH ? '四珠横路加减分' : isSixH ? '六珠横路加减分' : isFour3 ? '四珠路专用3' : isFour2 ? '四珠路专用2' : isFour ? '四珠路专用' : isScore3 ? '加减分分析三' : isScore2 ? '加减分分析二' : isScore1 ? '加减分分析一' : '胜率达标分析';
    els.analysisSubtitle.textContent = isFourH
      ? '只用四格排列的 4 条横路逐行判断（每行从左到右）：独立 2 连红双数 +1、恰好 3 连记0分、≥4 连第 4 个红立即 −2，定位累计总分 ≥ 0 分的每一次投掷。'
      : isSixH
        ? '只用六格排列的 6 条横路逐行判断（每行从左到右）：独立 2 连红双数 +1、恰好 3 连记0分、≥4 连第 4 个红立即 −2，定位累计总分 ≥ 0 分的每一次投掷。'
        : isFour3
          ? '固定双数（红色）= 1、单数（蓝色）= 0：1101/1100/0110 +1，1110/1111/0111 −1，其余不加不减；定位累计总分 ≥ 0 分的每一次投掷。'
          : isFour2
            ? '固定双数（红色）= 1、单数（蓝色）= 0：1100 +2、1101/1110 加0、1111 −2，其余不加不减；定位累计总分 ≥ 0 分的每一次投掷。'
            : isFour
              ? '只按四格排列的每一列判定 +2 / +1 / 0 / −1 / −2 五种四格图案，定位累计总分 ≥ 0 分的每一次投掷。'
              : isScore3
                ? '固定规则三（孤立 3 连 +1、连续 ≥4 次双数第 4 次立即 −1），定位累计总分 ≥ 0 分的每一次投掷。'
                : isScore2
                  ? '固定规则二（2 连 +1、≥3 连 −1），定位累计总分 ≥ 0 分的每一次投掷。'
                  : isScore1
                    ? '固定规则一（2 连 +1、3 连 0、≥4 连 −2），定位累计总分 ≥ 0 分的每一次投掷。'
                    : '自定义目标胜率，定位累计胜率达到目标的每一次投掷。';
    els.rateControls.hidden = isScore;
    els.scoreRules.hidden = !isScore1;
    els.scoreRulesTwo.hidden = !isScore2;
    els.scoreRulesThree.hidden = !isScore3;
    els.fourRules.hidden = !isFour;
    els.four2Rules.hidden = !isFour2;
    els.four3Rules.hidden = !isFour3;
    els.fourHRules.hidden = !isFourH;
    els.sixHRules.hidden = !isSixH;
    els.chartTitle.textContent = isScore ? '累计总分轨迹' : '累计胜率轨迹';
    els.targetBadge.textContent = isScore ? '达标线 ≥ 0 分' : '目标 ≥ ' + targetText() + '%';
    els.chartSubtitle.textContent = isScore
      ? '累计总分 = 加分 − 扣分 · 横轴为投掷次数'
      : sideLabel() + '占比 · 胜率 = ' + sideLabel() + '累计次数 ÷ 已投掷次数';
    els.chartLegendValue.textContent = isScore ? '累计总分' : '累计胜率';
    els.chartLegendTarget.textContent = isScore ? '达标线 0 分' : '目标线';
    els.chartLegendBand.textContent = isScore ? '达标区间（≥ 0 分）' : '达标区间';
    if (isScore) {
      els.momentsSub.textContent =
        state.mode === 'all'
          ? '累计总分 ≥ 0 分的每一个投掷位置'
          : '累计总分由低于 0 分转为 ≥ 0 分的位置';
    } else {
      els.momentsSub.textContent =
        state.mode === 'all'
          ? '累计' + sideLabel() + '胜率 ≥ ' + targetText() + '% 的每一个投掷位置'
          : '累计' + sideLabel() + '胜率由低于 ' + targetText() + '% 转为 ≥ ' + targetText() + '% 的位置';
    }
    els.targetError.hidden = isScore || !els.targetInputShell.classList.contains('is-invalid');
    els.sideButtons.forEach(function (button) {
      const active = Number(button.dataset.side) === state.targetSide;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    els.modeButtons.forEach(function (button) {
      const active = button.dataset.mode === state.mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
      const isNew = button.dataset.mode === 'new';
      button.title = isScore
        ? (isNew ? '只列出累计总分由低于 0 分转为达到 0 分的位置' : '列出每一个累计总分 ≥ 0 分的投掷位置')
        : (isNew ? '只列出由未达标转为达标的首次位置' : '列出每一个累计胜率达到目标的投掷位置');
    });
  }

  function renderMoments() {
    if (!hasData()) {
      return;
    }
    const isScore = isScoreAnalysis(state.analysisMode);
    const events = isScore
      ? scoreEventsFor(state.analysisMode, state.mode)
      : (state.mode === 'all' ? state.eventsAll : state.eventsNew);
    els.momentCount.textContent = formatInt(events.length);
    els.momentsList.scrollTop = 0;

    if (events.length === 0) {
      let title;
      let hint;
      if (isScore) {
        title = state.mode === 'all' ? '当前还没有达标时刻' : '暂无新的突破时刻';
        hint = state.mode === 'all'
          ? '当前没有累计总分 ≥ 0 分的位置，请重新模拟。'
          : '累计总分还没有从低于 0 分回到 ≥ 0 分；可以切换到「全部达标」查看。';
      } else {
        title = state.mode === 'all' ? '当前还没有达标时刻' : '暂无新的突破时刻';
        hint =
          state.mode === 'all'
            ? '试试降低目标胜率，或重新生成一组随机结果。'
            : '累计胜率还没有从低于目标转为达标；可以切换到「全部达标」查看，或降低目标胜率。';
      }
      els.momentsList.innerHTML =
        '<div class="moments-empty" role="status">' +
        '<div class="empty-orbits" aria-hidden="true">' +
        '<i class="mini-ring mini-ring--odd"></i><i class="mini-ring mini-ring--even"></i><i class="mini-ring mini-ring--odd"></i>' +
        '</div>' +
        '<strong>' + title + '</strong><p>' + hint + '</p></div>';
      els.momentsFoot.textContent =
        state.mode === 'all'
          ? '点击任一次数，回看当时的结果排列。'
          : (isScore
            ? '突破时刻 = 上一次低于 0 分、本次结算后首次达到 0 分及以上的位置。'
            : '突破时刻 = 上一次未达标、本次首次达到目标的位置。');
      return;
    }

    const label = sideLabel();
    const chunks = [];
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i];
      const active = state.activeRoll === event.roll;
      if (isScore) {
        const deltaText = event.delta ? ' · 本次结算 ' + formatSignedScore(event.delta) : '';
        chunks.push(
          '<button type="button" class="moment-chip moment-chip--score' + (active ? ' is-active' : '') + '" data-roll="' +
            event.roll + '" aria-pressed="' + String(active) + '" title="第 ' + formatInt(event.roll) +
            ' 次 · 累计总分 ' + formatSignedScore(event.score) + deltaText + ' · 点击回看">' +
            '<span class="chip-roll">第 ' + formatInt(event.roll) + ' 次</span>' +
            '<span class="chip-rate chip-score">' + formatSignedScore(event.score) + '</span>' +
            '</button>'
        );
      } else {
        chunks.push(
          '<button type="button" class="moment-chip' + (active ? ' is-active' : '') + '" data-roll="' +
            event.roll + '" aria-pressed="' + String(active) + '" title="第 ' + formatInt(event.roll) + ' 次 · ' +
            label + ' ' + formatInt(event.wins) + ' / ' + formatInt(event.total) + ' · 胜率 ' +
            formatPercent(event.rate) + ' · 点击回看">' +
            '<span class="chip-roll">第 ' + formatInt(event.roll) + ' 次</span>' +
            '<span class="chip-rate">' + formatPercent(event.rate) + '</span>' +
            '</button>'
        );
      }
    }
    els.momentsList.innerHTML = chunks.join('');
    els.momentsFoot.textContent =
      state.mode === 'all'
        ? '点击任一次数，回看当时前 n 次的结果排列。'
        : (isScore
          ? '突破时刻 = 上一次低于 0 分、本次结算后首次达到 0 分及以上的位置。'
          : '突破时刻 = 上一次未达标、本次首次达到目标的位置。');
  }

  function updateActiveChips() {
    const chips = els.momentsList.querySelectorAll('.moment-chip');
    for (let i = 0; i < chips.length; i += 1) {
      const active = Number(chips[i].dataset.roll) === state.activeRoll;
      chips[i].classList.toggle('is-active', active);
      chips[i].setAttribute('aria-pressed', String(active));
    }
  }

  function setAnalysisMode(mode) {
    const next = mode === 'rate' ? 'rate' : mode === 'score2' ? 'score2' : mode === 'score3' ? 'score3' : mode === 'four' ? 'four' : mode === 'four2' ? 'four2' : mode === 'four3' ? 'four3' : mode === 'fourH' ? 'fourH' : mode === 'sixH' ? 'sixH' : 'score';
    if (state.analysisMode === next) {
      return;
    }
    state.analysisMode = next;
    state.activeRoll = null;
    state.chartHoverRoll = null;
    state.chartWidth = 0;
    resetChartView();
    hideChartHover();
    if (hasData()) {
      refreshAnalysis();
    } else {
      syncAnalysisTexts();
    }
    window.requestAnimationFrame(function () {
      scheduleScrollButtonsUpdate();
    });
  }

  // ── rendering: SVG rate chart ───────────────────────────────────────────

  function hideChartHover() {
    const hoverLine = els.rateChart.querySelector('#chartHoverLine');
    const hoverDot = els.rateChart.querySelector('#chartHoverDot');
    if (hoverLine) {
      hoverLine.setAttribute('hidden', '');
    }
    if (hoverDot) {
      hoverDot.setAttribute('hidden', '');
    }
    if (els.chartTooltip) {
      els.chartTooltip.hidden = true;
      els.chartTooltip.classList.remove('is-below');
    }
    state.chartHoverRoll = null;
  }

  function chartMaxZoom() {
    const n = state.rolls ? state.rolls.length : 0;
    if (n < 12) {
      return 1;
    }
    return Math.min(256, (n - 1) / 8);
  }

  function chartZoom() {
    return 1 / Math.max(0.000001, state.chartView.end - state.chartView.start);
  }

  function resetChartView() {
    state.chartView = { start: 0, end: 1 };
  }

  function scheduleChartViewRender() {
    if (chartViewFrame) {
      return;
    }
    chartViewFrame = window.requestAnimationFrame(function () {
      chartViewFrame = 0;
      renderChart();
    });
  }

  function setChartView(start, end) {
    const minSpan = 1 / chartMaxZoom();
    const span = Math.max(minSpan, Math.min(1, end - start));
    const boundedStart = Math.max(0, Math.min(1 - span, start));
    state.chartView = { start: boundedStart, end: boundedStart + span };
    scheduleChartViewRender();
  }

  function setChartZoom(zoom, anchorT) {
    const nextZoom = Math.max(1, Math.min(chartMaxZoom(), zoom));
    const span = 1 / nextZoom;
    const current = state.chartView;
    const currentSpan = current.end - current.start;
    const anchor = anchorT == null ? current.start + currentSpan / 2 : Math.max(current.start, Math.min(current.end, anchorT));
    const relative = currentSpan > 0 ? (anchor - current.start) / currentSpan : 0.5;
    setChartView(anchor - relative * span, anchor - relative * span + span);
  }

  function chartXFromGeom(geom, roll) {
    const t = geom.N <= 1 ? 0.5 : (roll - 1) / (geom.N - 1);
    return geom.left + ((t - geom.viewStart) / (geom.viewEnd - geom.viewStart)) * geom.plotW;
  }

  function chartRollFromClientX(clientX, view) {
    const geom = state.chartGeom;
    if (!geom) {
      return null;
    }
    const rect = els.rateChart.getBoundingClientRect();
    if (!rect.width) {
      return null;
    }
    const svgX = (clientX - rect.left) * (geom.width / rect.width);
    const fraction = Math.max(0, Math.min(1, (svgX - geom.left) / geom.plotW));
    return view.start + fraction * (view.end - view.start);
  }

  function chartXTickRolls(N) {
    if (N <= 1) {
      return [1];
    }
    const view = state.chartView;
    const first = Math.round(view.start * (N - 1)) + 1;
    const last = Math.round(view.end * (N - 1)) + 1;
    const seen = {};
    const ticks = [];
    [0, 0.25, 0.5, 0.75, 1].forEach(function (fraction) {
      const n = Math.round(first + fraction * (last - first));
      if (!seen[n]) {
        seen[n] = true;
        ticks.push(n);
      }
    });
    return ticks;
  }

  function syncChartZoomControls() {
    const data = hasData() && Boolean(state.rolls);
    els.chartZoom.hidden = !data;
    if (!data) {
      return;
    }
    const N = state.rolls.length;
    const maxZoom = chartMaxZoom();
    const zoom = chartZoom();
    els.chartZoomRange.min = '1';
    els.chartZoomRange.max = String(maxZoom);
    els.chartZoomRange.step = '0.01';
    els.chartZoomRange.value = String(Math.max(1, Math.min(maxZoom, zoom)));
    els.chartZoomRange.disabled = maxZoom <= 1.0001;
    els.chartZoomIn.disabled = zoom >= maxZoom - 0.001;
    els.chartZoomOut.disabled = zoom <= 1.001;
    els.chartZoomReset.disabled = zoom <= 1.001;
    const first = Math.max(1, Math.min(N, Math.round(state.chartView.start * (N - 1)) + 1));
    const last = Math.max(first, Math.min(N, Math.round(state.chartView.end * (N - 1)) + 1));
    els.chartZoomReadout.textContent = zoom <= 1.001 ? '全部' : formatInt(first) + '–' + formatInt(last) + ' 次';
    els.chartZoomRange.setAttribute(
      'aria-valuetext',
      zoom <= 1.001
        ? '当前显示全部 ' + formatInt(N) + ' 次'
        : '当前显示第 ' + formatInt(first) + ' 至 ' + formatInt(last) + ' 次，共 ' + formatInt(N) + ' 次，放大 ' + (zoom).toFixed(1) + ' 倍'
    );
  }

  function renderChart() {
    if (!hasData() || !state.series || !state.scoreSeries || !state.scoreSeries2 || !state.scoreSeries3 || !state.fourScoreSeries || !state.four2ScoreSeries || !state.four3ScoreSeries || !state.fourHScoreSeries || !state.sixHScoreSeries) {
      hideChartHover();
      syncChartZoomControls();
      return;
    }
    if (isScoreAnalysis(state.analysisMode)) {
      renderScoreChart();
    } else {
      renderRateChart();
    }
    syncChartZoomControls();
  }

  function renderRateChart() {
    if (!hasData() || !state.series) {
      hideChartHover();
      return;
    }
    hideChartHover();
    const svg = els.rateChart;
    const wrapWidth = els.chartWrap.clientWidth;
    const W = Math.max(260, Math.round(wrapWidth > 0 ? wrapWidth : 620));
    const compact = W < 480;
    const H = compact ? 256 : 276;
    const margin = {
      left: compact ? 38 : 44,
      right: compact ? 12 : 16,
      top: 44,
      bottom: compact ? 31 : 33
    };
    const plotW = W - margin.left - margin.right;
    const plotH = H - margin.top - margin.bottom;
    const bottom = margin.top + plotH;
    const N = state.rolls.length;
    const rates = state.series.rates;
    const targetPct = state.targetBp / 100;
    const view = state.chartView;
    const fullSpan = Math.max(0, N - 1);

    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < N; i += 1) {
      if (rates[i] < low) low = rates[i];
      if (rates[i] > high) high = rates[i];
    }
    low = Math.min(low, targetPct, 50);
    high = Math.max(high, targetPct, 50);
    const pad = Math.max(2, (high - low) * 0.12);
    let yMin = Math.max(0, Math.floor((low - pad) / 5) * 5);
    let yMax = Math.min(100, Math.ceil((high + pad) / 5) * 5);
    if (yMax - yMin < 10) {
      yMin = Math.max(0, yMin - 5);
      yMax = Math.min(100, yMax + 5);
    }
    if (yMax - yMin < 10) {
      yMax = Math.min(100, yMin + 10);
    }
    const range = yMax - yMin;
    const step = range <= 20 ? 5 : range <= 60 ? 10 : range <= 80 ? 20 : 25;

    function xAt(n) {
      const t = N <= 1 ? 0.5 : (n - 1) / (N - 1);
      return margin.left + ((t - view.start) / (view.end - view.start)) * plotW;
    }

    function yAt(rate) {
      return margin.top + ((yMax - rate) / range) * plotH;
    }

    const parts = [];
    parts.push(
      '<defs><clipPath id="chartPlotClip"><rect x="' + margin.left + '" y="' + margin.top + '" width="' + plotW +
        '" height="' + plotH + '"/></clipPath></defs>'
    );
    parts.push('<g aria-hidden="true">');

    // Background bands: every uninterrupted run where the target is met.
    let runStart = null;
    const bands = [];
    for (let n = 1; n <= N; n += 1) {
      const qualifies = Core.qualifies(state.series.wins[n], n, state.targetBp);
      if (qualifies && runStart === null) {
        runStart = n;
      }
      if (runStart !== null && (!qualifies || n === N)) {
        bands.push([runStart, qualifies ? n : n - 1]);
        runStart = null;
      }
    }
    for (let i = 0; i < bands.length; i += 1) {
      const start = bands[i][0];
      const end = bands[i][1];
      const firstVisible = view.start * fullSpan + 1;
      const lastVisible = view.end * fullSpan + 1;
      if (end < firstVisible - 0.001 || start > lastVisible + 0.001) {
        continue;
      }
      if (N === 1) {
        parts.push(
          '<rect class="chart-band" x="' + margin.left + '" y="' + margin.top + '" width="' + plotW +
            '" height="' + plotH + '"/>'
        );
      } else {
        const x1 = Math.max(margin.left, xAt(start) - 1.5);
        const x2 = Math.min(margin.left + plotW, xAt(end) + 1.5);
        if (x2 <= x1) {
          continue;
        }
        parts.push(
          '<rect class="chart-band" x="' + x1.toFixed(2) + '" y="' + margin.top + '" width="' +
            Math.max(1.5, x2 - x1).toFixed(2) + '" height="' + plotH + '"/>'
        );
      }
    }

    // Horizontal grid and y-axis labels.
    const firstTick = Math.ceil(yMin / step) * step;
    for (let tick = firstTick; tick <= yMax + 0.0001; tick += step) {
      const yy = yAt(tick);
      parts.push(
        '<line class="chart-grid-line" x1="' + margin.left + '" x2="' + (margin.left + plotW) +
          '" y1="' + yy.toFixed(2) + '" y2="' + yy.toFixed(2) + '"/>'
      );
      parts.push(
        '<text class="chart-tick" x="' + (margin.left - 8) + '" y="' + (yy + 3.4).toFixed(2) +
          '" text-anchor="end">' + Math.round(tick) + '%</text>'
      );
    }

    // 50% fair-coin reference and the user's target line.
    const yFifty = yAt(50);
    parts.push(
      '<line class="chart-baseline" x1="' + margin.left + '" x2="' + (margin.left + plotW) +
        '" y1="' + yFifty.toFixed(2) + '" y2="' + yFifty.toFixed(2) + '"/>'
    );
    const yTarget = yAt(targetPct);
    parts.push(
      '<line class="chart-target-line" x1="' + margin.left + '" x2="' + (margin.left + plotW) +
        '" y1="' + yTarget.toFixed(2) + '" y2="' + yTarget.toFixed(2) + '"/>'
    );
    let targetLabelY = yTarget - 6;
    if (targetLabelY < margin.top + 11) {
      targetLabelY = yTarget + 14;
    }
    parts.push(
      '<text class="chart-target-label" x="' + (margin.left + plotW - 3) + '" y="' + targetLabelY.toFixed(2) +
        '" text-anchor="end">目标 ' + targetPct.toFixed(2) + '%</text>'
    );

    // Polyline (area + stroke), clipped to the visible roll range.
    const firstIndex = N > 1 ? Math.max(0, Math.floor(view.start * fullSpan) - 1) : 0;
    const lastIndex = N > 1 ? Math.min(N - 1, Math.ceil(view.end * fullSpan) + 1) : 0;
    const points = [];
    for (let i = firstIndex; i <= lastIndex; i += 1) {
      points.push(xAt(i + 1).toFixed(2) + ',' + yAt(rates[i]).toFixed(2));
    }
    parts.push('<g clip-path="url(#chartPlotClip)">');
    if (N > 1) {
      parts.push(
        '<path class="chart-area" d="M' + xAt(firstIndex + 1).toFixed(2) + ',' + bottom.toFixed(2) + ' L' +
          points.join(' L') + ' L' + xAt(lastIndex + 1).toFixed(2) + ',' + bottom.toFixed(2) + ' Z"/>'
      );
      parts.push('<path class="chart-line" d="M' + points.join(' L') + '"/>');
      if (state.eventsNew.length <= 220) {
        for (let i = 0; i < state.eventsNew.length; i += 1) {
          const event = state.eventsNew[i];
          const xx = xAt(event.roll);
          if (xx < margin.left - 4 || xx > margin.left + plotW + 4) {
            continue;
          }
          parts.push(
            '<circle class="chart-dot" cx="' + xx.toFixed(2) + '" cy="' +
              yAt(event.rate).toFixed(2) + '" r="2.9"/>'
          );
        }
      }
    } else {
      parts.push(
        '<circle class="chart-dot" cx="' + xAt(1).toFixed(2) + '" cy="' + yAt(rates[0]).toFixed(2) +
          '" r="4"/>'
      );
    }
    if (state.activeRoll && state.activeRoll >= 1 && state.activeRoll <= N) {
      const xx = xAt(state.activeRoll).toFixed(2);
      const yy = yAt(rates[state.activeRoll - 1]).toFixed(2);
      parts.push(
        '<line class="chart-active-line" x1="' + xx + '" x2="' + xx + '" y1="' + margin.top + '" y2="' +
          bottom.toFixed(2) + '"/>'
      );
      parts.push('<circle class="chart-active-dot" cx="' + xx + '" cy="' + yy + '" r="4.3"/>');
    }
    parts.push('</g>');

    // X-axis ticks.
    const xTicks = chartXTickRolls(N);
    for (let i = 0; i < xTicks.length; i += 1) {
      const n = xTicks[i];
      let anchor = 'middle';
      if (N > 1 && i === 0) anchor = 'start';
      if (N > 1 && i === xTicks.length - 1) anchor = 'end';
      parts.push(
        '<text class="chart-tick" x="' + xAt(n).toFixed(2) + '" y="' + (H - 9) +
          '" text-anchor="' + anchor + '">' + formatInt(n) + '</text>'
      );
    }

    parts.push('</g>');
    parts.push(
      '<line id="chartHoverLine" class="chart-hover-line" x1="0" y1="0" x2="0" y2="0" hidden/>' +
        '<circle id="chartHoverDot" class="chart-hover-dot" cx="0" cy="0" r="4.3" hidden/>'
    );

    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('width', String(W));
    svg.setAttribute('height', String(H));
    svg.setAttribute(
      'aria-label',
      '累计' + sideLabel() + '胜率轨迹图，横轴为投掷次数 1 到 ' + formatInt(N) + '，纵轴为累计胜率；目标为 ' +
        targetPct.toFixed(2) + '%。移动指针查看每次胜率，点击轨迹可回看当时排列。'
    );
    svg.innerHTML = parts.join('');

    state.chartWidth = Math.round(wrapWidth);
    state.chartGeom = {
      width: W,
      height: H,
      left: margin.left,
      top: margin.top,
      plotW: plotW,
      plotH: plotH,
      yMin: yMin,
      yMax: yMax,
      N: N,
      viewStart: view.start,
      viewEnd: view.end
    };
  }

  function niceScoreStep(span) {
    const target = Math.max(1, span / 5);
    const magnitude = Math.pow(10, Math.floor(Math.log10(target)));
    const candidates = [1, 2, 5, 10];
    for (let i = 0; i < candidates.length; i += 1) {
      if (magnitude * candidates[i] >= target) {
        return Math.max(1, magnitude * candidates[i]);
      }
    }
    return Math.max(1, magnitude * 10);
  }

  function renderScoreChart() {
    if (!hasData() || !activeScoreSeries()) {
      hideChartHover();
      return;
    }
    hideChartHover();
    const scoreSeries = activeScoreSeries();
    const scoreEventsNew = scoreEventsFor(state.analysisMode, 'new');
    const svg = els.rateChart;
    const wrapWidth = els.chartWrap.clientWidth;
    const W = Math.max(260, Math.round(wrapWidth > 0 ? wrapWidth : 620));
    const compact = W < 480;
    const H = compact ? 256 : 276;
    const margin = {
      left: compact ? 46 : 52,
      right: compact ? 12 : 16,
      top: 44,
      bottom: compact ? 31 : 33
    };
    const plotW = W - margin.left - margin.right;
    const plotH = H - margin.top - margin.bottom;
    const bottom = margin.top + plotH;
    const values = scoreSeries.scores;
    const N = values.length;
    const view = state.chartView;
    const fullSpan = Math.max(0, N - 1);

    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < N; i += 1) {
      if (values[i] < low) low = values[i];
      if (values[i] > high) high = values[i];
    }
    low = Math.min(low, Core.SCORE_TARGET);
    high = Math.max(high, Core.SCORE_TARGET);
    let yMin;
    let yMax;
    let step;
    if (low === 0 && high === 0) {
      yMin = -1;
      yMax = 1;
      step = 1;
    } else {
      const pad = Math.max(1, Math.ceil((high - low) * 0.15));
      step = niceScoreStep(high - low + pad * 2);
      yMin = Math.floor((low - pad) / step) * step;
      yMax = Math.ceil((high + pad) / step) * step;
      if (yMax - yMin < step * 2) yMax = yMin + step * 2;
      if (yMin > -step) yMin = -step;
      if (yMax < step) yMax = step;
    }
    const range = yMax - yMin;

    function xAt(n) {
      const t = N <= 1 ? 0.5 : (n - 1) / (N - 1);
      return margin.left + ((t - view.start) / (view.end - view.start)) * plotW;
    }

    function yAt(score) {
      return margin.top + ((yMax - score) / range) * plotH;
    }

    const parts = [];
    parts.push(
      '<defs><clipPath id="chartPlotClip"><rect x="' + margin.left + '" y="' + margin.top + '" width="' + plotW +
        '" height="' + plotH + '"/></clipPath></defs>'
    );
    parts.push('<g aria-hidden="true">');

    // Highlight every contiguous interval where the total score is >= 0.
    let runStart = null;
    const bands = [];
    for (let n = 1; n <= N; n += 1) {
      const qualifies = values[n - 1] >= Core.SCORE_TARGET;
      if (qualifies && runStart === null) runStart = n;
      if (runStart !== null && (!qualifies || n === N)) {
        bands.push([runStart, qualifies ? n : n - 1]);
        runStart = null;
      }
    }
    for (let i = 0; i < bands.length; i += 1) {
      const start = bands[i][0];
      const end = bands[i][1];
      const firstVisible = view.start * fullSpan + 1;
      const lastVisible = view.end * fullSpan + 1;
      if (end < firstVisible - 0.001 || start > lastVisible + 0.001) {
        continue;
      }
      if (N === 1) {
        parts.push('<rect class="chart-band" x="' + margin.left + '" y="' + margin.top + '" width="' + plotW + '" height="' + plotH + '"/>');
      } else {
        const x1 = Math.max(margin.left, xAt(start) - 1.5);
        const x2 = Math.min(margin.left + plotW, xAt(end) + 1.5);
        if (x2 <= x1) {
          continue;
        }
        parts.push(
          '<rect class="chart-band" x="' + x1.toFixed(2) + '" y="' + margin.top + '" width="' +
            Math.max(1.5, x2 - x1).toFixed(2) + '" height="' + plotH + '"/>'
        );
      }
    }

    const firstTick = Math.ceil(yMin / step) * step;
    for (let tick = firstTick; tick <= yMax + 0.0001; tick += step) {
      const yy = yAt(tick);
      parts.push(
        '<line class="chart-grid-line" x1="' + margin.left + '" x2="' + (margin.left + plotW) +
          '" y1="' + yy.toFixed(2) + '" y2="' + yy.toFixed(2) + '"/>'
      );
      parts.push(
        '<text class="chart-tick" x="' + (margin.left - 8) + '" y="' + (yy + 3.4).toFixed(2) +
          '" text-anchor="end">' + formatScoreTick(tick) + '</text>'
      );
    }

    const yZero = yAt(Core.SCORE_TARGET);
    parts.push(
      '<line class="chart-target-line chart-zero-line" x1="' + margin.left + '" x2="' + (margin.left + plotW) +
        '" y1="' + yZero.toFixed(2) + '" y2="' + yZero.toFixed(2) + '"/>'
    );
    let zeroLabelY = yZero - 6;
    if (zeroLabelY < margin.top + 11) zeroLabelY = yZero + 14;
    parts.push(
      '<text class="chart-target-label" x="' + (margin.left + plotW - 3) + '" y="' + zeroLabelY.toFixed(2) +
        '" text-anchor="end">达标线 0 分</text>'
    );

    const firstIndex = N > 1 ? Math.max(0, Math.floor(view.start * fullSpan) - 1) : 0;
    const lastIndex = N > 1 ? Math.min(N - 1, Math.ceil(view.end * fullSpan) + 1) : 0;
    const points = [];
    for (let i = firstIndex; i <= lastIndex; i += 1) {
      points.push(xAt(i + 1).toFixed(2) + ',' + yAt(values[i]).toFixed(2));
    }
    parts.push('<g clip-path="url(#chartPlotClip)">');
    if (N > 1) {
      parts.push(
        '<path class="chart-area" d="M' + xAt(firstIndex + 1).toFixed(2) + ',' + bottom.toFixed(2) + ' L' +
          points.join(' L') + ' L' + xAt(lastIndex + 1).toFixed(2) + ',' + bottom.toFixed(2) + ' Z"/>'
      );
      parts.push('<path class="chart-line" d="M' + points.join(' L') + '"/>');
      if (scoreEventsNew.length <= 220) {
        for (let i = 0; i < scoreEventsNew.length; i += 1) {
          const event = scoreEventsNew[i];
          const xx = xAt(event.roll);
          if (xx < margin.left - 4 || xx > margin.left + plotW + 4) {
            continue;
          }
          parts.push(
            '<circle class="chart-dot chart-score-dot" cx="' + xx.toFixed(2) + '" cy="' +
              yAt(event.score).toFixed(2) + '" r="2.9"/>'
          );
        }
      }
    } else {
      parts.push(
        '<circle class="chart-dot chart-score-dot" cx="' + xAt(1).toFixed(2) + '" cy="' + yAt(values[0]).toFixed(2) +
          '" r="4"/>'
      );
    }
    if (state.activeRoll && state.activeRoll >= 1 && state.activeRoll <= N) {
      const xx = xAt(state.activeRoll).toFixed(2);
      const yy = yAt(values[state.activeRoll - 1]).toFixed(2);
      parts.push(
        '<line class="chart-active-line" x1="' + xx + '" x2="' + xx + '" y1="' + margin.top + '" y2="' +
          bottom.toFixed(2) + '"/>'
      );
      parts.push('<circle class="chart-active-dot" cx="' + xx + '" cy="' + yy + '" r="4.3"/>');
    }
    parts.push('</g>');

    const xTicks = chartXTickRolls(N);
    for (let i = 0; i < xTicks.length; i += 1) {
      const n = xTicks[i];
      let anchor = 'middle';
      if (N > 1 && i === 0) anchor = 'start';
      if (N > 1 && i === xTicks.length - 1) anchor = 'end';
      parts.push(
        '<text class="chart-tick" x="' + xAt(n).toFixed(2) + '" y="' + (H - 9) +
          '" text-anchor="' + anchor + '">' + formatInt(n) + '</text>'
      );
    }

    parts.push('</g>');
    parts.push(
      '<line id="chartHoverLine" class="chart-hover-line" x1="0" y1="0" x2="0" y2="0" hidden/>' +
        '<circle id="chartHoverDot" class="chart-hover-dot" cx="0" cy="0" r="4.3" hidden/>'
    );
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('width', String(W));
    svg.setAttribute('height', String(H));
    const scoreRuleDescription = state.analysisMode === 'fourH'
      ? '四珠横路加减分只用四格排列的 4 条横路逐行判断，每行从左到右：独立且左右都是单数的 2 连红双数 +1 分；恰好 3 连红双数由后续单数确认记 0 分；连续 4 个及以上红双数在第 4 个红出现时立即 −2 分，同一段不重复扣分。'
      : state.analysisMode === 'sixH'
        ? '六珠横路加减分只用六格排列的 6 条横路逐行判断，每行从左到右：独立且左右都是单数的 2 连红双数 +1 分；恰好 3 连红双数由后续单数确认记 0 分；连续 4 个及以上红双数在第 4 个红出现时立即 −2 分，同一段不重复扣分。'
        : state.analysisMode === 'four3'
          ? '四珠路专用3固定双数（红色）=1、单数（蓝色）=0；完整四格列中 1101、1100、0110 加 1 分，1110、1111、0111 减 1 分，其余不加不减。'
          : state.analysisMode === 'four2'
            ? '四珠路专用2固定双数（红色）=1、单数（蓝色）=0；完整四格列中 1100 加 2 分，1101、1110 加 0 分并计入出现+0分次数，1111 减 2 分，其余不加不减。'
            : state.analysisMode === 'four'
              ? '四珠路专用按四格排列的每一列判定，每列第 4 个结果出现时结算：1101、0010 加 2 分；0111、1000、0100、1011 加 1 分；1110、0001、0011、1100 记 0 分；0101、1010、0110、1001 减 1 分；1111、0000 减 2 分。'
              : state.analysisMode === 'score3'
                ? '恰好连续 3 次双数且前后都是单数，在后面的单数处 +1 分；连续双数到第 4 次立即 −1 分，同一段不重复扣分。'
                : state.analysisMode === 'score2'
                  ? '连续 2 次双数需前后都是单数，在随后单数处 +1 分；连续双数到第 3 次立即 −1 分，同一段不重复扣分。'
                  : '连续 2 次双数在随后单数处 +1 分，连续 3 次双数记 0 分，连续双数到第 4 次立即 −2 分。';
    svg.setAttribute(
      'aria-label',
      '累计总分轨迹图，横轴为投掷次数 1 到 ' + formatInt(N) + '，纵轴为累计总分；达标线为 ' +
        Core.SCORE_TARGET + ' 分。' + scoreRuleDescription + '移动指针查看每次总分，点击轨迹可回看当时排列。'
    );
    svg.innerHTML = parts.join('');
    state.chartWidth = Math.round(wrapWidth);
    state.chartGeom = {
      width: W,
      height: H,
      left: margin.left,
      top: margin.top,
      plotW: plotW,
      plotH: plotH,
      yMin: yMin,
      yMax: yMax,
      N: N,
      viewStart: view.start,
      viewEnd: view.end
    };
  }

  function chartIndexFromEvent(event) {
    const geom = state.chartGeom;
    if (!geom || !hasData()) {
      return null;
    }
    const rect = els.rateChart.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      return null;
    }
    const x = ((event.clientX - rect.left) / rect.width) * geom.width;
    const y = ((event.clientY - rect.top) / rect.height) * geom.height;
    if (
      x < geom.left - 10 ||
      x > geom.left + geom.plotW + 10 ||
      y < geom.top - 12 ||
      y > geom.top + geom.plotH + 12
    ) {
      return null;
    }
    let index;
    if (geom.N <= 1) {
      index = 1;
    } else {
      const clampedX = Math.max(geom.left, Math.min(geom.left + geom.plotW, x));
      const fraction = (clampedX - geom.left) / geom.plotW;
      const t = geom.viewStart + fraction * (geom.viewEnd - geom.viewStart);
      index = Math.round(t * (geom.N - 1)) + 1;
    }
    return Math.max(1, Math.min(geom.N, index));
  }

  function showChartHover(roll) {
    if (isScoreAnalysis(state.analysisMode)) {
      showScoreChartHover(roll);
      return;
    }
    const geom = state.chartGeom;
    if (!geom || !hasData()) {
      return;
    }
    const n = Math.max(1, Math.min(geom.N, roll));
    const wins = state.series.wins[n];
    const rate = state.series.rates[n - 1];
    const x = chartXFromGeom(geom, n);
    const y = geom.top + ((geom.yMax - rate) / (geom.yMax - geom.yMin)) * geom.plotH;
    const hoverLine = els.rateChart.querySelector('#chartHoverLine');
    const hoverDot = els.rateChart.querySelector('#chartHoverDot');
    if (hoverLine) {
      hoverLine.setAttribute('x1', x.toFixed(2));
      hoverLine.setAttribute('x2', x.toFixed(2));
      hoverLine.setAttribute('y1', String(geom.top));
      hoverLine.setAttribute('y2', (geom.top + geom.plotH).toFixed(2));
      hoverLine.removeAttribute('hidden');
    }
    if (hoverDot) {
      hoverDot.setAttribute('cx', x.toFixed(2));
      hoverDot.setAttribute('cy', y.toFixed(2));
      hoverDot.removeAttribute('hidden');
    }
    state.chartHoverRoll = n;

    const qualified = Core.qualifies(wins, n, state.targetBp);
    const side = state.targetSide;
    const tagClasses = 'tt-tag' + (side === Core.RESULT.EVEN ? ' tt-tag--even' : '') + (qualified ? '' : ' tt-tag--below');
    els.chartTooltip.innerHTML =
      '<div class="tt-title"><span>第 ' + formatInt(n) + ' 次</span><span>' + formatPercent(rate) + '</span></div>' +
      '<div class="tt-row"><span>' + sideLabel() + '累计</span><b>' + formatInt(wins) + ' / ' + formatInt(n) + '</b></div>' +
      '<div class="tt-row"><span>' + otherSideLabel() + '累计</span><b>' + formatInt(n - wins) + ' / ' + formatInt(n) + '</b></div>' +
      '<span class="' + tagClasses + '">' + (qualified ? '已达标' : '未达标') + '</span>';
    els.chartTooltip.hidden = false;
    els.chartTooltip.classList.remove('is-below');

    const svgRect = els.rateChart.getBoundingClientRect();
    const wrapRect = els.chartWrap.getBoundingClientRect();
    const cssX = (x / geom.width) * svgRect.width + (svgRect.left - wrapRect.left);
    const cssY = (y / geom.height) * svgRect.height + (svgRect.top - wrapRect.top);
    const tipWidth = els.chartTooltip.offsetWidth;
    const tipHeight = els.chartTooltip.offsetHeight;
    const wrapW = els.chartWrap.clientWidth;
    const clampedLeft = Math.max(tipWidth / 2 + 4, Math.min(wrapW - tipWidth / 2 - 4, cssX));
    const below = cssY - tipHeight - 16 < 0;
    els.chartTooltip.style.left = clampedLeft.toFixed(1) + 'px';
    els.chartTooltip.style.top = cssY.toFixed(1) + 'px';
    els.chartTooltip.classList.toggle('is-below', below);
  }

  function showScoreChartHover(roll) {
    const geom = state.chartGeom;
    const scoreSeries = activeScoreSeries();
    if (!geom || !hasData() || !scoreSeries) {
      return;
    }
    const n = Math.max(1, Math.min(geom.N, roll));
    const value = scoreSeries.scores[n - 1];
    const delta = scoreSeries.deltas[n - 1] || 0;
    const x = chartXFromGeom(geom, n);
    const y = geom.top + ((geom.yMax - value) / (geom.yMax - geom.yMin)) * geom.plotH;
    const hoverLine = els.rateChart.querySelector('#chartHoverLine');
    const hoverDot = els.rateChart.querySelector('#chartHoverDot');
    if (hoverLine) {
      hoverLine.setAttribute('x1', x.toFixed(2));
      hoverLine.setAttribute('x2', x.toFixed(2));
      hoverLine.setAttribute('y1', String(geom.top));
      hoverLine.setAttribute('y2', (geom.top + geom.plotH).toFixed(2));
      hoverLine.removeAttribute('hidden');
    }
    if (hoverDot) {
      hoverDot.setAttribute('cx', x.toFixed(2));
      hoverDot.setAttribute('cy', y.toFixed(2));
      hoverDot.removeAttribute('hidden');
    }
    state.chartHoverRoll = n;

    const qualified = value >= Core.SCORE_TARGET;
    let deltaText = delta === 0 ? '不加减' : formatSignedScore(delta);
    if (state.analysisMode === 'four2' && delta === 0 && scoreSeries.outcomes) {
      if (n % 4 !== 0) {
        deltaText = '本列未结算';
      } else {
        const outcome = scoreSeries.outcomes[n - 1];
        if (outcome === Core.FOUR_TWO_OUTCOMES.PLUS_ZERO) {
          deltaText = '加0分';
        } else if (outcome === Core.FOUR_TWO_OUTCOMES.NEUTRAL) {
          deltaText = '不加不减';
        }
      }
    } else if (state.analysisMode === 'four3' && delta === 0) {
      deltaText = n % 4 === 0 ? '不加不减' : '本列未结算';
    }
    els.chartTooltip.innerHTML =
      '<div class="tt-title"><span>第 ' + formatInt(n) + ' 次</span><span>累计总分</span></div>' +
      '<div class="tt-row"><span>当前总分</span><b>' + formatSignedScore(value) + '</b></div>' +
      '<div class="tt-row"><span>本次结算</span><b>' + deltaText + '</b></div>' +
      '<div class="tt-row"><span>达标线</span><b>0 分</b></div>' +
      '<span class="tt-tag tt-tag--score' + (qualified ? '' : ' tt-tag--below') + '">' +
        (qualified ? '已达标' : '未达标') + '</span>';
    els.chartTooltip.hidden = false;
    els.chartTooltip.classList.remove('is-below');

    const svgRect = els.rateChart.getBoundingClientRect();
    const wrapRect = els.chartWrap.getBoundingClientRect();
    const cssX = (x / geom.width) * svgRect.width + (svgRect.left - wrapRect.left);
    const cssY = (y / geom.height) * svgRect.height + (svgRect.top - wrapRect.top);
    const tipWidth = els.chartTooltip.offsetWidth;
    const tipHeight = els.chartTooltip.offsetHeight;
    const wrapW = els.chartWrap.clientWidth;
    const clampedLeft = Math.max(tipWidth / 2 + 4, Math.min(wrapW - tipWidth / 2 - 4, cssX));
    const below = cssY - tipHeight - 16 < 0;
    els.chartTooltip.style.left = clampedLeft.toFixed(1) + 'px';
    els.chartTooltip.style.top = cssY.toFixed(1) + 'px';
    els.chartTooltip.classList.toggle('is-below', below);
  }

  // ── full/partial render orchestration ───────────────────────────────────

  function renderFull() {
    resetChartView();
    if (hasData()) {
      state.summary = Core.computeSummary(state.rolls);
      rebuildSeries();
    } else {
      state.summary = null;
      state.series = null;
      state.scoreSeries = null;
      state.scoreSeries2 = null;
      state.scoreSeries3 = null;
      state.fourScoreSeries = null;
      state.four2ScoreSeries = null;
      state.four3ScoreSeries = null;
      state.fourHScoreSeries = null;
      state.sixHScoreSeries = null;
      state.eventsAll = [];
      state.eventsNew = [];
      state.scoreEventsAll = [];
      state.scoreEventsNew = [];
      state.scoreEventsAll2 = [];
      state.scoreEventsNew2 = [];
      state.scoreEventsAll3 = [];
      state.scoreEventsNew3 = [];
      state.fourScoreEventsAll = [];
      state.fourScoreEventsNew = [];
      state.four2ScoreEventsAll = [];
      state.four2ScoreEventsNew = [];
      state.four3ScoreEventsAll = [];
      state.four3ScoreEventsNew = [];
      state.fourHScoreEventsAll = [];
      state.fourHScoreEventsNew = [];
      state.sixHScoreEventsAll = [];
      state.sixHScoreEventsNew = [];
    }
    renderHeader();
    renderStats();
    renderResultGrids();
    syncAnalysisTexts();
    if (hasData()) {
      renderChart();
      renderMoments();
    } else {
      hideChartHover();
    }
    window.requestAnimationFrame(function () {
      updateScrollButtons();
    });
  }

  function refreshAnalysis(options) {
    const rebuild = Boolean(options && options.rebuildSeries);
    if (rebuild) {
      rebuildSeries();
    } else {
      recomputeEvents();
    }
    syncAnalysisTexts();
    if (hasData()) {
      renderChart();
      renderMoments();
    }
  }

  // ── horizontal scroll controls + drag to pan ────────────────────────────

  function updateScrollButtons() {
    for (let i = 0; i < els.scrollButtons.length; i += 1) {
      const button = els.scrollButtons[i];
      const scroller = byId(button.dataset.scrollTarget);
      if (!scroller) {
        continue;
      }
      const max = scroller.scrollWidth - scroller.clientWidth;
      if (max <= 1) {
        button.disabled = true;
        continue;
      }
      button.disabled = button.dataset.direction === '-1' ? scroller.scrollLeft <= 1 : scroller.scrollLeft >= max - 1;
    }
  }

  function scheduleScrollButtonsUpdate() {
    if (scrollButtonsFrame) {
      return;
    }
    scrollButtonsFrame = window.requestAnimationFrame(function () {
      scrollButtonsFrame = 0;
      updateScrollButtons();
      updateSnapshotJumpButtons();
      updateHistoryScrollButtons();
    });
  }

  function bindDragScroll(element, onDragMoved) {
    let dragging = false;
    let pointerId = null;
    let startX = 0;
    let startLeft = 0;
    let moved = false;

    element.addEventListener('pointerdown', function (event) {
      if (event.pointerType !== 'mouse' || event.button !== 0) {
        return;
      }
      if (element.scrollWidth <= element.clientWidth + 1) {
        return;
      }
      const rect = element.getBoundingClientRect();
      if (event.clientY - rect.top > element.clientHeight) {
        return; // Let the native horizontal scrollbar handle its own drag.
      }
      dragging = true;
      pointerId = event.pointerId;
      startX = event.clientX;
      startLeft = element.scrollLeft;
      moved = false;
      element.classList.add('is-dragging');
      try {
        element.setPointerCapture(pointerId);
      } catch (error) {
        // Pointer capture is a nice-to-have; dragging still works without it.
      }
    });

    element.addEventListener('pointermove', function (event) {
      if (!dragging || event.pointerId !== pointerId) {
        return;
      }
      const dx = event.clientX - startX;
      if (Math.abs(dx) > 3) {
        moved = true;
      }
      if (moved) {
        element.scrollLeft = startLeft - dx;
      }
    });

    function stopDrag(event) {
      if (!dragging) {
        return;
      }
      if (event && event.pointerId != null && pointerId != null && event.pointerId !== pointerId) {
        return;
      }
      dragging = false;
      element.classList.remove('is-dragging');
      if (pointerId != null) {
        try {
          element.releasePointerCapture(pointerId);
        } catch (error) {
          // Already released.
        }
      }
      pointerId = null;
      if (moved && typeof onDragMoved === 'function') {
        onDragMoved(element);
      }
    }

    element.addEventListener('pointerup', stopDrag);
    element.addEventListener('pointercancel', stopDrag);
    element.addEventListener('lostpointercapture', stopDrag);
    element.addEventListener('scroll', scheduleScrollButtonsUpdate, { passive: true });
  }

  // ── snapshot dialog ─────────────────────────────────────────────────────

  const DIALOG_RETURN_FOCUS = new WeakMap();

  function syncDialogClass() {
    document.documentElement.classList.toggle('has-dialog', Boolean(document.querySelector('dialog[open]')));
  }

  function dialogIsOpen(dialog) {
    return NATIVE_DIALOG ? Boolean(dialog.open) : dialog.hasAttribute('open');
  }

  function openDialog(dialog) {
    if (NATIVE_DIALOG) {
      if (!dialog.open) {
        dialog.showModal();
      }
      return;
    }
    if (dialog.hasAttribute('open')) {
      return;
    }
    DIALOG_RETURN_FOCUS.set(dialog, document.activeElement);
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('open', '');
    dialog.classList.add('is-fallback-open');
    const focusTarget = dialog.querySelector('[autofocus], button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
    if (focusTarget) {
      window.setTimeout(function () {
        try {
          focusTarget.focus({ preventScroll: true });
        } catch (error) {
          try { focusTarget.focus(); } catch (ignored) {}
        }
      }, 0);
    }
  }

  function closeDialog(dialog) {
    if (NATIVE_DIALOG) {
      if (dialog.open) {
        dialog.close();
      }
      return;
    }
    if (!dialog.hasAttribute('open')) {
      return;
    }
    dialog.removeAttribute('open');
    dialog.classList.remove('is-fallback-open');
    syncDialogClass();
    const previous = DIALOG_RETURN_FOCUS.get(dialog);
    DIALOG_RETURN_FOCUS.delete(dialog);
    if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
      try {
        previous.focus({ preventScroll: true });
      } catch (error) {
        try { previous.focus(); } catch (ignored) {}
      }
    }
    dialog.dispatchEvent(new Event('close'));
  }

  function updateSnapshotJumpButtons() {
    if (!els.snapshotViewport) {
      return;
    }
    const viewport = els.snapshotViewport;
    const max = viewport.scrollWidth - viewport.clientWidth;
    const noOverflow = max <= 2;
    els.snapStartBtn.disabled = noOverflow || viewport.scrollLeft <= 2;
    els.snapEndBtn.disabled = noOverflow || viewport.scrollLeft >= max - 2;
  }

  function scrollSnapshotTo(position) {
    const viewport = els.snapshotViewport;
    const behavior = REDUCED_MOTION.matches ? 'auto' : 'smooth';
    viewport.scrollTo({ left: position === 'start' ? 0 : viewport.scrollWidth, behavior: behavior });
  }

  function renderSnapshot() {
    const n = state.snapshotRoll;
    if (!n || !hasData()) {
      return;
    }
    const roll = Math.max(1, Math.min(state.rolls.length, n));
    state.snapshotRoll = roll;
    const isScore = isScoreAnalysis(state.snapshotMode);
    const isScoreTwo = state.snapshotMode === 'score2';
    const isScoreThree = state.snapshotMode === 'score3';
    const isFour = state.snapshotMode === 'four';
    const isFour2 = state.snapshotMode === 'four2';
    const isFour3 = state.snapshotMode === 'four3';
    const isFourH = state.snapshotMode === 'fourH';
    const isSixH = state.snapshotMode === 'sixH';
    const scoreSeries = isScore ? scoreSeriesFor(state.snapshotMode) : state.scoreSeries;
    const summary = Core.computeSummary(state.rolls, roll);
    const side = state.targetSide;
    const wins = side === Core.RESULT.ODD ? summary.odd : summary.even;
    const rate = (wins / roll) * 100;
    const score = isScore && scoreSeries ? scoreSeries.scores[roll - 1] : 0;
    const qualified = isScore
      ? score >= Core.SCORE_TARGET
      : Core.qualifies(wins, roll, state.targetBp);
    const label = sideLabel();
    const target = targetText();

    els.snapshotDialog.dataset.side = String(side);
    els.snapshotDialog.dataset.analysis = state.snapshotMode;
    els.snapshotTitle.textContent = '第 ' + formatInt(roll) + ' 次时';
    if (isScore) {
      els.snapshotSubtitle.textContent = qualified
        ? '这次投掷后，累计总分为 ' + formatSignedScore(score) + '，达到 ≥ 0 分的达标线。'
        : '这是轨迹上的一次普通投掷：当前累计总分为 ' + formatSignedScore(score) + '，尚未达到 ≥ 0 分的达标线。';
      els.snapshotRateLabel.textContent = '累计总分';
      els.snapshotRate.textContent = formatSignedScore(score);
      els.snapshotTarget.textContent = '达标线 ≥ 0 分';
      els.snapshotDisclaimer.textContent = isFourH
        ? '四珠横路加减分只按四格排列的 4 条横路逐行判断：左右都是单数的 2 连红双数 +1，恰好 3 连由后续单数确认记 0 分，连续 ≥4 个红双数的第 4 个立即 −2。'
        : isSixH
          ? '六珠横路加减分只按六格排列的 6 条横路逐行判断：左右都是单数的 2 连红双数 +1，恰好 3 连由后续单数确认记 0 分，连续 ≥4 个红双数的第 4 个立即 −2。'
          : isFour3
            ? '四珠路专用3在每个完整四格列的第 4 个结果出现时结算；不加不减的列不改变累计总分，也不计次数。'
            : isFour2
              ? '四珠路专用2在每个完整四格列的第 4 个结果出现时结算；加0分与不加不减都不改变累计总分。'
              : isFour
                ? '四珠路专用在每个完整四格列的第 4 个结果出现时结算，达标不代表之后会持续达标。'
                : isScoreThree
                  ? '累计总分在孤立 3 连双数被随后单数确认时 +1，或在连续双数到达第 4 次时立即 −1；达标不代表之后会持续达标。'
                  : isScoreTwo
                    ? '累计总分在 +1 分结算或连续双数达到 3 次时变化，达标不代表之后会持续达标。'
                    : '累计总分在 +1 分结算或连续双数达到 4 次时变化，达标不代表之后会持续达标。';
    } else {
      els.snapshotSubtitle.textContent = qualified
        ? '这次投掷后，' + label + '累计胜率达到 ' + formatPercent(rate) + '%，满足 ≥ ' + target + '% 的目标。'
        : '这是轨迹上的一次普通投掷：' + label + '累计胜率为 ' + formatPercent(rate) + '%，尚未达到 ≥ ' +
            target + '% 的目标。';
      els.snapshotRateLabel.textContent = label + '累计胜率';
      els.snapshotRate.textContent = formatPercent(rate);
      els.snapshotTarget.textContent = '目标 ≥ ' + target + '%';
      els.snapshotDisclaimer.textContent = '累计胜率会随投掷波动，达标不代表之后会持续达标。';
    }
    els.snapshotStatus.textContent = qualified ? '已达标' : '未达标';
    els.snapshotStatus.classList.toggle('is-below', !qualified);
    els.snapshotRateBlock.dataset.qualified = String(qualified);
    els.snapshotTotal.innerHTML = formatInt(roll) + ' <small>次</small>';
    els.snapshotOdd.innerHTML = formatInt(summary.odd) + ' <small>次</small>';
    els.snapshotEven.innerHTML = formatInt(summary.even) + ' <small>次</small>';
    const hasPlusTwo = isFour || isFour2;
    const hasPlusOne = !isFour2;
    const hasZero = !isScoreTwo && !isScoreThree && !isFour3;
    const hasMinusOne = isScoreTwo || isScoreThree || isFour || isFour3;
    const hasMinusTwo = !isScoreTwo && !isScoreThree && !isFour3;
    const plusTwoCount = hasPlusTwo && scoreSeries ? scoreSeries.plusTwoCounts[roll - 1] || 0 : 0;
    const plusCount = hasPlusOne && scoreSeries
      ? ((isFour || isFour3) ? scoreSeries.plusOneCounts[roll - 1] || 0 : scoreSeries.plusCounts[roll - 1] || 0)
      : 0;
    const zeroCount = hasZero && scoreSeries
      ? (isFour2 ? scoreSeries.plusZeroCounts[roll - 1] || 0 : scoreSeries.zeroCounts[roll - 1] || 0)
      : 0;
    const minusOneCount = hasMinusOne && scoreSeries ? scoreSeries.minusOneCounts[roll - 1] || 0 : 0;
    const minusTwoCount = hasMinusTwo && scoreSeries
      ? ((isFour || isFour2) ? scoreSeries.minusTwoCounts[roll - 1] || 0 : scoreSeries.minusCounts[roll - 1] || 0)
      : 0;
    els.snapshotScoreStatsTitle.textContent = isFourH ? '加减分统计 · 四珠横路加减分' : isSixH ? '加减分统计 · 六珠横路加减分' : isFour3 ? '加减分统计 · 四珠路专用3' : isFour2 ? '加减分统计 · 四珠路专用2' : isFour ? '加减分统计 · 四珠路专用' : isScoreThree ? '加减分统计 · 分析三' : isScoreTwo ? '加减分统计 · 分析二' : '加减分统计 · 分析一';
    els.snapshotScoreStats.dataset.analysis = isFourH ? 'fourH' : isSixH ? 'sixH' : isFour3 ? 'four3' : isFour2 ? 'four2' : isFour ? 'four' : isScoreThree ? 'score3' : isScoreTwo ? 'score2' : 'score';
    els.snapshotPlusTwoStat.hidden = !(isFour || isFour2);
    els.snapshotPlusStat.hidden = isFour2;
    els.snapshotZeroStat.hidden = isScoreTwo || isScoreThree || isFour3;
    els.snapshotMinusOneStat.hidden = !(isScoreTwo || isScoreThree || isFour || isFour3);
    els.snapshotMinusTwoStat.hidden = isScoreTwo || isScoreThree || isFour3;
    els.snapshotZeroLabel.textContent = isFour2 ? '出现+0分次数' : '出现0分次数';
    els.snapshotPlusTwoCount.textContent = formatInt(plusTwoCount);
    els.snapshotPlusCount.textContent = formatInt(plusCount);
    els.snapshotZeroCount.textContent = formatInt(zeroCount);
    els.snapshotMinusOneCount.textContent = formatInt(minusOneCount);
    els.snapshotMinusCount.textContent = formatInt(minusTwoCount);

    const requestedRows = Number(state.snapshotRows);
    const lockedRows = isFour || isFour2 || isFour3 ? 4 : isFourH ? 4 : isSixH ? 6 : 0;
    const rows = lockedRows || (FORMAT_ROWS.indexOf(requestedRows) !== -1 ? requestedRows : 2);
    els.snapTab2.parentElement.hidden = Boolean(lockedRows);
    els.snapshotTabs.forEach(function (tab) {
      const active = Number(tab.dataset.rows) === rows;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    const activeTabId = 'snapTab' + rows;
    els.snapshotViewport.setAttribute('aria-labelledby', activeTabId);
    els.snapFocusNumber.textContent = formatInt(roll);

    const columns = Core.groupRolls(state.rolls, rows, roll);
    els.snapshotGrid.innerHTML = columnsToHTML(columns, roll);
    els.snapshotGrid.setAttribute(
      'aria-label',
      FORMAT_NAMES[rows] + '排列：前 ' + formatInt(roll) + ' 次结果，每列自上而下 ' + rows + ' 次，共 ' + formatInt(columns.length) +
        ' 列；其中单数 ' + formatInt(summary.odd) + ' 次，双数 ' + formatInt(summary.even) +
        ' 次；第 ' + formatInt(roll) + ' 次已用淡绿色标出。'
    );
    els.snapshotGridMeta.textContent = '每列 ' + rows + ' 次 · 自上而下 · ' + formatInt(columns.length) + ' 列';
    els.snapshotFootNote.textContent = '仅展示前 ' + formatInt(roll) + ' 次的排列，共 ' + formatInt(columns.length) +
      ' 列；不改变当前模拟。';

    els.snapshotViewport.scrollLeft = 0;
    els.snapStartBtn.disabled = true;
    els.snapEndBtn.disabled = true;
  }

  function positionSnapshotAtEnd() {
    els.snapshotViewport.scrollLeft = els.snapshotViewport.scrollWidth;
    updateSnapshotJumpButtons();
  }

  function openSnapshot(roll) {
    if (!hasData()) {
      return;
    }
    const n = Math.max(1, Math.min(state.rolls.length, Number(roll) || 1));
    state.activeRoll = n;
    state.snapshotMode = state.analysisMode;
    state.snapshotRoll = n;
    renderSnapshot();
    updateActiveChips();
    renderChart();
    openDialog(els.snapshotDialog);
    els.toast.classList.remove('is-visible');
    syncDialogClass();
    window.requestAnimationFrame(function () {
      positionSnapshotAtEnd();
    });
  }

  function selectSnapshotRows(rows) {
    if (state.snapshotMode === 'four' || state.snapshotMode === 'four2' || state.snapshotMode === 'four3' || state.snapshotMode === 'fourH' || state.snapshotMode === 'sixH') {
      return;
    }
    const requestedRows = Number(rows);
    const normalized = FORMAT_ROWS.indexOf(requestedRows) !== -1 ? requestedRows : 2;
    if (state.snapshotRows === normalized) {
      return;
    }
    state.snapshotRows = normalized;
    renderSnapshot();
    window.requestAnimationFrame(function () {
      positionSnapshotAtEnd();
    });
  }

  function openAbout() {
    if (!dialogIsOpen(els.aboutDialog)) {
      openDialog(els.aboutDialog);
      els.toast.classList.remove('is-visible');
      syncDialogClass();
    }
  }

  // ── settings sheet: appearance, mirrored values, export folder ──────────

  function openHandleDb() {
    if (handleDbPromise) {
      return handleDbPromise;
    }
    handleDbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      let request;
      try {
        request = window.indexedDB.open(HANDLE_DB_NAME, 1);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = function () {
        const db = request.result;
        if (!db.objectStoreNames.contains(HANDLE_STORE)) {
          db.createObjectStore(HANDLE_STORE);
        }
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error || new Error('IndexedDB unavailable'));
      };
      request.onblocked = function () {
        reject(new Error('IndexedDB blocked'));
      };
    });
    handleDbPromise.catch(function () {
      handleDbPromise = null;
    });
    return handleDbPromise;
  }

  function loadExportDirectoryHandle() {
    if (typeof window.showDirectoryPicker !== 'function') {
      updateExportDirectoryUI();
      return Promise.resolve();
    }
    return openHandleDb()
      .then(function (db) {
        return new Promise(function (resolve) {
          try {
            const tx = db.transaction(HANDLE_STORE, 'readonly');
            const request = tx.objectStore(HANDLE_STORE).get(EXPORT_DIR_KEY);
            request.onsuccess = function () {
              const handle = request.result;
              if (handle && typeof handle.getFileHandle === 'function') {
                exportDirectoryHandle = handle;
              }
              resolve();
            };
            request.onerror = function () {
              resolve();
            };
          } catch (error) {
            resolve();
          }
        });
      })
      .catch(function () {})
      .then(function () {
        updateExportDirectoryUI();
      });
  }

  function persistExportDirectoryHandle(handle) {
    return openHandleDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(HANDLE_STORE, 'readwrite');
          const store = tx.objectStore(HANDLE_STORE);
          if (handle) {
            store.put(handle, EXPORT_DIR_KEY);
          } else {
            store.delete(EXPORT_DIR_KEY);
          }
          tx.oncomplete = function () {
            resolve();
          };
          tx.onerror = function () {
            reject(tx.error || new Error('Unable to save export folder'));
          };
          tx.onabort = function () {
            reject(tx.error || new Error('Unable to save export folder'));
          };
        });
      })
      .catch(function () {
        // Some browsers cannot persist directory handles. The current session
        // still remembers the chosen folder, so exporting keeps working.
      });
  }

  function updateExportDirectoryUI() {
    if (!els.pickExportDirBtn) {
      return;
    }
    const supported = typeof window.showDirectoryPicker === 'function';
    const selected = exportDirectoryHandle;
    els.exportFolderName.textContent = selected ? selected.name : '默认下载文件夹';
    els.exportFolderDisplay.classList.toggle('is-custom', Boolean(selected));
    els.clearExportDirBtn.hidden = !selected;
    els.pickExportDirBtn.disabled = !supported || exportDirPickBusy;
    els.pickExportDirBtn.textContent = exportDirPickBusy
      ? '正在选择…'
      : selected
        ? '更改文件夹…'
        : '选择文件夹…';
    els.pickExportDirBtn.title = supported
      ? '打开系统文件夹选择器'
      : '当前浏览器不支持选择文件夹，将使用默认下载位置';
    els.exportPathDescription.textContent = !supported
      ? '当前浏览器不支持自定义导出文件夹，将使用默认下载位置。'
      : selected
        ? '之后导出的 CSV 会直接写入「' + selected.name + '」文件夹。如需写入授权，系统会再次确认。'
        : '默认使用浏览器的下载文件夹。选择一个文件夹后，之后导出会直接保存到那里。';
  }

  async function pickExportDirectory() {
    if (typeof window.showDirectoryPicker !== 'function' || exportDirPickBusy) {
      return;
    }
    exportDirPickBusy = true;
    updateExportDirectoryUI();
    try {
      const options = { id: 'dice-lab-export', mode: 'readwrite' };
      if (exportDirectoryHandle) {
        options.startIn = exportDirectoryHandle;
      }
      const handle = await window.showDirectoryPicker(options);
      if (handle) {
        exportDirectoryHandle = handle;
        await persistExportDirectoryHandle(handle);
        updateExportDirectoryUI();
        showToast('CSV 导出位置已设为「' + handle.name + '」');
        announce('CSV 导出位置已设置为 ' + handle.name + '。');
      }
    } catch (error) {
      if (!error || error.name !== 'AbortError') {
        showToast('无法选择导出文件夹：' + (error && error.message ? error.message : '未知错误'));
      }
    } finally {
      exportDirPickBusy = false;
      updateExportDirectoryUI();
    }
  }

  async function clearExportDirectory(showMessage) {
    exportDirectoryHandle = null;
    await persistExportDirectoryHandle(null);
    updateExportDirectoryUI();
    if (showMessage !== false) {
      showToast('CSV 导出位置已恢复为默认下载文件夹');
      announce('CSV 导出位置已恢复为默认下载文件夹。');
    }
  }

  function syncSettingsControls(force) {
    if (!els.settingsCount) {
      return;
    }
    const active = document.activeElement;
    if (force || active !== els.settingsCount) {
      els.settingsCount.value = formatInt(state.count);
      els.settingsCountField.classList.remove('is-invalid');
      els.settingsCount.setAttribute('aria-invalid', 'false');
      els.settingsCountError.hidden = true;
      els.settingsCountError.textContent = '';
    }
    if (force || active !== els.settingsTarget) {
      els.settingsTarget.value = targetText();
      els.settingsTargetField.classList.remove('is-invalid');
      els.settingsTarget.setAttribute('aria-invalid', 'false');
      els.settingsTargetError.hidden = true;
      els.settingsTargetError.textContent = '';
    }
    els.settingsSideButtons.forEach(function (button) {
      const activeButton = Number(button.dataset.settingsSide) === state.targetSide;
      button.classList.toggle('is-active', activeButton);
      button.setAttribute('aria-pressed', String(activeButton));
    });
    els.settingsModeButtons.forEach(function (button) {
      const activeButton = button.dataset.settingsMode === state.mode;
      button.classList.toggle('is-active', activeButton);
      button.setAttribute('aria-pressed', String(activeButton));
    });
    syncThemeButtons();
    updateExportDirectoryUI();
  }

  function showSettingsCountResult(result) {
    els.settingsCountField.classList.toggle('is-invalid', !result.ok);
    els.settingsCount.setAttribute('aria-invalid', String(!result.ok));
    els.settingsCountError.hidden = result.ok;
    els.settingsCountError.textContent = result.ok ? '' : result.error;
  }

  function showSettingsTargetResult(result) {
    els.settingsTargetField.classList.toggle('is-invalid', !result.ok);
    els.settingsTarget.setAttribute('aria-invalid', String(!result.ok));
    els.settingsTargetError.hidden = result.ok;
    els.settingsTargetError.textContent = result.ok ? '' : result.error;
  }

  function openSettings() {
    if (!dialogIsOpen(els.settingsDialog)) {
      syncSettingsControls(true);
      openDialog(els.settingsDialog);
      els.toast.classList.remove('is-visible');
      syncDialogClass();
    }
  }

  function closeSettings() {
    if (dialogIsOpen(els.settingsDialog)) {
      closeDialog(els.settingsDialog);
    }
  }

  async function resetAllSettings() {
    state.theme = 'system';
    applyTheme();
    state.targetSide = Core.RESULT.ODD;
    state.targetBp = 5500;
    state.mode = 'all';
    state.activeRoll = null;
    state.count = 1000;
    els.rollCountInput.value = formatInt(1000);
    validateCountInput({ showError: true });
    els.targetInput.value = '55.00';
    validateTargetInput({ showError: true });
    refreshAnalysis({ rebuildSeries: true });
    syncSelectionUI();
    saveSettings();
    await clearExportDirectory(false);
    syncSettingsControls(true);
    showToast('已恢复默认设置');
    announce('已恢复默认设置。');
  }

  // ── export CSV ──────────────────────────────────────────────────────────

  function buildCsvPayload(rolls, runNo) {
    const side = state.targetSide;
    const label = sideLabel();
    const scoreSeries = Core.buildScoreSeries(rolls);
    const scoreSeries2 = Core.buildScoreSeriesTwo(rolls);
    const scoreSeries3 = Core.buildScoreSeriesThree(rolls);
    const fourScoreSeries = Core.buildFourScoreSeries(rolls);
    const fourTwoScoreSeries = Core.buildFourTwoScoreSeries(rolls);
    const fourThreeScoreSeries = Core.buildFourThreeScoreSeries(rolls);
    const fourHScoreSeries = Core.buildFourHorizontalScoreSeries(rolls);
    const sixHScoreSeries = Core.buildSixHorizontalScoreSeries(rolls);
    const header = [
      '序号',
      '结果',
      '单数累计次数',
      '双数累计次数',
      '单数累计胜率(%)',
      '双数累计胜率(%)',
      '是否达到' + label + targetText() + '%目标',
      '本次结算分',
      '当前总分',
      '当前总分是否大于等于0',
      '出现+1分次数',
      '出现0分次数',
      '出现-2分次数',
      '分析二本次结算分',
      '分析二当前总分',
      '分析二当前总分是否大于等于0',
      '分析二出现+1分次数',
      '分析二出现-1分次数',
      '四珠路本次结算分',
      '四珠路当前总分',
      '四珠路当前总分是否大于等于0',
      '四珠路出现+2分次数',
      '四珠路出现+1分次数',
      '四珠路出现0分次数',
      '四珠路出现-1分次数',
      '四珠路出现-2分次数',
      '四珠路2本次结算分',
      '四珠路2当前总分',
      '四珠路2当前总分是否大于等于0',
      '四珠路2出现+2分次数',
      '四珠路2出现+0分次数',
      '四珠路2出现-2分次数',
      '四珠路3本次结算分',
      '四珠路3当前总分',
      '四珠路3当前总分是否大于等于0',
      '四珠路3出现+1分次数',
      '四珠路3出现-1分次数',
      '分析三本次结算分',
      '分析三当前总分',
      '分析三当前总分是否大于等于0',
      '分析三出现+1分次数',
      '分析三出现-1分次数',
      '四珠横路本次结算分',
      '四珠横路当前总分',
      '四珠横路当前总分是否大于等于0',
      '四珠横路出现+1分次数',
      '四珠横路出现0分次数',
      '四珠横路出现-2分次数',
      '六珠横路本次结算分',
      '六珠横路当前总分',
      '六珠横路当前总分是否大于等于0',
      '六珠横路出现+1分次数',
      '六珠横路出现0分次数',
      '六珠横路出现-2分次数'
    ];
    const lines = [header.join(',')];
    let oddCount = 0;
    for (let i = 0; i < rolls.length; i += 1) {
      const total = i + 1;
      const oddRoll = rolls[i] === Core.RESULT.ODD;
      if (oddRoll) {
        oddCount += 1;
      }
      const evenCount = total - oddCount;
      const wins = side === Core.RESULT.ODD ? oddCount : evenCount;
      const qualifies = Core.qualifies(wins, total, state.targetBp) ? '是' : '否';
      const currentScore = scoreSeries.scores[i];
      const scoreQualified = currentScore >= Core.SCORE_TARGET ? '是' : '否';
      const currentScore2 = scoreSeries2.scores[i];
      const scoreQualified2 = currentScore2 >= Core.SCORE_TARGET ? '是' : '否';
      const currentScore3 = scoreSeries3.scores[i];
      const scoreQualified3 = currentScore3 >= Core.SCORE_TARGET ? '是' : '否';
      const currentFourScore = fourScoreSeries.scores[i];
      const fourScoreQualified = currentFourScore >= Core.SCORE_TARGET ? '是' : '否';
      const currentFourTwoScore = fourTwoScoreSeries.scores[i];
      const fourTwoScoreQualified = currentFourTwoScore >= Core.SCORE_TARGET ? '是' : '否';
      const currentFourThreeScore = fourThreeScoreSeries.scores[i];
      const fourThreeScoreQualified = currentFourThreeScore >= Core.SCORE_TARGET ? '是' : '否';
      const currentFourHScore = fourHScoreSeries.scores[i];
      const fourHScoreQualified = currentFourHScore >= Core.SCORE_TARGET ? '是' : '否';
      const currentSixHScore = sixHScoreSeries.scores[i];
      const sixHScoreQualified = currentSixHScore >= Core.SCORE_TARGET ? '是' : '否';
      lines.push(
        [
          total,
          oddRoll ? '单数' : '双数',
          oddCount,
          evenCount,
          ((oddCount / total) * 100).toFixed(2),
          ((evenCount / total) * 100).toFixed(2),
          qualifies,
          scoreSeries.deltas[i],
          currentScore,
          scoreQualified,
          scoreSeries.plusCounts[i],
          scoreSeries.zeroCounts[i],
          scoreSeries.minusCounts[i],
          scoreSeries2.deltas[i],
          currentScore2,
          scoreQualified2,
          scoreSeries2.plusCounts[i],
          scoreSeries2.minusOneCounts[i],
          fourScoreSeries.deltas[i],
          currentFourScore,
          fourScoreQualified,
          fourScoreSeries.plusTwoCounts[i],
          fourScoreSeries.plusOneCounts[i],
          fourScoreSeries.zeroCounts[i],
          fourScoreSeries.minusOneCounts[i],
          fourScoreSeries.minusTwoCounts[i],
          fourTwoScoreSeries.deltas[i],
          currentFourTwoScore,
          fourTwoScoreQualified,
          fourTwoScoreSeries.plusTwoCounts[i],
          fourTwoScoreSeries.plusZeroCounts[i],
          fourTwoScoreSeries.minusTwoCounts[i],
          fourThreeScoreSeries.deltas[i],
          currentFourThreeScore,
          fourThreeScoreQualified,
          fourThreeScoreSeries.plusOneCounts[i],
          fourThreeScoreSeries.minusOneCounts[i],
          scoreSeries3.deltas[i],
          currentScore3,
          scoreQualified3,
          scoreSeries3.plusCounts[i],
          scoreSeries3.minusOneCounts[i],
          fourHScoreSeries.deltas[i],
          currentFourHScore,
          fourHScoreQualified,
          fourHScoreSeries.plusCounts[i],
          fourHScoreSeries.zeroCounts[i],
          fourHScoreSeries.minusCounts[i],
          sixHScoreSeries.deltas[i],
          currentSixHScore,
          sixHScoreQualified,
          sixHScoreSeries.plusCounts[i],
          sixHScoreSeries.zeroCounts[i],
          sixHScoreSeries.minusCounts[i]
        ].join(',')
      );
    }
    return {
      csv: '\uFEFF' + lines.join('\r\n'),
      filename: runNo > 0
        ? '骰子实验室_第' + pad2(runNo) + '组_' + rolls.length + '次_逐次明细.csv'
        : '骰子实验室_' + rolls.length + '次_逐次明细.csv',
      rowCount: rolls.length
    };
  }

  function triggerDefaultDownload(payload, message) {
    const blob = new Blob([payload.csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = payload.filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1500);
    showToast(message || 'CSV 明细已导出');
    announce('已导出 ' + payload.rowCount + ' 条逐次明细。');
  }

  async function ensureDirectoryWritePermission(handle) {
    let permission = 'granted';
    if (typeof handle.queryPermission === 'function') {
      permission = await handle.queryPermission({ mode: 'readwrite' });
    }
    if (permission === 'granted') {
      return true;
    }
    if (permission === 'prompt' && typeof handle.requestPermission === 'function') {
      permission = await handle.requestPermission({ mode: 'readwrite' });
    }
    return permission === 'granted';
  }

  async function saveCsvPayload(payload, fallbackMessage) {
    if (exportDirectoryHandle) {
      try {
        const allowed = await ensureDirectoryWritePermission(exportDirectoryHandle);
        if (allowed) {
          const fileHandle = await exportDirectoryHandle.getFileHandle(payload.filename, { create: true });
          const writable = await fileHandle.createWritable();
          await writable.write(new Blob([payload.csv], { type: 'text/csv;charset=utf-8' }));
          await writable.close();
          showToast('CSV 已导出到「' + exportDirectoryHandle.name + '」');
          announce('已导出 ' + payload.rowCount + ' 条逐次明细到所选文件夹。');
          return;
        }
        fallbackMessage = '未获得所选文件夹的写入权限，已改用默认下载位置';
      } catch (error) {
        fallbackMessage = '无法写入所选文件夹，已改用默认下载位置';
      }
    }

    triggerDefaultDownload(payload, fallbackMessage);
  }

  async function exportCsv() {
    if (!hasData()) {
      return;
    }
    const payload = buildCsvPayload(state.rolls, state.runNumber);
    await saveCsvPayload(payload, 'CSV 明细已导出');
  }

  async function exportHistoryCsv(id) {
    let record = null;
    for (let i = 0; i < simulationHistory.length; i += 1) {
      if (simulationHistory[i].id === id) {
        record = simulationHistory[i];
        break;
      }
    }
    if (!record) {
      return;
    }
    const rolls = state.currentHistoryId === id && hasData()
      ? state.rolls
      : unpackRolls(record.sequence);
    const payload = buildCsvPayload(rolls, record.runNo);
    await saveCsvPayload(payload, '已导出第 ' + pad2(record.runNo) + ' 组 CSV 明细');
  }

  // ── events ──────────────────────────────────────────────────────────────

  function bindEvents() {
    els.rollCountInput.addEventListener('input', function () {
      const digits = els.rollCountInput.value.replace(/\D/g, '').slice(0, 8);
      if (els.rollCountInput.value !== digits) {
        els.rollCountInput.value = digits;
      }
      validateCountInput({ showError: true });
    });
    els.rollCountInput.addEventListener('focus', function () {
      els.rollCountInput.value = els.rollCountInput.value.replace(/,/g, '');
      window.requestAnimationFrame(function () {
        if (document.activeElement === els.rollCountInput) {
          els.rollCountInput.select();
        }
      });
    });
    els.rollCountInput.addEventListener('blur', function () {
      const result = validateCountInput({ showError: true });
      if (result.ok) {
        els.rollCountInput.value = formatInt(result.value);
      }
    });
    els.rollCountInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        els.simulateBtn.click();
      } else if (event.key === 'Escape') {
        els.rollCountInput.value = formatInt(state.count);
        validateCountInput({ showError: true });
        els.rollCountInput.blur();
      }
    });

    els.presetButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        const count = Number(button.dataset.count);
        els.rollCountInput.value = formatInt(count);
        state.count = count;
        validateCountInput({ showError: true });
        saveSettings();
      });
    });

    els.simulateBtn.addEventListener('click', function () {
      runSimulation();
    });
    els.resetBtn.addEventListener('click', resetSimulation);
    els.exportBtn.addEventListener('click', exportCsv);
    els.historyPrevBtn.addEventListener('click', function () {
      els.historyList.scrollBy({
        left: -Math.max(280, els.historyList.clientWidth * 0.72),
        behavior: REDUCED_MOTION.matches ? 'auto' : 'smooth'
      });
    });
    els.historyNextBtn.addEventListener('click', function () {
      els.historyList.scrollBy({
        left: Math.max(280, els.historyList.clientWidth * 0.72),
        behavior: REDUCED_MOTION.matches ? 'auto' : 'smooth'
      });
    });
    els.historyList.addEventListener('scroll', scheduleScrollButtonsUpdate, { passive: true });
    els.historyList.addEventListener('click', function (event) {
      const exportButton = event.target.closest('[data-history-export]');
      if (exportButton) {
        exportHistoryCsv(exportButton.dataset.historyExport);
        return;
      }
      const openButton = event.target.closest('[data-history-open]');
      if (openButton) {
        loadHistoryRecord(openButton.dataset.historyOpen);
      }
    });
    els.aboutBtn.addEventListener('click', openAbout);
    els.randomInfoBtn.addEventListener('click', openAbout);

    els.analysisTabButtons.forEach(function (button, index) {
      button.addEventListener('click', function () {
        setAnalysisMode(button.dataset.analysisTab);
      });
      button.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
          return;
        }
        event.preventDefault();
        const offset = event.key === 'ArrowRight' ? 1 : -1;
        const nextIndex = (index + offset + els.analysisTabButtons.length) % els.analysisTabButtons.length;
        const nextButton = els.analysisTabButtons[nextIndex];
        nextButton.focus();
        setAnalysisMode(nextButton.dataset.analysisTab);
      });
    });

    els.targetInput.addEventListener('input', function () {
      const cleaned = els.targetInput.value.replace(/[^\d.]/g, '').slice(0, 6);
      if (els.targetInput.value !== cleaned) {
        els.targetInput.value = cleaned;
      }
      const result = validateTargetInput({ showError: true });
      if (result.ok) {
        state.targetBp = result.basisPoints;
        state.activeRoll = null;
        refreshAnalysis();
        saveSettings();
      }
    });
    els.targetInput.addEventListener('blur', function () {
      const result = validateTargetInput({ showError: true });
      if (result.ok) {
        els.targetInput.value = (result.basisPoints / 100).toFixed(2);
        state.targetBp = result.basisPoints;
        state.activeRoll = null;
        refreshAnalysis();
        saveSettings();
      }
    });
    els.targetInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        els.targetInput.blur();
      } else if (event.key === 'Escape') {
        els.targetInput.value = targetText();
        validateTargetInput({ showError: true });
        els.targetInput.blur();
      }
    });

    els.sideButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        const side = Number(button.dataset.side);
        if (side === state.targetSide) {
          return;
        }
        state.targetSide = side;
        state.activeRoll = null;
        refreshAnalysis({ rebuildSeries: true });
        syncSelectionUI();
        saveSettings();
      });
    });

    els.modeButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        const mode = button.dataset.mode;
        if (mode === state.mode) {
          return;
        }
        state.mode = mode;
        state.activeRoll = null;
        refreshAnalysis();
        syncSelectionUI();
        saveSettings();
      });
    });

    els.momentsList.addEventListener('click', function (event) {
      const chip = event.target.closest('.moment-chip');
      if (!chip) {
        return;
      }
      openSnapshot(Number(chip.dataset.roll));
    });

    els.scrollButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        const scroller = byId(button.dataset.scrollTarget);
        if (!scroller) {
          return;
        }
        const direction = Number(button.dataset.direction);
        const amount = Math.max(220, scroller.clientWidth * 0.82);
        scroller.scrollBy({
          left: direction * amount,
          behavior: REDUCED_MOTION.matches ? 'auto' : 'smooth'
        });
      });
    });

    bindDragScroll(els.gridScroll2, scheduleScrollButtonsUpdate);
    bindDragScroll(els.gridScroll3, scheduleScrollButtonsUpdate);
    bindDragScroll(els.gridScroll4, scheduleScrollButtonsUpdate);
    bindDragScroll(els.gridScroll6, scheduleScrollButtonsUpdate);
    bindDragScroll(els.gridScroll7, scheduleScrollButtonsUpdate);
    bindDragScroll(els.snapshotViewport, updateSnapshotJumpButtons);

    els.snapshotClose.addEventListener('click', function () {
      closeDialog(els.snapshotDialog);
    });
    els.snapshotCloseBtn.addEventListener('click', function () {
      closeDialog(els.snapshotDialog);
    });
    els.snapshotDialog.addEventListener('click', function (event) {
      if (event.target === els.snapshotDialog) {
        closeDialog(els.snapshotDialog);
      }
    });
    els.snapshotDialog.addEventListener('close', syncDialogClass);

    els.snapshotTabs.forEach(function (tab, index) {
      tab.addEventListener('click', function () {
        selectSnapshotRows(Number(tab.dataset.rows));
      });
      tab.addEventListener('keydown', function (event) {
        let targetIndex = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          targetIndex = (index + 1) % els.snapshotTabs.length;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          targetIndex = (index + els.snapshotTabs.length - 1) % els.snapshotTabs.length;
        } else if (event.key === 'Home') {
          targetIndex = 0;
        } else if (event.key === 'End') {
          targetIndex = els.snapshotTabs.length - 1;
        }
        if (targetIndex === null) {
          return;
        }
        event.preventDefault();
        const targetTab = els.snapshotTabs[targetIndex];
        selectSnapshotRows(Number(targetTab.dataset.rows));
        targetTab.focus();
      });
    });

    els.snapStartBtn.addEventListener('click', function () {
      scrollSnapshotTo('start');
    });
    els.snapEndBtn.addEventListener('click', function () {
      scrollSnapshotTo('end');
    });
    els.snapshotViewport.addEventListener('scroll', scheduleScrollButtonsUpdate, { passive: true });

    els.aboutClose.addEventListener('click', function () {
      closeDialog(els.aboutDialog);
    });
    els.aboutCloseBtn.addEventListener('click', function () {
      closeDialog(els.aboutDialog);
    });
    els.aboutDialog.addEventListener('click', function (event) {
      if (event.target === els.aboutDialog) {
        closeDialog(els.aboutDialog);
      }
    });
    els.aboutDialog.addEventListener('close', syncDialogClass);

    els.settingsBtn.addEventListener('click', openSettings);
    els.settingsClose.addEventListener('click', closeSettings);
    els.settingsDoneBtn.addEventListener('click', closeSettings);
    els.settingsDialog.addEventListener('click', function (event) {
      if (event.target === els.settingsDialog) {
        closeSettings();
      }
    });
    els.settingsDialog.addEventListener('close', syncDialogClass);

    if (!NATIVE_DIALOG) {
      document.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape') {
          return;
        }
        const dialogs = [els.aboutDialog, els.settingsDialog, els.snapshotDialog];
        for (let i = 0; i < dialogs.length; i += 1) {
          if (dialogIsOpen(dialogs[i])) {
            event.preventDefault();
            closeDialog(dialogs[i]);
            break;
          }
        }
      });
    }

    els.themeButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        setTheme(button.dataset.themeChoice);
      });
    });

    els.settingsCount.addEventListener('focus', function () {
      els.settingsCount.value = els.settingsCount.value.replace(/,/g, '');
      window.requestAnimationFrame(function () {
        if (document.activeElement === els.settingsCount) {
          els.settingsCount.select();
        }
      });
    });
    els.settingsCount.addEventListener('input', function () {
      const digits = els.settingsCount.value.replace(/\D/g, '').slice(0, 8);
      if (els.settingsCount.value !== digits) {
        els.settingsCount.value = digits;
      }
      els.rollCountInput.value = digits;
      const result = validateCountInput({ showError: true });
      showSettingsCountResult(result);
    });

    els.settingsTarget.addEventListener('input', function () {
      const cleaned = els.settingsTarget.value.replace(/[^\d.]/g, '').slice(0, 6);
      if (els.settingsTarget.value !== cleaned) {
        els.settingsTarget.value = cleaned;
      }
      els.targetInput.value = cleaned;
      els.targetInput.dispatchEvent(new Event('input', { bubbles: true }));
      showSettingsTargetResult(Core.parseTargetPercent(cleaned));
    });
    els.settingsTarget.addEventListener('blur', function () {
      const result = Core.parseTargetPercent(els.settingsTarget.value);
      if (result.ok) {
        els.settingsTarget.value = (result.basisPoints / 100).toFixed(2);
        els.targetInput.value = els.settingsTarget.value;
        els.targetInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      showSettingsTargetResult(result);
    });

    els.settingsSideButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        const side = Number(button.dataset.settingsSide);
        if (side === state.targetSide) {
          return;
        }
        state.targetSide = side;
        state.activeRoll = null;
        refreshAnalysis({ rebuildSeries: true });
        syncSelectionUI();
        saveSettings();
      });
    });

    els.settingsModeButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        const mode = button.dataset.settingsMode;
        if (mode === state.mode) {
          return;
        }
        state.mode = mode;
        state.activeRoll = null;
        refreshAnalysis();
        syncSelectionUI();
        saveSettings();
      });
    });

    els.pickExportDirBtn.addEventListener('click', pickExportDirectory);
    els.clearExportDirBtn.addEventListener('click', function () {
      clearExportDirectory(true);
    });
    els.resetSettingsBtn.addEventListener('click', function () {
      resetAllSettings();
    });

    if (typeof COLOR_SCHEME_QUERY.addEventListener === 'function') {
      COLOR_SCHEME_QUERY.addEventListener('change', function () {
        if (state.theme === 'system') {
          applyTheme();
        }
      });
    }

    els.chartZoomIn.addEventListener('click', function () {
      setChartZoom(chartZoom() * 1.6);
    });
    els.chartZoomOut.addEventListener('click', function () {
      setChartZoom(chartZoom() / 1.6);
    });
    els.chartZoomReset.addEventListener('click', function () {
      resetChartView();
      scheduleChartViewRender();
    });
    els.chartZoomRange.addEventListener('input', function () {
      setChartZoom(Number(els.chartZoomRange.value));
    });

    function startChartPinch() {
      const points = Array.from(chartPointers.values()).slice(0, 2);
      if (points.length < 2 || !state.chartGeom) {
        chartPinch = null;
        return;
      }
      const midX = (points[0].x + points[1].x) / 2;
      const anchorT = chartRollFromClientX(midX, state.chartView);
      chartPinch = {
        startView: { start: state.chartView.start, end: state.chartView.end },
        startDist: Math.max(1, Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)),
        anchorT: anchorT == null ? 0.5 : anchorT
      };
    }

    function endChartPointer(event) {
      const drag = chartDrag && chartDrag.pointerId === event.pointerId ? chartDrag : null;
      const wasMoved = Boolean((drag && drag.moved) || chartPinch);
      chartPointers.delete(event.pointerId);
      try {
        els.rateChart.releasePointerCapture(event.pointerId);
      } catch (error) {
        // The pointer may already be released by the browser.
      }
      if (chartPointers.size >= 2) {
        startChartPinch();
        return;
      }
      if (chartPointers.size === 1) {
        chartPinch = null;
        chartDrag = null;
        chartSuppressClickUntil = Date.now() + 350;
        return;
      }
      if (wasMoved) {
        chartSuppressClickUntil = Date.now() + 350;
      }
      chartPinch = null;
      chartDrag = null;
    }

    els.rateChart.addEventListener('pointerdown', function (event) {
      if (!hasData() || (event.pointerType === 'mouse' && event.button !== 0)) {
        return;
      }
      try {
        els.rateChart.setPointerCapture(event.pointerId);
      } catch (error) {
        // Pointer capture is optional for mouse and simulated touch events.
      }
      chartPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (chartPointers.size === 1) {
        chartPinch = null;
        chartDrag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          viewStart: state.chartView.start,
          viewEnd: state.chartView.end,
          moved: false,
          ignored: false
        };
      } else if (chartPointers.size === 2) {
        if (chartDrag) {
          chartDrag.moved = true;
        }
        chartDrag = null;
        startChartPinch();
      }
    });

    els.rateChart.addEventListener('pointermove', function (event) {
      const point = chartPointers.get(event.pointerId);
      if (!point) {
        const n = chartIndexFromEvent(event);
        if (n == null) {
          hideChartHover();
        } else {
          showChartHover(n);
        }
        return;
      }
      point.x = event.clientX;
      point.y = event.clientY;
      if (chartPointers.size >= 2) {
        if (event.cancelable) {
          event.preventDefault();
        }
        if (!chartPinch) {
          startChartPinch();
        }
        const geom = state.chartGeom;
        if (!chartPinch || !geom || chartMaxZoom() <= 1) {
          return;
        }
        const points = Array.from(chartPointers.values()).slice(0, 2);
        const dist = Math.max(1, Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y));
        const midX = (points[0].x + points[1].x) / 2;
        const startSpan = chartPinch.startView.end - chartPinch.startView.start;
        const span = Math.max(1 / chartMaxZoom(), Math.min(1, startSpan * chartPinch.startDist / dist));
        const rect = els.rateChart.getBoundingClientRect();
        if (!rect.width) {
          return;
        }
        const svgX = (midX - rect.left) * (geom.width / rect.width);
        const fraction = Math.max(0, Math.min(1, (svgX - geom.left) / geom.plotW));
        let start = chartPinch.anchorT - fraction * span;
        start = Math.max(0, Math.min(1 - span, start));
        state.chartView = { start: start, end: start + span };
        chartSuppressClickUntil = Date.now() + 350;
        scheduleChartViewRender();
        return;
      }
      if (!chartDrag || chartDrag.pointerId !== event.pointerId) {
        return;
      }
      const dx = event.clientX - chartDrag.startX;
      const dy = event.clientY - chartDrag.startY;
      if (!chartDrag.moved && !chartDrag.ignored) {
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (absX > 6 && absX > absY * 1.1) {
          chartDrag.moved = true;
          hideChartHover();
        } else if (absY > 8 && absY > absX) {
          chartDrag.ignored = true;
          return;
        }
      }
      if (!chartDrag.moved || chartDrag.ignored) {
        return;
      }
      if (event.cancelable) {
        event.preventDefault();
      }
      chartSuppressClickUntil = Date.now() + 350;
      const geom = state.chartGeom;
      const span = chartDrag.viewEnd - chartDrag.viewStart;
      if (!geom || chartMaxZoom() <= 1 || span >= 0.99999) {
        return;
      }
      const rect = els.rateChart.getBoundingClientRect();
      if (!rect.width) {
        return;
      }
      const dxSvg = dx * (geom.width / rect.width);
      let start = chartDrag.viewStart - (dxSvg / geom.plotW) * span;
      start = Math.max(0, Math.min(1 - span, start));
      state.chartView = { start: start, end: start + span };
      scheduleChartViewRender();
    });
    els.rateChart.addEventListener('pointerleave', function () {
      if (chartPointers.size === 0) {
        hideChartHover();
      }
    });
    els.rateChart.addEventListener('pointerup', endChartPointer);
    els.rateChart.addEventListener('pointercancel', endChartPointer);
    els.rateChart.addEventListener('click', function (event) {
      if (Date.now() < chartSuppressClickUntil) {
        return;
      }
      const n = chartIndexFromEvent(event);
      if (n != null) {
        openSnapshot(n);
      }
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        if (document.querySelector('dialog[open]')) {
          return;
        }
        event.preventDefault();
        els.simulateBtn.click();
      }
    });

    window.addEventListener('resize', scheduleScrollButtonsUpdate, { passive: true });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(scheduleScrollButtonsUpdate).catch(function () {});
    }
  }

  function setupObservers() {
    const chartObserver = new ResizeObserver(function () {
      if (chartResizeFrame) {
        window.cancelAnimationFrame(chartResizeFrame);
      }
      chartResizeFrame = window.requestAnimationFrame(function () {
        chartResizeFrame = 0;
        if (!hasData()) {
          return;
        }
        const width = Math.round(els.chartWrap.clientWidth);
        if (width > 0 && width !== state.chartWidth) {
          renderChart();
        }
      });
    });
    chartObserver.observe(els.chartWrap);

    const gridObserver = new ResizeObserver(scheduleScrollButtonsUpdate);
    gridObserver.observe(els.gridScroll2);
    gridObserver.observe(els.gridScroll3);
    gridObserver.observe(els.gridScroll4);
    gridObserver.observe(els.gridScroll6);
    gridObserver.observe(els.gridScroll7);
    gridObserver.observe(els.historyList);
    gridObserver.observe(els.snapshotViewport);
  }

  // ── init ────────────────────────────────────────────────────────────────

  async function init() {
    if (IS_APP_MODE) {
      document.documentElement.classList.add('app-mode');
    }
    cacheElements();
    loadSettings();
    applyTheme();
    els.rollCountInput.value = formatInt(state.count);
    els.targetInput.value = (state.targetBp / 100).toFixed(2);
    validateCountInput({ showError: false });
    validateTargetInput({ showError: false });
    syncSelectionUI();
    bindEvents();
    setupObservers();
    syncDialogClass();
    updateScrollButtons();
    updateExportDirectoryUI();
    loadExportDirectoryHandle();

    await loadSimulationHistory();
    if (simulationHistory.length > 0) {
      // Resume the most recent saved run instead of spending a history slot on reload.
      loadHistoryRecord(simulationHistory[0].id, { initial: true });
    } else {
      // First launch (or empty storage): start with a fresh default simulation.
      await runSimulation({ initial: true });
    }
  }

  init();
})();
