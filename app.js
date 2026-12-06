(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const STORAGE_KEYS = {
    PRESETS: "fightRoundTimerPresets",
    ACTIVE_STATE: "fightRoundTimerActiveV31",
    HISTORY: "fightRoundTimerHistoryV31"
  };

  // デフォルトの定番メニュー（保存済みマイタイマーと合わせてワンタップ表示）
  const BUILTIN_QUICK_MENUS = [
    {
      id: "builtin-pro3x3",
      label: "基本 3分 × 3R",
      sub: "休憩1分 · 準備3秒",
      config: { roundMin: 3, roundSec: 0, restMin: 1, restSec: 0, rounds: 3, sets: 1, setRestSec: 60, autoRest: "on", prepSec: 3 }
    },
    {
      id: "builtin-ama2x3",
      label: "アマ試合 2分 × 3R",
      sub: "休憩1分 · 準備3秒",
      config: { roundMin: 2, roundSec: 0, restMin: 1, restSec: 0, rounds: 3, sets: 1, setRestSec: 60, autoRest: "on", prepSec: 3 }
    },
    {
      id: "builtin-spar3x5",
      label: "スパー 3分 × 5R",
      sub: "休憩1分 · 準備5秒",
      config: { roundMin: 3, roundSec: 0, restMin: 1, restSec: 0, rounds: 5, sets: 1, setRestSec: 60, autoRest: "on", prepSec: 5 }
    },
    {
      id: "builtin-tabata",
      label: "タバタ HIIT 20秒×8",
      sub: "休憩10秒 · 準備5秒",
      config: { roundMin: 0, roundSec: 20, restMin: 0, restSec: 10, rounds: 8, sets: 1, setRestSec: 60, autoRest: "on", prepSec: 5 }
    }
  ];

  function safe(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeJsonParse(raw, fallback) {
    if (!raw || typeof raw !== "string") return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed !== null && typeof parsed === "object" ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function clampInt(val, min, max, fallback) {
    const n = Number.parseInt(val, 10);
    if (Number.isNaN(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  // フェーズごとの背景色（端末内に保存）
  const DEFAULT_PHASE_COLORS = { workout: "#d7ff00", interval: "#00e5ff", prep: "#ffb000" };
  const PHASE_COLOR_KEY = "fightRoundTimerPhaseColorsV1";
  function validHexColor(value, fallback) {
    return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
  }
  function applyPhaseColors(colors, save = false) {
    const safeColors = {
      workout: validHexColor(colors?.workout, DEFAULT_PHASE_COLORS.workout),
      interval: validHexColor(colors?.interval, DEFAULT_PHASE_COLORS.interval),
      prep: validHexColor(colors?.prep, DEFAULT_PHASE_COLORS.prep)
    };
    const root = document.documentElement;
    root.style.setProperty("--neon-workout", safeColors.workout);
    root.style.setProperty("--neon-rest", safeColors.interval);
    root.style.setProperty("--neon-prep", safeColors.prep);
    if ($("workoutColor")) $("workoutColor").value = safeColors.workout;
    if ($("intervalColor")) $("intervalColor").value = safeColors.interval;
    if ($("prepColor")) $("prepColor").value = safeColors.prep;
    // Update the next-step footer immediately when a user changes phase colors.
    const nextPreview = $("nextPreview");
    if (nextPreview?.dataset?.nextPhase) updateNextPreviewTheme(nextPreview.dataset.nextPhase);
    if (save) {
      try { localStorage.setItem(PHASE_COLOR_KEY, JSON.stringify(safeColors)); } catch {}
      if ($("colorSettingsMsg")) $("colorSettingsMsg").textContent = "カラーを保存しました";
    }
  }
  function restorePhaseColors() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(PHASE_COLOR_KEY) || "null"); } catch {}
    applyPhaseColors(saved || DEFAULT_PHASE_COLORS);
  }

  // The "next set" footer uses the color of the NEXT phase, not the current one.
  // Use a readable foreground color even when the user chooses a dark custom color.
  function readableTextColor(backgroundColor) {
    const match = String(backgroundColor || "").trim().match(/^#([0-9a-f]{6})$/i);
    if (!match) return "#101114";
    const hex = match[1];
    const channels = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const linear = channels.map((c) => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    return luminance > 0.42 ? "#101114" : "#ffffff";
  }

  function updateNextPreviewTheme(phase) {
    const preview = $("nextPreview");
    if (!preview) return;
    if (phase === "finish") {
      preview.style.setProperty("--next-preview-bg", "#17191f");
      preview.style.setProperty("--next-preview-text", "#ffffff");
      return;
    }
    const rootStyles = getComputedStyle(document.documentElement);
    const colorVar = phase === "rest" ? "--neon-rest" : phase === "prep" ? "--neon-prep" : "--neon-workout";
    const fallback = phase === "rest" ? "#00e5ff" : phase === "prep" ? "#ffb000" : "#d7ff00";
    const color = rootStyles.getPropertyValue(colorVar).trim() || fallback;
    preview.style.setProperty("--next-preview-bg", color);
    preview.style.setProperty("--next-preview-text", readableTextColor(color));
  }

  function formatTime(secFloat) {
    const totalSec = Math.max(0, Math.ceil(secFloat));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  // =========================================================
  // 画面フラッシュ点滅（Timer Plus風視覚通知）
  // =========================================================
  let flashTimerId = null;
  const FLASH_SETTING_KEY = "fightRoundTimerScreenFlashV1";
  const GONG_WARNING_KEY = "fightRoundTimerGongWarningSecondsV1";

  function isScreenFlashEnabled() {
    try { return localStorage.getItem(FLASH_SETTING_KEY) !== "off"; }
    catch { return true; }
  }

  function getGongWarningSeconds() {
    const value = Number($("gongWarningSeconds")?.value);
    return Number.isFinite(value) ? Math.min(60, Math.max(1, Math.round(value))) : 10;
  }

  function updateGongWarningLabel() {
    const output = $("gongWarningValue");
    if (output) output.textContent = `${getGongWarningSeconds()}秒前`;
  }

  function restoreAudioVisualPreferences() {
    const flashToggle = $("screenFlashToggle");
    if (flashToggle) flashToggle.checked = isScreenFlashEnabled();
    let seconds = 10;
    try {
      const saved = Number(localStorage.getItem(GONG_WARNING_KEY));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 60) seconds = Math.round(saved);
    } catch {}
    if ($("gongWarningSeconds")) $("gongWarningSeconds").value = String(seconds);
    updateGongWarningLabel();
  }

  function triggerScreenFlash(times = 1) {
    if (!isScreenFlashEnabled()) return;
    const overlay = $("flashOverlay");
    if (!overlay) return;
    if (flashTimerId) {
      clearTimeout(flashTimerId);
      flashTimerId = null;
    }

    let count = 0;
    const pulse = () => {
      overlay.classList.add("is-flashing");
      flashTimerId = setTimeout(() => {
        overlay.classList.remove("is-flashing");
        count++;
        if (count < times) {
          flashTimerId = setTimeout(pulse, 130);
        }
      }, 140);
    };
    pulse();
  }

  // =========================================================
  // 音声 & ゴングエンジン
  // =========================================================
  let audioCtx = null;
  let lastSpokenKey = "";

  function ensureAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtx) {
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playGong(type = "gong", modeOverride = null) {
    const mode = modeOverride || $("gong")?.value || "classic";
    if (mode === "off") return;

    const ctx = ensureAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      const configuredDuration = 1.8;
      if (mode === "classic") {
        if (type === "warning") {
          const dur = 0.25;
          osc.type = "triangle";
          osc.frequency.setValueAtTime(740, now);
          gain.gain.setValueAtTime(0.35, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
          osc.start(now);
          osc.stop(now + dur + 0.02);
        } else {
          const dur = configuredDuration;
          osc.type = "sine";
          osc.frequency.setValueAtTime(type === "finish" ? 540 : 520, now);
          osc.frequency.exponentialRampToValueAtTime(92, now + dur * 0.96);
          gain.gain.setValueAtTime(type === "finish" ? 0.55 : 0.5, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
          osc.start(now);
          osc.stop(now + dur + 0.03);
        }
      } else {
        const freq = type === "warning" ? 1046 : type === "finish" ? 1318 : 880;
        const dur = type === "warning" ? 0.18 : configuredDuration;
        osc.type = "square";
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.24, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc.start(now);
        osc.stop(now + dur + 0.02);
      }
    } catch {
      // ignore
    }
  }

  function playRoundEndSound() {
    const mode = $("roundEndSound")?.value || "classic";
    if (mode === "off") return;
    if (mode === "double") {
      playGong("warning", "electronic");
      window.setTimeout(() => playGong("warning", "electronic"), 220);
      return;
    }
    playGong("gong", mode);
  }

  function speakText(text, uniqueKey) {
    if (($("voice")?.value || "on") !== "on") return;
    if (!("speechSynthesis" in window)) return;
    if (uniqueKey && uniqueKey === lastSpokenKey) return;
    lastSpokenKey = uniqueKey || "";

    try {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "ja-JP";
      utter.rate = 1.12;
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore
    }
  }

  // =========================================================
  // Screen Wake Lock API
  // =========================================================
  let wakeLockSentinel = null;

  function updateWakeBadge(isActive, supported = true) {
    const badge = $("wakeBadge");
    if (!badge) return;
    if (!supported) {
      badge.textContent = "スリープ抑制: 非対応";
      badge.classList.remove("active");
      return;
    }
    if (isActive) {
      badge.textContent = "スリープ抑制: ON";
      badge.classList.add("active");
    } else {
      badge.textContent = "スリープ抑制: 待機";
      badge.classList.remove("active");
    }
  }

  async function requestWakeLock() {
    if (!("wakeLock" in navigator)) {
      updateWakeBadge(false, false);
      return;
    }
    try {
      if (wakeLockSentinel) return;
      wakeLockSentinel = await navigator.wakeLock.request("screen");
      updateWakeBadge(true, true);
      wakeLockSentinel.addEventListener("release", () => {
        wakeLockSentinel = null;
        updateWakeBadge(false, true);
      });
    } catch {
      updateWakeBadge(false, true);
    }
  }

  async function releaseWakeLock() {
    if (!wakeLockSentinel) return;
    try {
      await wakeLockSentinel.release();
    } catch {
      // ignore
    } finally {
      wakeLockSentinel = null;
      updateWakeBadge(false, "wakeLock" in navigator);
    }
  }

  // =========================================================
  // 集中表示モード（スタートで設定欄を隠す／戻す）
  // =========================================================
  let forceShowSetupDuringRun = false;

  function updateFocusLayout() {
    const isActiveSession = timerState.status === "running" || timerState.status === "paused";
    const hideSetup = isActiveSession && !forceShowSetupDuringRun;
    const isPortraitTimerLayout = typeof window.matchMedia === "function"
      && window.matchMedia("(orientation: portrait) and (max-width: 1100px)").matches;

    // Portrait uses one shared layout for ready/running/paused.
    // Only setup-panel visibility changes; legacy focus CSS is not activated.
    document.body.classList.toggle("is-portrait-active", hideSetup && isPortraitTimerLayout);
    document.body.classList.toggle("is-focus-mode", hideSetup && !isPortraitTimerLayout);

    const toggleBtn = $("togglePanelsBtn");
    if (toggleBtn) {
      toggleBtn.classList.remove("hidden");
      toggleBtn.setAttribute("aria-label", document.body.classList.contains("portrait-settings-open") ? "設定を閉じる" : "設定を開く");
      toggleBtn.setAttribute("aria-expanded", document.body.classList.contains("portrait-settings-open") ? "true" : "false");
    }
  }

  if (typeof window.matchMedia === "function") {
    const portraitTimerQuery = window.matchMedia("(orientation: portrait) and (max-width: 1100px)");
    if (typeof portraitTimerQuery.addEventListener === "function") {
      portraitTimerQuery.addEventListener("change", updateFocusLayout);
    } else if (typeof portraitTimerQuery.addListener === "function") {
      portraitTimerQuery.addListener(updateFocusLayout);
    }
  }
  window.addEventListener("orientationchange", updateFocusLayout, { passive: true });

  // =========================================================
  // ワークアウト構成 & ビルダー管理
  // =========================================================
  let workoutPlan = {
    source: "quick",
    title: "基本トレーニング",
    sequence: []
  };

  let selectedQuickMenuId = "builtin-pro3x3";

  function readQuickSettings() {
    const roundMin = clampInt($("roundMin").value, 0, 99, 3);
    const roundSec = clampInt($("roundSec").value, 0, 59, 0);
    const restMin = clampInt($("restMin").value, 0, 99, 1);
    const restSec = clampInt($("restSec").value, 0, 59, 0);
    const rounds = clampInt($("rounds").value, 1, 99, 3);
    const sets = clampInt($("sets").value, 1, 99, 1);
    const setRestSec = clampInt($("setRestSec").value, 0, 600, 60);
    const autoRest = $("autoRest").value === "off" ? "off" : "on";
    const prepSec = clampInt($("prepSec").value, 0, 60, 0);

    $("roundMin").value = roundMin;
    $("roundSec").value = roundSec;
    $("restMin").value = restMin;
    $("restSec").value = restSec;
    $("rounds").value = rounds;
    $("sets").value = sets;
    $("setRestSec").value = setRestSec;

    return {
      roundMin,
      roundSec,
      restMin,
      restSec,
      rounds,
      sets,
      setRestSec,
      autoRest,
      prepSec,
      mode: $("mode").value === "up" ? "up" : "down",
      gong: ["classic", "electronic", "off"].includes($("gong").value) ? $("gong").value : "classic",
      roundEndSound: ["classic", "electronic", "double", "off"].includes($("roundEndSound").value) ? $("roundEndSound").value : "classic",
      voice: $("voice").value === "off" ? "off" : "on"
    };
  }

  function buildSequenceFromQuick(settings, customTitle = "") {
    const roundDur = Math.max(1, settings.roundMin * 60 + settings.roundSec);
    const restDur = settings.restMin * 60 + settings.restSec;
    const seq = [];

    if (settings.prepSec > 0) {
      seq.push({
        type: "prep",
        title: "準備カウント",
        durationSec: settings.prepSec,
        roundIndex: 1,
        totalRoundsInSet: settings.rounds,
        setIndex: 1,
        totalSets: settings.sets
      });
    }

    for (let s = 1; s <= settings.sets; s++) {
      for (let r = 1; r <= settings.rounds; r++) {
        seq.push({
          type: "round",
          title: `ラウンド ${r}`,
          durationSec: roundDur,
          roundIndex: r,
          totalRoundsInSet: settings.rounds,
          setIndex: s,
          totalSets: settings.sets
        });

        const isLastRoundOfSet = r === settings.rounds;
        const isLastSet = s === settings.sets;

        if (!isLastRoundOfSet && settings.autoRest === "on" && restDur > 0) {
          seq.push({
            type: "rest",
            title: "インターバル休憩",
            durationSec: restDur,
            roundIndex: r,
            totalRoundsInSet: settings.rounds,
            setIndex: s,
            totalSets: settings.sets
          });
        } else if (isLastRoundOfSet && !isLastSet && settings.setRestSec > 0) {
          seq.push({
            type: "rest",
            title: `セット間休憩 (SET ${s} 完了)`,
            durationSec: settings.setRestSec,
            roundIndex: r,
            totalRoundsInSet: settings.rounds,
            setIndex: s,
            totalSets: settings.sets
          });
        }
      }
    }

    return {
      source: "quick",
      title: customTitle || `${formatTime(roundDur)} × ${settings.rounds}R${settings.sets > 1 ? ` (${settings.sets}SET)` : ""}`,
      sequence: seq
    };
  }

  function readWorkoutFromBuilder() {
    const title = ($("workoutTitle")?.value || "").trim() || "カスタムメニュー";
    const sets = clampInt($("builderSets")?.value, 1, 99, 1);
    const setRestSec = clampInt($("builderSetRest")?.value, 0, 600, 60);
    const prepSec = clampInt($("prepSec")?.value, 0, 60, 0);

    const rows = Array.from(document.querySelectorAll("#builderList .step-item"));
    const rawSteps = rows.map((row, idx) => {
      const typeEl = row.querySelector(".step-type");
      const nameEl = row.querySelector(".step-name");
      const minEl = row.querySelector(".step-min");
      const secEl = row.querySelector(".step-sec");

      const type = typeEl && typeEl.value === "rest" ? "rest" : "round";
      const min = clampInt(minEl ? minEl.value : 0, 0, 99, type === "round" ? 3 : 1);
      const sec = clampInt(secEl ? secEl.value : 0, 0, 59, 0);
      const durationSec = Math.max(1, min * 60 + sec);
      const defaultName = type === "round" ? `ステップ ${idx + 1}` : "休憩";
      const name = (nameEl ? nameEl.value : "").trim() || defaultName;

      return { type, name, min, sec, durationSec };
    });

    if (rawSteps.length === 0) {
      rawSteps.push({ type: "round", name: "ラウンド 1", min: 3, sec: 0, durationSec: 180 });
    }

    const totalRoundSteps = Math.max(1, rawSteps.filter((st) => st.type === "round").length);
    const sequence = [];

    if (prepSec > 0) {
      sequence.push({
        type: "prep",
        title: "準備カウント",
        durationSec: prepSec,
        roundIndex: 1,
        totalRoundsInSet: totalRoundSteps,
        setIndex: 1,
        totalSets: sets
      });
    }

    for (let s = 1; s <= sets; s++) {
      let roundCounter = 0;
      rawSteps.forEach((st) => {
        if (st.type === "round") {
          roundCounter++;
        }
        sequence.push({
          type: st.type,
          title: st.name,
          durationSec: st.durationSec,
          roundIndex: Math.max(1, roundCounter),
          totalRoundsInSet: totalRoundSteps,
          setIndex: s,
          totalSets: sets
        });
      });

      if (s < sets && setRestSec > 0) {
        sequence.push({
          type: "rest",
          title: `セット間休憩 (SET ${s} 完了)`,
          durationSec: setRestSec,
          roundIndex: totalRoundSteps,
          totalRoundsInSet: totalRoundSteps,
          setIndex: s,
          totalSets: sets
        });
      }
    }

    return {
      source: "builder",
      title,
      sets,
      setRestSec,
      steps: rawSteps,
      sequence
    };
  }

  function createBuilderStepElement(step = { type: "round", name: "シャドーボクシング", min: 3, sec: 0 }) {
    const item = document.createElement("div");
    item.className = "step-item";
    item.dataset.type = step.type === "rest" ? "rest" : "round";

    const safeName = safe(step.name);
    const minVal = clampInt(step.min, 0, 99, 3);
    const secVal = clampInt(step.sec, 0, 59, 0);

    item.innerHTML = `
      <div class="step-fields">
        <select class="step-type" aria-label="種別">
          <option value="round" ${step.type === "round" ? "selected" : ""}>ROUND</option>
          <option value="rest" ${step.type === "rest" ? "selected" : ""}>REST</option>
        </select>
        <input type="text" class="step-name" maxlength="40" value="${safeName}" placeholder="種目名">
        <div class="step-time-wrap">
          <input type="number" class="step-min" min="0" max="99" value="${minVal}" aria-label="分"><span>分</span>
        </div>
        <div class="step-time-wrap">
          <input type="number" class="step-sec" min="0" max="59" value="${secVal}" aria-label="秒"><span>秒</span>
        </div>
      </div>
      <div class="step-actions">
        <button type="button" class="step-up" title="上へ移動">↑</button>
        <button type="button" class="step-down" title="下へ移動">↓</button>
        <button type="button" class="step-dup" title="複製">複製</button>
        <button type="button" class="step-del danger" title="削除">削除</button>
      </div>
    `;
    return item;
  }

  function renderBuilderSteps(steps) {
    const list = $("builderList");
    if (!list) return;
    list.innerHTML = "";
    steps.forEach((st) => {
      list.appendChild(createBuilderStepElement(st));
    });
  }

  function initDefaultBuilder() {
    renderBuilderSteps([
      { type: "round", name: "シャドーボクシング", min: 3, sec: 0 },
      { type: "rest", name: "インターバル休憩", min: 1, sec: 0 },
      { type: "round", name: "ミット打ち", min: 3, sec: 0 },
      { type: "rest", name: "インターバル休憩", min: 1, sec: 0 },
      { type: "round", name: "サンドバッグ連打", min: 3, sec: 0 }
    ]);
  }

  // =========================================================
  // 実経過時刻基準タイマーエンジン
  // =========================================================
  let pendingUpdateReload = false;

  const timerState = {
    status: "ready",
    stepIndex: 0,
    stepDurationMs: 180000,
    stepEndEpochMs: 0,
    pausedRemainingMs: 180000,
    totalElapsedRoundMs: 0,
    rafId: null
  };

  function flushPendingUpdateIfSafe() {
    if (pendingUpdateReload && timerState.status !== "running") {
      window.location.reload();
    }
  }

  function getCurrentStep() {
    return workoutPlan.sequence[timerState.stepIndex] || {
      type: "round",
      title: "ラウンド 1",
      durationSec: 180,
      roundIndex: 1,
      totalRoundsInSet: 1,
      setIndex: 1,
      totalSets: 1
    };
  }

  function getNextStep() {
    return workoutPlan.sequence[timerState.stepIndex + 1] || null;
  }

  function getRemainingMs(nowEpoch = Date.now()) {
    if (timerState.status === "running") {
      return Math.max(0, timerState.stepEndEpochMs - nowEpoch);
    }
    if (timerState.status === "finished") {
      return 0;
    }
    return Math.max(0, timerState.pausedRemainingMs);
  }

  function getTotalWorkoutRemainingSec(nowEpoch = Date.now()) {
    if (timerState.status === "finished") return 0;
    const currentRemSec = getRemainingMs(nowEpoch) / 1000;
    let futureSec = 0;
    for (let i = timerState.stepIndex + 1; i < workoutPlan.sequence.length; i++) {
      futureSec += workoutPlan.sequence[i].durationSec || 0;
    }
    return currentRemSec + futureSec;
  }

  function renderTimerUI(nowEpoch = Date.now()) {
    const step = getCurrentStep();
    const next = getNextStep();
    const remMs = getRemainingMs(nowEpoch);
    const durMs = Math.max(1000, timerState.stepDurationMs);
    const elapsedMs = Math.max(0, durMs - remMs);

    const displayMode = $("mode")?.value || "down";
    const shownSec = displayMode === "up" ? Math.floor(elapsedMs / 1000) : remMs / 1000;

    $("clock").textContent = formatTime(shownSec);
    $("stepTitle").textContent = step.title;
    // 次のステップだけを表示。休憩の文字は省いて簡潔にする。
    $("nextPreview").textContent = next
      ? next.title.replace(/休憩/g, "").trim()
      : "終了";
    $("nextPreview").dataset.nextPhase = next
      ? (next.type === "rest" ? "rest" : next.type === "prep" ? "prep" : "round")
      : "finish";
    updateNextPreviewTheme($("nextPreview").dataset.nextPhase);

    const remainingSetsNumber = $("remainingSetsNumber");
    if (remainingSetsNumber) {
      const remainingSets = timerState.status === "finished" ? 0 : Math.max(0, (step.totalSets || 1) - (step.setIndex || 1) + 1);
      remainingSetsNumber.textContent = String(remainingSets);
    }

    const totalRemBadge = $("totalRemainingBadge");
    if (totalRemBadge) {
      totalRemBadge.textContent = `全体残り ${formatTime(getTotalWorkoutRemainingSec(nowEpoch))}`;
    }

    const statusEl = $("status");
    const progressEl = $("progress");
    progressEl.classList.remove("is-rest", "is-prep");

    if (timerState.status === "finished") {
      statusEl.textContent = "終了";
      statusEl.dataset.phase = "finish";
      document.body.dataset.phase = "finish";
      progressEl.style.width = "0%";
    } else if (timerState.status === "paused") {
      statusEl.textContent = "一時停止";
      statusEl.dataset.phase = "paused";
      document.body.dataset.phase = "paused";
    } else if (timerState.status === "ready") {
      statusEl.textContent = "準備";
      statusEl.dataset.phase = "ready";
      document.body.dataset.phase = "ready";
    } else {
      const phaseLabel = step.type === "rest" ? "インターバル" : step.type === "prep" ? "準備" : "ワークアウト";
      statusEl.textContent = phaseLabel;
      statusEl.dataset.phase = step.type;
      document.body.dataset.phase = step.type;
    }

    if (step.type === "rest") progressEl.classList.add("is-rest");
    if (step.type === "prep") progressEl.classList.add("is-prep");

    if (timerState.status !== "finished") {
      const ratio = displayMode === "up"
        ? (elapsedMs / durMs) * 100
        : (remMs / durMs) * 100;
      const clamped = Math.max(0, Math.min(100, ratio));
      progressEl.style.width = `${clamped.toFixed(2)}%`;
      document.querySelector(".progress")?.setAttribute("aria-valuenow", String(Math.round(clamped)));
    }

    // 再生／一時停止は「running」のときだけ一時停止を表示する。
    // hidden属性も併用し、横画面用CSSのdisplay指定に負けないようにする。
    const isRunning = timerState.status === "running";
    const startButton = $("start");
    const pauseButton = $("pause");
    if (startButton && pauseButton) {
      startButton.hidden = isRunning;
      pauseButton.hidden = !isRunning;
      startButton.classList.toggle("is-hidden-control", isRunning);
      pauseButton.classList.toggle("is-hidden-control", !isRunning);
      startButton.setAttribute("aria-hidden", String(isRunning));
      pauseButton.setAttribute("aria-hidden", String(!isRunning));
      startButton.tabIndex = isRunning ? -1 : 0;
      pauseButton.tabIndex = isRunning ? 0 : -1;
      startButton.disabled = isRunning;
      pauseButton.disabled = !isRunning;
    }
    document.body.dataset.timerStatus = timerState.status;
    updateFocusLayout();
  }

  function loadStepAt(index, startEpochMs = null) {
    timerState.stepIndex = index;
    const step = getCurrentStep();
    timerState.stepDurationMs = step.durationSec * 1000;
    timerState.pausedRemainingMs = timerState.stepDurationMs;
    lastSpokenKey = "";

    if (startEpochMs !== null) {
      timerState.stepEndEpochMs = startEpochMs + timerState.stepDurationMs;
    }
  }

  function completeWorkout(nowEpoch = Date.now()) {
    timerState.status = "finished";
    timerState.pausedRemainingMs = 0;
    forceShowSetupDuringRun = false;
    stopTickLoop();
    releaseWakeLock();

    if (getCurrentStep().type === "round") playRoundEndSound();
    else playGong("finish");
    triggerScreenFlash(3);
    speakText("トレーニング終了", "workout-finish");
    saveHistoryRecord(nowEpoch);
    renderTimerUI(nowEpoch);
    flushPendingUpdateIfSafe();
  }

  function advanceStepsIfElapsed(nowEpoch = Date.now(), isBackgroundCatchup = false) {
    while (timerState.status === "running" && nowEpoch >= timerState.stepEndEpochMs) {
      const finishedStep = getCurrentStep();
      if (finishedStep.type === "round") {
        timerState.totalElapsedRoundMs += timerState.stepDurationMs;
      }

      const overflowMs = nowEpoch - timerState.stepEndEpochMs;
      const nextIdx = timerState.stepIndex + 1;

      if (nextIdx >= workoutPlan.sequence.length) {
        completeWorkout(nowEpoch);
        return;
      }

      const nextStepStartEpoch = nowEpoch - overflowMs;
      loadStepAt(nextIdx, nextStepStartEpoch);

      if (nowEpoch < timerState.stepEndEpochMs) {
        const nextStep = getCurrentStep();
        if (finishedStep.type === "round") playRoundEndSound();
        else playGong("gong");
        if (!isBackgroundCatchup) {
          triggerScreenFlash(2);
          if (nextStep.type === "rest") {
            speakText("休憩", `step-start-${nextIdx}`);
          } else if (nextStep.type === "round") {
            speakText(`ラウンド ${nextStep.roundIndex}`, `step-start-${nextIdx}`);
          }
        }
      }
    }
  }

  function handleCountdownCues(nowEpoch = Date.now()) {
    if (timerState.status !== "running") return;
    const remMs = timerState.stepEndEpochMs - nowEpoch;
    if (remMs <= 0) return;

    const remSecCeil = Math.ceil(remMs / 1000);
    const stepKeyPrefix = `s${timerState.stepIndex}`;

    const gongWarningSeconds = getGongWarningSeconds();
    if (remSecCeil === gongWarningSeconds && timerState.stepDurationMs > (gongWarningSeconds + 2) * 1000) {
      const key = `${stepKeyPrefix}-${gongWarningSeconds}`;
      if (lastSpokenKey !== key) {
        playGong("warning");
        triggerScreenFlash(1);
        speakText(`残り${gongWarningSeconds}秒`, key);
      }
    } else if (remSecCeil >= 1 && remSecCeil <= 3) {
      const key = `${stepKeyPrefix}-${remSecCeil}`;
      if (lastSpokenKey !== key) {
        triggerScreenFlash(1);
        speakText(String(remSecCeil), key);
      }
    } else if (remSecCeil >= 4 && remSecCeil <= 5) {
      const key = `${stepKeyPrefix}-${remSecCeil}`;
      speakText(String(remSecCeil), key);
    }
  }

  function tickLoop() {
    if (timerState.status !== "running") return;
    const nowEpoch = Date.now();
    advanceStepsIfElapsed(nowEpoch, false);
    if (timerState.status === "running") {
      handleCountdownCues(nowEpoch);
      renderTimerUI(nowEpoch);
      timerState.rafId = requestAnimationFrame(tickLoop);
    }
  }

  function stopTickLoop() {
    if (timerState.rafId !== null) {
      cancelAnimationFrame(timerState.rafId);
      timerState.rafId = null;
    }
  }

  function startTimer() {
    if (timerState.status === "running") return;
    ensureAudioContext();
    requestWakeLock();
    forceShowSetupDuringRun = false;

    const nowEpoch = Date.now();

    if (timerState.status === "finished" || timerState.pausedRemainingMs <= 0) {
      timerState.totalElapsedRoundMs = 0;
      loadStepAt(0, nowEpoch);
      playGong("gong");
      triggerScreenFlash(1);
      const firstStep = getCurrentStep();
      speakText(firstStep.type === "prep" ? "準備してください" : "スタート", "start-0");
    } else if (timerState.status === "ready") {
      timerState.totalElapsedRoundMs = 0;
      timerState.stepEndEpochMs = nowEpoch + timerState.pausedRemainingMs;
      playGong("gong");
      triggerScreenFlash(1);
      const firstStep = getCurrentStep();
      speakText(firstStep.type === "prep" ? "準備してください" : "スタート", "start-0");
    } else if (timerState.status === "paused") {
      timerState.stepEndEpochMs = nowEpoch + timerState.pausedRemainingMs;
    }

    timerState.status = "running";
    renderTimerUI(nowEpoch);
    stopTickLoop();
    timerState.rafId = requestAnimationFrame(tickLoop);
  }

  function pauseTimer() {
    if (timerState.status !== "running") return;
    const nowEpoch = Date.now();
    timerState.pausedRemainingMs = Math.max(0, timerState.stepEndEpochMs - nowEpoch);
    timerState.status = "paused";
    stopTickLoop();
    releaseWakeLock();
    renderTimerUI(nowEpoch);
    flushPendingUpdateIfSafe();
  }

  function resetTimer(keepPlan = true) {
    stopTickLoop();
    releaseWakeLock();
    forceShowSetupDuringRun = false;
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }

    if (!keepPlan) {
      const q = readQuickSettings();
      workoutPlan = buildSequenceFromQuick(q);
    }

    timerState.status = "ready";
    timerState.totalElapsedRoundMs = 0;
    loadStepAt(0, null);
    renderTimerUI();
    flushPendingUpdateIfSafe();
  }

  function extendTenSeconds() {
    if (timerState.status === "finished") return;
    const addMs = 10000;
    timerState.stepDurationMs += addMs;

    if (timerState.status === "running") {
      timerState.stepEndEpochMs += addMs;
    } else {
      timerState.pausedRemainingMs += addMs;
    }
    lastSpokenKey = "";
    renderTimerUI();
  }

  function skipCurrentStep() {
    if (timerState.status === "finished") return;
    const nowEpoch = Date.now();
    const current = getCurrentStep();

    if (current.type === "round") {
      const spent = Math.max(0, timerState.stepDurationMs - getRemainingMs(nowEpoch));
      timerState.totalElapsedRoundMs += spent;
    }

    const nextIdx = timerState.stepIndex + 1;
    if (nextIdx >= workoutPlan.sequence.length) {
      completeWorkout(nowEpoch);
      return;
    }

    if (timerState.status === "running") {
      loadStepAt(nextIdx, nowEpoch);
      playGong("gong");
      triggerScreenFlash(1);
    } else {
      loadStepAt(nextIdx, null);
    }
    renderTimerUI(nowEpoch);
  }

  function handleVisibilityRestore() {
    if (document.visibilityState === "visible") {
      if (timerState.status === "running") {
        requestWakeLock();
        const nowEpoch = Date.now();
        advanceStepsIfElapsed(nowEpoch, true);
        if (timerState.status === "running") {
          renderTimerUI(nowEpoch);
        }
      } else {
        flushPendingUpdateIfSafe();
      }
    }
  }

  // =========================================================
  // 定番メニュー・ワンタップ呼び出し & プリセット管理
  // =========================================================
  function getAllPresets() {
    return safeJsonParse(localStorage.getItem(STORAGE_KEYS.PRESETS), {});
  }

  function applyConfigObject(item, labelName = "", menuId = "") {
    if (!item || typeof item !== "object") return;

    $("roundMin").value = clampInt(item.roundMin, 0, 99, 3);
    $("roundSec").value = clampInt(item.roundSec, 0, 59, 0);
    $("restMin").value = clampInt(item.restMin, 0, 99, 1);
    $("restSec").value = clampInt(item.restSec, 0, 59, 0);
    $("rounds").value = clampInt(item.rounds, 1, 99, 3);
    $("sets").value = clampInt(item.sets, 1, 50, 1);
    $("setRestSec").value = clampInt(item.setRestSec, 0, 600, 60);
    $("autoRest").value = item.autoRest === "off" ? "off" : "on";
    if (item.mode) $("mode").value = item.mode === "up" ? "up" : "down";
    if (item.gong && ["classic", "electronic", "off"].includes(item.gong)) $("gong").value = item.gong;
    if (item.roundEndSound && ["classic", "electronic", "double", "off"].includes(item.roundEndSound)) $("roundEndSound").value = item.roundEndSound;
    if (item.voice) $("voice").value = item.voice === "off" ? "off" : "on";
    if (item.prepSec !== undefined) $("prepSec").value = clampInt(item.prepSec, 0, 60, 3);

    if (item.builder && Array.isArray(item.builder.steps) && item.builder.steps.length > 0) {
      $("workoutTitle").value = String(item.builder.title || labelName || "カスタムメニュー");
      $("builderSets").value = clampInt(item.builder.sets, 1, 50, 1);
      $("builderSetRest").value = clampInt(item.builder.setRestSec, 0, 600, 60);
      renderBuilderSteps(item.builder.steps);
    }

    selectedQuickMenuId = menuId;

    if (item.activeSource === "builder" && item.builder) {
      workoutPlan = readWorkoutFromBuilder();
      resetTimer(true);
    } else {
      const q = readQuickSettings();
      workoutPlan = buildSequenceFromQuick(q, labelName);
      resetTimer(true);
    }

    refreshCombinedTimeControls();
    saveActiveSettings();
    renderQuickLaunchBar();
  }

  function renderQuickLaunchBar() {
    const container = $("quickPresetsBar");
    if (!container) return;

    const saved = getAllPresets();
    const userChips = Object.keys(saved).map((name) => {
      const p = saved[name];
      const isBuilder = p && p.activeSource === "builder" && p.builder;
      const subText = isBuilder
        ? `カスタム · ${p.builder.steps.length}ステップ`
        : `${formatTime((clampInt(p.roundMin, 0, 99, 3) * 60) + clampInt(p.roundSec, 0, 59, 0))} × ${clampInt(p.rounds, 1, 99, 3)}R`;
      return {
        id: `user:${name}`,
        name,
        sub: subText,
        isUser: true
      };
    });

    const builtinChips = BUILTIN_QUICK_MENUS.map((b) => ({
      id: b.id,
      name: b.label,
      sub: b.sub,
      isUser: false
    }));

    const allChips = [...userChips, ...builtinChips];
    container.innerHTML = allChips.map((chip) => `
      <button type="button" class="quick-preset-chip ${selectedQuickMenuId === chip.id ? "is-active" : ""}" data-chip-id="${safe(chip.id)}">
        <strong>${chip.isUser ? "★ " : ""}${safe(chip.name)}</strong>
        <span>${safe(chip.sub)}</span>
      </button>
    `).join("");
  }

  function renderPresetOptions(selectedName = "") {
    const select = $("presetSelect");
    if (!select) return;
    const data = getAllPresets();
    const keys = Object.keys(data);

    select.innerHTML = `<option value="">保存済みマイタイマーを選択 (${keys.length}件)</option>` +
      keys.map((k) => `<option value="${safe(k)}" ${k === selectedName ? "selected" : ""}>${safe(k)}</option>`).join("");
    renderQuickLaunchBar();
  }

  function saveCurrentPreset() {
    const name = ($("presetName")?.value || "").trim();
    const msg = $("presetMsg");
    if (!name) {
      if (msg) msg.textContent = "メニュー名を入力してください。";
      return;
    }

    const data = getAllPresets();
    const quick = readQuickSettings();
    const builder = readWorkoutFromBuilder();

    data[name] = {
      version: "3.2",
      activeSource: workoutPlan.source,
      ...quick,
      builder: {
        title: builder.title,
        sets: builder.sets,
        setRestSec: builder.setRestSec,
        steps: builder.steps
      }
    };

    try {
      localStorage.setItem(STORAGE_KEYS.PRESETS, JSON.stringify(data));
      selectedQuickMenuId = `user:${name}`;
      renderPresetOptions(name);
      if (msg) msg.textContent = `「${name}」をマイタイマーに保存しました（上部バーから1タップで呼出できます）。`;
    } catch {
      if (msg) msg.textContent = "保存に失敗しました。";
    }
  }

  function loadSelectedPreset() {
    const name = $("presetSelect")?.value || "";
    const msg = $("presetMsg");
    if (!name) {
      if (msg) msg.textContent = "読み込むマイタイマーを選択してください。";
      return;
    }

    const data = getAllPresets();
    const item = data[name];
    if (!item || typeof item !== "object") {
      if (msg) msg.textContent = "データが見つかりません。";
      return;
    }

    applyConfigObject(item, name, `user:${name}`);
    if (msg) msg.textContent = `「${name}」を読み込みました。`;
  }

  function deleteSelectedPreset() {
    const name = $("presetSelect")?.value || "";
    const msg = $("presetMsg");
    if (!name) return;

    const data = getAllPresets();
    if (!Object.prototype.hasOwnProperty.call(data, name)) return;

    delete data[name];
    try {
      localStorage.setItem(STORAGE_KEYS.PRESETS, JSON.stringify(data));
      if (selectedQuickMenuId === `user:${name}`) selectedQuickMenuId = "";
      renderPresetOptions("");
      if (msg) msg.textContent = `「${name}」を削除しました。`;
    } catch {
      if (msg) msg.textContent = "削除に失敗しました。";
    }
  }

  function saveActiveSettings() {
    try {
      const payload = {
        quick: readQuickSettings(),
        builder: readWorkoutFromBuilder(),
        activeSource: workoutPlan.source,
        workoutTitle: workoutPlan.title,
        selectedQuickMenuId
      };
      localStorage.setItem(STORAGE_KEYS.ACTIVE_STATE, JSON.stringify(payload));
    } catch {
      // ignore
    }
  }

  function restoreActiveSettings() {
    const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.ACTIVE_STATE), null);
    if (!saved || !saved.quick) {
      initDefaultBuilder();
      const defaultMenu = BUILTIN_QUICK_MENUS[0];
      applyConfigObject(defaultMenu.config, defaultMenu.label, defaultMenu.id);
      return;
    }

    const q = saved.quick;
    $("roundMin").value = clampInt(q.roundMin, 0, 99, 3);
    $("roundSec").value = clampInt(q.roundSec, 0, 59, 0);
    $("restMin").value = clampInt(q.restMin, 0, 99, 1);
    $("restSec").value = clampInt(q.restSec, 0, 59, 0);
    $("rounds").value = clampInt(q.rounds, 1, 99, 3);
    $("sets").value = clampInt(q.sets, 1, 50, 1);
    $("setRestSec").value = clampInt(q.setRestSec, 0, 600, 60);
    $("autoRest").value = q.autoRest === "off" ? "off" : "on";
    $("mode").value = q.mode === "up" ? "up" : "down";
    $("gong").value = ["classic", "electronic", "off"].includes(q.gong) ? q.gong : "classic";
    $("roundEndSound").value = ["classic", "electronic", "double", "off"].includes(q.roundEndSound) ? q.roundEndSound : "classic";
    $("voice").value = q.voice === "off" ? "off" : "on";
    $("prepSec").value = clampInt(q.prepSec, 0, 60, 3);
    selectedQuickMenuId = typeof saved.selectedQuickMenuId === "string" ? saved.selectedQuickMenuId : "";

    if (saved.builder && Array.isArray(saved.builder.steps) && saved.builder.steps.length > 0) {
      $("workoutTitle").value = String(saved.builder.title || "カスタムメニュー");
      $("builderSets").value = clampInt(saved.builder.sets, 1, 50, 1);
      $("builderSetRest").value = clampInt(saved.builder.setRestSec, 0, 600, 60);
      renderBuilderSteps(saved.builder.steps);
    } else {
      initDefaultBuilder();
    }

    if (saved.activeSource === "builder") {
      workoutPlan = readWorkoutFromBuilder();
      resetTimer(true);
    } else {
      const rebuilt = buildSequenceFromQuick(readQuickSettings(), saved.workoutTitle || "");
      workoutPlan = rebuilt;
      resetTimer(true);
    }
    refreshCombinedTimeControls();
  }

  // =========================================================
  // 練習履歴管理
  // =========================================================
  function getHistoryList() {
    const raw = safeJsonParse(localStorage.getItem(STORAGE_KEYS.HISTORY), []);
    return Array.isArray(raw) ? raw : [];
  }

  function saveHistoryRecord(finishedEpoch = Date.now()) {
    const roundSec = Math.max(1, Math.round(timerState.totalElapsedRoundMs / 1000));
    const list = getHistoryList();
    list.unshift({
      id: `${finishedEpoch}-${Math.random().toString(36).slice(2, 7)}`,
      dateIso: new Date(finishedEpoch).toISOString(),
      title: workoutPlan.title,
      roundSec
    });

    const trimmed = list.slice(0, 100);
    try {
      localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(trimmed));
    } catch {
      // ignore
    }
    renderHistoryUI();
  }

  function renderHistoryUI() {
    const listEl = $("historyList");
    const summaryEl = $("historySummary");
    if (!listEl || !summaryEl) return;

    const items = getHistoryList();
    const totalSec = items.reduce((acc, it) => acc + (Number(it.roundSec) || 0), 0);
    summaryEl.textContent = `累計練習: ${items.length}回 · 実ラウンド合計: ${formatTime(totalSec)}`;

    if (items.length === 0) {
      listEl.innerHTML = `<li class="empty-msg">まだ練習履歴はありません。トレーニングを完了すると自動で記録されます。</li>`;
      return;
    }

    listEl.innerHTML = items.map((it) => {
      const d = new Date(it.dateIso);
      const dateStr = Number.isNaN(d.getTime())
        ? "日時不明"
        : `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      return `
        <li class="history-item">
          <div class="history-meta">
            <strong>${safe(it.title)}</strong>
            <small>${safe(dateStr)} · 実ラウンド時間: ${formatTime(Number(it.roundSec) || 0)}</small>
          </div>
          <button type="button" class="del-history-item danger sm-btn" data-id="${safe(it.id)}">削除</button>
        </li>
      `;
    }).join("");
  }

  // =========================================================
  // 誤操作防止ロック
  // =========================================================
  let isLocked = false;

  function setLockState(locked) {
    isLocked = Boolean(locked);
    document.body.classList.toggle("is-locked", isLocked);
    const lockBtn = $("lockBtn");
    const banner = $("lockBanner");
    if (lockBtn) {
      lockBtn.textContent = isLocked ? "🔒 ロック中" : "🔓 ロック";
      lockBtn.setAttribute("aria-pressed", String(isLocked));
    }
    if (banner) {
      banner.classList.toggle("hidden", !isLocked);
    }
  }

  // =========================================================
  // 時間入力：直接入力 + ネイティブ縦スクロール選択
  function addTimeWheel(input, maxValue) {
    if (!input || input.dataset.wheelReady === "1") return;
    input.dataset.wheelReady = "1";
    const select = document.createElement("select");
    select.className = "time-wheel-select";
    select.setAttribute("aria-label", `${input.getAttribute("aria-label") || input.id || "時間"} ダイヤル選択`);
    select.title = "ダイヤルで選択";
    for (let n = 0; n <= maxValue; n++) {
      const option = document.createElement("option");
      option.value = String(n);
      option.textContent = String(n).padStart(2, "0");
      select.appendChild(option);
    }
    select.value = String(Math.min(maxValue, Math.max(0, Number(input.value) || 0)));
    input.insertAdjacentElement("afterend", select);
    select.addEventListener("change", () => {
      input.value = select.value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const sync = () => {
      const n = Math.min(maxValue, Math.max(0, Number.parseInt(input.value, 10) || 0));
      if (select.value !== String(n)) select.value = String(n);
    };
    input.addEventListener("input", sync);
    input.addEventListener("change", sync);
  }

  function setupTimeWheels() {
    // 基本設定の時間欄は統合コントロールに置き換えるため、ここでは対象外。
    document.querySelectorAll(".step-min").forEach(el => addTimeWheel(el, 99));
    document.querySelectorAll(".step-sec").forEach(el => addTimeWheel(el, 59));
    document.querySelectorAll("#prepSec").forEach(el => addTimeWheel(el, 60));
    document.querySelectorAll("#builderSetRest").forEach(el => addTimeWheel(el, 600));
  }

  // 基本設定：1つの時間欄に「直接入力」と「ダイヤル」を統合
  function setupCombinedTimeControls() {
    const makeControl = (label, readSeconds, writeSeconds, maxSeconds) => {
      if (!label || label.querySelector(".combined-time-control")) return;
      const sourceInputs = Array.from(label.querySelectorAll('input[type="number"]'));
      if (!sourceInputs.length) return;
      sourceInputs.forEach(input => { input.classList.add("time-source-hidden"); input.tabIndex = -1; input.setAttribute("aria-hidden", "true"); });

      const wrap = document.createElement("div");
      wrap.className = "combined-time-control";
      const direct = document.createElement("input");
      direct.type = "text";
      direct.inputMode = "numeric";
      direct.autocomplete = "off";
      direct.className = "combined-time-direct";
      direct.setAttribute("aria-label", `${label.childNodes[0]?.textContent?.trim() || "時間"} 直接入力（分:秒）`);
      direct.placeholder = "00:00";
      const switchBtn = document.createElement("button");
      switchBtn.type = "button";
      switchBtn.className = "combined-time-switch";
      switchBtn.setAttribute("aria-label", "ダイヤル式で時間を設定");
      switchBtn.title = "ダイヤル式で時間を設定";
      const arrowUp = document.createElement("span");
      arrowUp.className = "combined-time-arrow-up";
      arrowUp.textContent = "▲";
      const arrowDown = document.createElement("span");
      arrowDown.className = "combined-time-arrow-down";
      arrowDown.textContent = "▼";
      switchBtn.append(arrowUp, arrowDown);
      const dial = document.createElement("div");
      dial.className = "combined-time-dial hidden";
      const minSelect = document.createElement("select");
      const secSelect = document.createElement("select");
      minSelect.setAttribute("aria-label", "分");
      secSelect.setAttribute("aria-label", "秒");
      const maxMin = Math.floor(maxSeconds / 60);
      for (let n = 0; n <= maxMin; n++) {
        const option = document.createElement("option"); option.value = String(n); option.textContent = `${String(n).padStart(2, "0")} 分`; minSelect.appendChild(option);
      }
      for (let n = 0; n <= 59; n++) {
        const option = document.createElement("option"); option.value = String(n); option.textContent = `${String(n).padStart(2, "0")} 秒`; secSelect.appendChild(option);
      }
      dial.append(minSelect, secSelect);
      wrap.append(direct, switchBtn, dial);
      label.appendChild(wrap);

      const format = value => `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
      const clamp = value => Math.max(0, Math.min(maxSeconds, Math.round(Number(value) || 0)));
      const syncUI = () => {
        const total = clamp(readSeconds());
        if (document.activeElement !== direct) direct.value = format(total);
        minSelect.value = String(Math.floor(total / 60));
        secSelect.value = String(total % 60);
      };
      const apply = value => { writeSeconds(clamp(value)); syncUI(); };
      wrap._refreshTimeUI = syncUI;
      direct.addEventListener("focus", () => { dial.classList.add("hidden"); switchBtn.classList.remove("is-active"); });
      direct.addEventListener("change", () => {
        const match = direct.value.trim().match(/^(\d{1,3})(?:[:：](\d{1,2}))?$/);
        if (!match) { syncUI(); return; }
        const minutes = Number(match[1]);
        const seconds = Number(match[2] || 0);
        if (seconds > 59) { syncUI(); return; }
        apply(minutes * 60 + seconds);
      });
      direct.addEventListener("keydown", event => {
        if (event.key === "Enter") { direct.blur(); }
      });
      switchBtn.addEventListener("click", event => {
        // This button sits inside a label. Cancel the label's default activation
        // so the hidden number input does not take focus instead of opening the dial.
        event.preventDefault();
        event.stopPropagation();
        const opening = dial.classList.contains("hidden");
        dial.classList.toggle("hidden", !opening);
        switchBtn.classList.toggle("is-active", opening);
        if (opening) {
          direct.blur();
          syncUI();
          minSelect.focus({ preventScroll: true });
        }
      });
      const onDialChange = () => apply(Number(minSelect.value) * 60 + Number(secSelect.value));
      minSelect.addEventListener("change", onDialChange);
      secSelect.addEventListener("change", onDialChange);
      syncUI();
    };

    const pair = (labelSelector, minId, secId, max) => {
      const min = $(minId), sec = $(secId);
      const label = min?.closest("label");
      if (!label || !min || !sec) return;
      if (label.firstChild && label.firstChild.nodeType === Node.TEXT_NODE) label.firstChild.textContent = minId === "roundMin" ? "ラウンド時間" : "休憩時間";
      makeControl(label, () => (Number(min.value) || 0) * 60 + (Number(sec.value) || 0), total => {
        min.value = String(Math.floor(total / 60)); sec.value = String(total % 60);
        min.dispatchEvent(new Event("input", { bubbles: true })); sec.dispatchEvent(new Event("input", { bubbles: true }));
      }, max);
    };
    pair('#roundMin', 'roundMin', 'roundSec', 99 * 60 + 59);
    pair('#restMin', 'restMin', 'restSec', 99 * 60 + 59);
    const setRestLabel = $('setRestSec')?.closest('label');
    const setRest = $('setRestSec');
    if (setRestLabel && setRest) {
      if (setRestLabel.firstChild && setRestLabel.firstChild.nodeType === Node.TEXT_NODE) setRestLabel.firstChild.textContent = "セット間休憩";
      makeControl(setRestLabel, () => Number(setRest.value) || 0, total => {
      setRest.value = String(total); setRest.dispatchEvent(new Event("input", { bubbles: true }));
    }, 600);
    }
  }

  // ラウンド数・セット数も時間欄と同じ▲▼ダイヤル式にする
  function setupCountDialControls() {
    const configs = [
      { id: "rounds", max: 99, label: "ラウンド" },
      { id: "sets", max: 99, label: "セット" },
      { id: "builderSets", max: 99, label: "セット" }
    ];
    configs.forEach(({ id, max, label }) => {
      const source = $(id);
      const field = source?.closest("label");
      if (!source || !field || field.querySelector(".count-dial-control")) return;
      source.classList.add("time-source-hidden");
      source.tabIndex = -1;
      source.setAttribute("aria-hidden", "true");
      const wrap = document.createElement("div");
      wrap.className = "combined-time-control count-dial-control";
      const direct = document.createElement("input");
      direct.type = "text";
      direct.inputMode = "numeric";
      direct.autocomplete = "off";
      direct.className = "combined-time-direct";
      direct.setAttribute("aria-label", label + "数を直接入力");
      direct.placeholder = "1";
      const switchBtn = document.createElement("button");
      switchBtn.type = "button";
      switchBtn.className = "combined-time-switch";
      switchBtn.setAttribute("aria-label", label + "数をダイヤル式で設定");
      switchBtn.title = "ダイヤル式で設定";
      const up = document.createElement("span");
      up.className = "combined-time-arrow-up";
      up.textContent = "▲";
      const down = document.createElement("span");
      down.className = "combined-time-arrow-down";
      down.textContent = "▼";
      switchBtn.append(up, down);
      const dial = document.createElement("div");
      dial.className = "combined-time-dial hidden";
      const select = document.createElement("select");
      select.setAttribute("aria-label", label + "数");
      for (let n = 1; n <= max; n++) {
        const option = document.createElement("option");
        option.value = String(n);
        option.textContent = n + " " + label;
        select.appendChild(option);
      }
      dial.appendChild(select);
      wrap.append(direct, switchBtn, dial);
      field.appendChild(wrap);
      const clamp = value => Math.min(max, Math.max(1, Number.parseInt(value, 10) || 1));
      const sync = () => {
        const value = clamp(source.value);
        if (document.activeElement !== direct) direct.value = String(value);
        select.value = String(value);
      };
      const apply = value => {
        source.value = String(clamp(value));
        source.dispatchEvent(new Event("input", { bubbles: true }));
        source.dispatchEvent(new Event("change", { bubbles: true }));
        sync();
      };
      wrap._refreshCountUI = sync;
      direct.addEventListener("focus", () => {
        dial.classList.add("hidden");
        switchBtn.classList.remove("is-active");
      });
      direct.addEventListener("change", () => apply(direct.value));
      direct.addEventListener("keydown", event => {
        if (event.key === "Enter") direct.blur();
      });
      switchBtn.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        const opening = dial.classList.contains("hidden");
        dial.classList.toggle("hidden", !opening);
        switchBtn.classList.toggle("is-active", opening);
        if (opening) {
          direct.blur();
          sync();
          select.focus({ preventScroll: true });
        }
      });
      select.addEventListener("change", () => apply(select.value));
      source.addEventListener("input", sync);
      source.addEventListener("change", sync);
      sync();
    });
  }

  // ラウンド終了音も既存の▲▼ダイヤル式で選択できるようにする
  function setupSelectDialControl() {
    const source = $("roundEndSound");
    const field = source?.closest("label");
    if (!source || !field || field.querySelector(".select-dial-control")) return;

    source.classList.add("time-source-hidden");
    source.tabIndex = -1;
    source.setAttribute("aria-hidden", "true");

    const wrap = document.createElement("div");
    wrap.className = "combined-time-control count-dial-control select-dial-control";

    const display = document.createElement("input");
    display.type = "text";
    display.readOnly = true;
    display.className = "combined-time-direct";
    display.setAttribute("aria-label", "ラウンド終了音");

    const switchBtn = document.createElement("button");
    switchBtn.type = "button";
    switchBtn.className = "combined-time-switch";
    switchBtn.setAttribute("aria-label", "ラウンド終了音をダイヤル式で選択");
    switchBtn.title = "ダイヤル式で選択";
    const up = document.createElement("span");
    up.className = "combined-time-arrow-up";
    up.textContent = "▲";
    const down = document.createElement("span");
    down.className = "combined-time-arrow-down";
    down.textContent = "▼";
    switchBtn.append(up, down);

    const dial = document.createElement("div");
    dial.className = "combined-time-dial hidden";
    const select = source.cloneNode(true);
    select.removeAttribute("id");
    select.removeAttribute("name");
    select.setAttribute("aria-label", "ラウンド終了音の種類");
    dial.appendChild(select);
    wrap.append(display, switchBtn, dial);
    field.appendChild(wrap);

    const sync = () => {
      select.value = source.value;
      display.value = source.options[source.selectedIndex]?.textContent || "";
    };
    wrap._refreshSelectUI = sync;
    switchBtn.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      const opening = dial.classList.contains("hidden");
      dial.classList.toggle("hidden", !opening);
      switchBtn.classList.toggle("is-active", opening);
      if (opening) select.focus({ preventScroll: true });
    });
    select.addEventListener("change", () => {
      source.value = select.value;
      source.dispatchEvent(new Event("input", { bubbles: true }));
      source.dispatchEvent(new Event("change", { bubbles: true }));
      sync();
    });
    source.addEventListener("change", sync);
    sync();
  }

  function refreshCombinedTimeControls() {
    document.querySelectorAll(".combined-time-control").forEach(control => { control._refreshTimeUI?.(); control._refreshCountUI?.(); control._refreshSelectUI?.(); });
  }

  // =========================================================
  // 設定画面の一時編集スナップショット（キャンセル時に復元）
  // =========================================================
  let settingsSnapshot = null;
  const QUICK_SETTING_IDS = [
    "roundMin", "roundSec", "restMin", "restSec", "rounds", "sets", "setRestSec",
    "autoRest", "mode", "gong", "roundEndSound", "gongWarningSeconds",
    "screenFlashToggle", "voice", "prepSec", "workoutColor", "intervalColor", "prepColor"
  ];

  function captureSettingsSnapshot() {
    const values = {};
    QUICK_SETTING_IDS.forEach((id) => {
      const el = $(id);
      if (!el) return;
      values[id] = el.type === "checkbox" ? { checked: el.checked } : { value: el.value };
    });
    return values;
  }

  function restoreSettingsSnapshot(snapshot) {
    if (!snapshot) return;
    QUICK_SETTING_IDS.forEach((id) => {
      const el = $(id);
      const saved = snapshot[id];
      if (!el || !saved) return;
      if (el.type === "checkbox") el.checked = Boolean(saved.checked);
      else el.value = String(saved.value ?? "");
    });
    applyPhaseColors({
      workout: $("workoutColor")?.value,
      interval: $("intervalColor")?.value,
      prep: $("prepColor")?.value
    }, true);
    try {
      localStorage.setItem(FLASH_SETTING_KEY, $("screenFlashToggle")?.checked ? "on" : "off");
      localStorage.setItem(GONG_WARNING_KEY, String(getGongWarningSeconds()));
    } catch {}
    updateGongWarningLabel();
    refreshCombinedTimeControls();
    saveActiveSettings();
    renderQuickLaunchBar();
    renderTimerUI();
  }

  function closeSettingsScreen() {
    document.body.classList.remove("portrait-settings-open");
    forceShowSetupDuringRun = false;
    const button = $("togglePanelsBtn");
    if (button) {
      button.setAttribute("aria-expanded", "false");
      button.setAttribute("aria-label", "設定を開く");
    }
    settingsSnapshot = null;
    updateFocusLayout();
  }

  // イベントリスナー登録
  // =========================================================
  function bindEvents() {
    ["workoutColor", "intervalColor", "prepColor"].forEach((id) => {
      $(id).addEventListener("input", () => {
        applyPhaseColors({
          workout: $("workoutColor").value,
          interval: $("intervalColor").value,
          prep: $("prepColor").value
        }, true);
      });
    });
    $("resetColors").addEventListener("click", () => applyPhaseColors(DEFAULT_PHASE_COLORS, true));

    $("screenFlashToggle")?.addEventListener("change", (event) => {
      const enabled = Boolean(event.target.checked);
      try { localStorage.setItem(FLASH_SETTING_KEY, enabled ? "on" : "off"); } catch {}
      if (!enabled) {
        const overlay = $("flashOverlay");
        overlay?.classList.remove("is-flashing");
        if (flashTimerId) clearTimeout(flashTimerId);
        flashTimerId = null;
      }
      const msg = $("settingsMsg");
      if (msg) msg.textContent = enabled ? "画面フラッシュをONにしました。" : "画面フラッシュをOFFにしました。";
    });
    $("gongWarningSeconds")?.addEventListener("input", () => {
      updateGongWarningLabel();
      try { localStorage.setItem(GONG_WARNING_KEY, String(getGongWarningSeconds())); } catch {}
    });

    $("start").addEventListener("click", () => {
      if (!isLocked) startTimer();
    });
    $("pause").addEventListener("click", () => {
      if (!isLocked) pauseTimer();
    });
    $("reset").addEventListener("click", () => {
      if (!isLocked) resetTimer(true);
    });

    $("togglePanelsBtn").addEventListener("click", () => {
      if (isLocked) return;
      const opened = !document.body.classList.contains("portrait-settings-open");
      if (opened) settingsSnapshot = captureSettingsSnapshot();
      document.body.classList.toggle("portrait-settings-open", opened);
      forceShowSetupDuringRun = opened;
      const button = $("togglePanelsBtn");
      button.setAttribute("aria-expanded", opened ? "true" : "false");
      button.setAttribute("aria-label", opened ? "設定を閉じる" : "設定を開く");
      if (!opened) settingsSnapshot = null;
      updateFocusLayout();
    });

    $("settingsBackBtn")?.addEventListener("click", () => {
      if (isLocked) return;
      restoreSettingsSnapshot(settingsSnapshot);
      closeSettingsScreen();
    });

    $("cancelSettings")?.addEventListener("click", () => {
      if (isLocked) return;
      restoreSettingsSnapshot(settingsSnapshot);
      closeSettingsScreen();
    });

    $("lockBtn").addEventListener("click", () => setLockState(!isLocked));
    $("unlockBtn").addEventListener("click", () => setLockState(false));
    $("fullscreen").addEventListener("click", () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    // ワンタップ定番メニューバーのクリック処理
    $("quickPresetsBar").addEventListener("click", (e) => {
      const chip = e.target.closest(".quick-preset-chip");
      if (!chip || isLocked) return;
      const chipId = chip.dataset.chipId || "";

      if (chipId.startsWith("user:")) {
        const name = chipId.slice(5);
        const saved = getAllPresets();
        if (saved[name]) {
          applyConfigObject(saved[name], name, chipId);
          $("presetSelect").value = name;
        }
      } else {
        const builtin = BUILTIN_QUICK_MENUS.find((b) => b.id === chipId);
        if (builtin) {
          applyConfigObject(builtin.config, builtin.label, builtin.id);
        }
      }
    });

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.tab;
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${target}`));
      });
    });

    $("apply").addEventListener("click", () => {
      selectedQuickMenuId = "";
      resetTimer(false);
      saveActiveSettings();
      renderQuickLaunchBar();
      settingsSnapshot = captureSettingsSnapshot();
      $("settingsMsg").textContent = "設定を保存しました。";
    });

    $("testSound").addEventListener("click", () => {
      ensureAudioContext();
      playGong("gong");
      triggerScreenFlash(2);
      speakText("音声テスト、正常です", `test-${Date.now()}`);
      $("settingsMsg").textContent = "ゴング・音声・画面フラッシュをテストしました。";
    });

    $("mode").addEventListener("change", () => {
      renderTimerUI();
      saveActiveSettings();
    });

    $("addRoundStep").addEventListener("click", () => {
      $("builderList").appendChild(createBuilderStepElement({ type: "round", name: "ラウンド練習", min: 3, sec: 0 }));
      setupTimeWheels();
      setupCombinedTimeControls();
    });
    $("addRestStep").addEventListener("click", () => {
      $("builderList").appendChild(createBuilderStepElement({ type: "rest", name: "休憩", min: 1, sec: 0 }));
      setupTimeWheels();
      setupCombinedTimeControls();
    });

    $("builderList").addEventListener("change", (e) => {
      const target = e.target;
      if (target.classList.contains("step-type")) {
        const row = target.closest(".step-item");
        if (row) row.dataset.type = target.value === "rest" ? "rest" : "round";
      }
    });

    $("builderList").addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const row = btn.closest(".step-item");
      const list = $("builderList");
      if (!row || !list) return;

      if (btn.classList.contains("step-up") && row.previousElementSibling) {
        list.insertBefore(row, row.previousElementSibling);
      } else if (btn.classList.contains("step-down") && row.nextElementSibling) {
        list.insertBefore(row.nextElementSibling, row);
      } else if (btn.classList.contains("step-dup")) {
        const type = row.querySelector(".step-type")?.value || "round";
        const name = row.querySelector(".step-name")?.value || "";
        const min = row.querySelector(".step-min")?.value || 0;
        const sec = row.querySelector(".step-sec")?.value || 0;
        const clone = createBuilderStepElement({ type, name: `${name} (複製)`, min, sec });
        row.after(clone);
      } else if (btn.classList.contains("step-del")) {
        if (list.children.length > 1) {
          row.remove();
        } else {
          $("builderMsg").textContent = "最低1つのステップが必要です。";
        }
      }
    });

    $("syncFromQuick").addEventListener("click", () => {
      const q = readQuickSettings();
      const steps = [];
      for (let r = 1; r <= q.rounds; r++) {
        steps.push({ type: "round", name: `ラウンド ${r}`, min: q.roundMin, sec: q.roundSec });
        if (r < q.rounds && q.autoRest === "on") {
          steps.push({ type: "rest", name: "インターバル休憩", min: q.restMin, sec: q.restSec });
        }
      }
      $("builderSets").value = q.sets;
      $("builderSetRest").value = q.setRestSec;
      renderBuilderSteps(steps);
      $("builderMsg").textContent = "基本設定からステップ一覧を生成しました。";
    });

    $("applyBuilder").addEventListener("click", () => {
      selectedQuickMenuId = "";
      workoutPlan = readWorkoutFromBuilder();
      resetTimer(true);
      saveActiveSettings();
      renderQuickLaunchBar();
      $("builderMsg").textContent = `「${workoutPlan.title}」をタイマーに反映しました。`;
    });

    $("savePreset").addEventListener("click", saveCurrentPreset);
    $("loadPreset").addEventListener("click", loadSelectedPreset);
    $("deletePreset").addEventListener("click", deleteSelectedPreset);

    $("historyList").addEventListener("click", (e) => {
      const btn = e.target.closest(".del-history-item");
      if (!btn) return;
      const id = btn.dataset.id;
      const next = getHistoryList().filter((it) => it.id !== id);
      try {
        localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(next));
      } catch {}
      renderHistoryUI();
    });

    $("clearHistory").addEventListener("click", () => {
      if (getHistoryList().length === 0) return;
      if (!window.confirm("練習履歴をすべて削除しますか？")) return;
      try {
        localStorage.removeItem(STORAGE_KEYS.HISTORY);
      } catch {}
      renderHistoryUI();
    });

    document.addEventListener("visibilitychange", handleVisibilityRestore);
    window.addEventListener("pageshow", handleVisibilityRestore);
    window.addEventListener("focus", handleVisibilityRestore);
  }

  function setupAutoUpdateServiceWorker() {
    if (!("serviceWorker" in navigator)) return;

    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      if (timerState.status === "running") {
        pendingUpdateReload = true;
        const msg = $("settingsMsg");
        if (msg) {
          msg.textContent = "新しいバージョンを準備しました。タイマー停止・終了後に自動更新されます。";
        }
        return;
      }
      refreshing = true;
      window.location.reload();
    });

    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").then((reg) => {
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") {
            reg.update().catch(() => {});
          }
        });
      }).catch(() => {});
    });
  }

  function init() {
    restorePhaseColors();
    restoreAudioVisualPreferences();
    setupTimeWheels();
      setupCombinedTimeControls();
    setupCountDialControls();
    setupSelectDialControl();
    bindEvents();
    restoreActiveSettings();
    refreshCombinedTimeControls();
    renderPresetOptions();
    renderHistoryUI();
    setupAutoUpdateServiceWorker();
  }

  init();
})();
