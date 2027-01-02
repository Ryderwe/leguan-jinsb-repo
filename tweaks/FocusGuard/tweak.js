// FocusGuard v1.0.0 for jinsb (iOS 27)
// Pomodoro + distraction shield: pick duration and blocked apps visually,
// opening a blocked app during focus shows a cool-down glass shield.
// Pure local, no network.

const TAG = "[FocusGuard]";
const VERSION = "1.0.0";
const TARGET = "SBFloatingDockController";
const ACTION = "handlePresentFloatingDockHoverGesture:";
const PREFIX = "fg.";

const make = name => cls(name).alloc();
const color = name => cls("UIColor").call(name);
const sb = () => cls("UIApplication").sharedApplication();
const has = (obj, sel) => { try { return !!obj && !!obj.call("respondsToSelector:", sel); } catch (e) { return false; } };
const send = (obj, sel, ...args) => { try { return has(obj, sel) ? obj.call(sel, ...args) : null; } catch (e) { return null; } };
const shared = (name, acc) => {
  const c = cls(name);
  return has(c, acc || "sharedInstance") ? send(c, acc || "sharedInstance") : null;
};
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

function isEn() {
  const opt = String(pref("lang") || "Auto").trim();
  if (opt === "English") return true;
  if (opt === "中文") return false;
  try {
    const langs = cls("NSLocale").preferredLanguages();
    if (langs && has(langs, "count") && Number(send(langs, "count")) > 0) {
      return !String(send(langs, "objectAtIndex:", 0) || "").toLowerCase().startsWith("zh");
    }
  } catch (e) {}
  return false;
}
const L = (zh, en) => (isEn() ? en : zh);

function animate(seconds, change) {
  const v = cls("UIView");
  v.call("beginAnimations:context:", null, null);
  try {
    v.setAnimationDuration_(seconds);
    v.setAnimationCurve_(2);
    v.setAnimationBeginsFromCurrentState_(true);
    change();
  } finally {
    v.call("commitAnimations");
  }
}

let ui = null, W = 0, H = 0;
let locked = false, landscape = false;
let cardOpen = false, pickerOpen = false, shieldOpen = false;
let durationMin = 25;
let sessionEnd = 0; // epoch ms, 0 = idle
let graceUntil = {}; // bundleId -> epoch ms
let shieldApp = null, shieldReadyAt = 0;
let appCache = null, appCount = -1;
const iconCache = new Map();

const defaults = () => cls("NSUserDefaults").standardUserDefaults();
function storeGet(key) { try { return send(defaults(), "objectForKey:", "fg." + key); } catch (e) { return null; } }
function storeSet(key, val) {
  try {
    const d = defaults();
    send(d, "setObject:forKey:", val, "fg." + key);
    send(d, "synchronize");
  } catch (e) {}
}
function blockedApps() {
  const v = storeGet("blocked");
  if (Array.isArray(v)) return v.map(String);
  const out = [];
  if (v && has(v, "count")) for (let i = 0, n = v.count(); i < n; i++) out.push(String(v.call("objectAtIndex:", i)));
  return out;
}
function todayStats() {
  const key = "stats." + new Date().toISOString().slice(0, 10);
  const v = storeGet(key);
  const parts = v ? String(v).split(",").map(Number) : [0, 0];
  return { key, sessions: parts[0] || 0, minutes: parts[1] || 0 };
}

function makeGlassEffect() {
  try {
    const ge = cls("UIGlassEffect");
    if (ge && has(ge, "effectWithStyle:")) {
      const eff = ge.call("effectWithStyle:", 0);
      if (eff) {
        try { if (has(eff, "setInteractive:")) send(eff, "setInteractive:", true); } catch (e) {}
        try {
          if (has(eff, "setTintColor:"))
            send(eff, "setTintColor:", color("whiteColor").call("colorWithAlphaComponent:", 0.1));
        } catch (e) {}
        return eff;
      }
    }
  } catch (e) {}
  try { return cls("UIBlurEffect").call("effectWithStyle:", 8); } catch (e) { return null; }
}
function makeLabel(text, size, weight, tint, frame) {
  const l = make("UILabel").initWithFrame_(frame);
  l.setText_(text);
  l.setFont_(cls("UIFont").call("systemFontOfSize:weight:", size, weight));
  l.setTextColor_(tint);
  l.setTextAlignment_(1);
  try { send(l, "setAdjustsFontSizeToFitWidth:", true); send(l, "setMinimumScaleFactor:", 0.7); } catch (e) {}
  return l;
}
function makeIcon(name, size, tint, frame) {
  const iv = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", name));
  if (tint) iv.setTintColor_(tint);
  iv.setContentMode_(1);
  iv.setFrame_(frame || [0, 0, size, size]);
  return iv;
}
function addGesture(kind, name, view) {
  const g = make(kind).call("initWithTarget:action:", ui.target, ACTION);
  g.setName_(PREFIX + name);
  view.addGestureRecognizer_(g);
  return g;
}
function clearSubviews(view) {
  try {
    const subs = send(view, "subviews");
    const arr = Array.isArray(subs) ? subs.slice() : [];
    if (!Array.isArray(subs) && subs && has(subs, "count")) {
      for (let i = 0, n = subs.count(); i < n; i++) arr.push(subs.call("objectAtIndex:", i));
    }
    for (const s of arr) send(s, "removeFromSuperview");
  } catch (e) {}
}
function tick() { try { if (ui && ui.haptic) { ui.haptic.prepare(); ui.haptic.impactOccurred(); } } catch (e) {} }
function ensureAppsLoaded() {
  try {
    const ctrl = shared("SBApplicationController");
    if (!ctrl) return [];
    const cnt = Number(send(ctrl, "valueForKeyPath:", "allInstalledApplications.@count")) || 0;
    if (appCache && cnt === appCount) return appCache;
    const ids = send(ctrl, "valueForKeyPath:", "allInstalledApplications.bundleIdentifier");
    const names = send(ctrl, "valueForKeyPath:", "allInstalledApplications.displayName");
    if (!Array.isArray(ids) || !Array.isArray(names) || ids.length !== names.length) return appCache || [];
    appCache = ids.map((id, i) => ({ id: String(id || ""), name: String(names[i] || "") }))
      .filter(a => a.id && a.name && !a.id.startsWith("com.apple.springboard"))
      .sort((a, b) => a.name.localeCompare(b.name, "zh"));
    appCount = cnt;
    return appCache;
  } catch (e) { return appCache || []; }
}
function appIconFor(bundleId) {
  if (!bundleId) return null;
  if (iconCache.has(bundleId)) return iconCache.get(bundleId);
  try {
    const img = cls("UIImage").call("_applicationIconImageForBundleIdentifier:format:scale:", bundleId, 2, device.scale || 3);
    if (img) iconCache.set(bundleId, img);
    return img || null;
  } catch (e) { return null; }
}
function readRealLocked() {
  try {
    const lsm = shared("SBLockScreenManager");
    if (lsm && has(lsm, "isUILocked")) return !!lsm.isUILocked();
  } catch (e) {}
  return locked;
}
function frontmostId() {
  try {
    const front = send(sb(), "_accessibilityFrontMostApplication");
    return front ? String(send(front, "bundleIdentifier") || "") : "";
  } catch (e) { return ""; }
}
function fmtRemain(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function inSession() { return sessionEnd > Date.now(); }

// ---------- pill ----------
function refreshPill() {
  if (!ui || !ui.pill) return;
  const show = pref("showPill") !== false && !locked && !landscape && !cardOpen && !shieldOpen;
  ui.pill.setHidden_(!show);
  if (!show) return;
  if (inSession()) {
    ui.pillLbl.setText_("🎯 " + fmtRemain(sessionEnd - Date.now()));
    ui.pill.setAlpha_(1);
  } else {
    ui.pillLbl.setText_(L("🎯 专注", "🎯 Focus"));
    ui.pill.setAlpha_(0.75);
  }
}

// ---------- card ----------
function buildCard() {
  const fg = color("labelColor"), sub = color("secondaryLabelColor");
  const tileBg = color("systemBackgroundColor").call("colorWithAlphaComponent:", 0.44);
  const cw = Math.min(W * 0.92, 380), pad = 18, innerW = cw - pad * 2;
  clearSubviews(ui.card.contentView());
  let y = pad;
  const title = makeLabel(inSession() ? L("专注中", "Focusing") : L("专注结界", "Focus Guard"),
    20, 0.7, fg, [pad, y, innerW, 26]);
  title.setTextAlignment_(0);
  ui.card.contentView().addSubview_(title);
  const st = todayStats();
  const statLbl = makeLabel(
    L(`今日 ${st.sessions} 次 · ${st.minutes} 分钟`, `Today ${st.sessions} sessions · ${st.minutes} min`),
    12, 0.25, sub, [pad, y + 4, innerW, 18]);
  statLbl.setTextAlignment_(2);
  ui.card.contentView().addSubview_(statLbl);
  y += 40;

  if (inSession()) {
    ui.card.contentView().addSubview_(makeLabel(fmtRemain(sessionEnd - Date.now()), 44, 0.7, fg, [pad, y, innerW, 54]));
    y += 62;
    const blocked = blockedApps();
    ui.card.contentView().addSubview_(makeLabel(
      L(`结界拦着 ${blocked.length} 个 App`, `Shielding ${blocked.length} apps`),
      13, 0.25, sub, [pad, y, innerW, 18]));
    y += 30;
    const stop = make("UIView").initWithFrame_([pad, y, innerW, 48]);
    stop.setBackgroundColor_(color("systemRedColor").call("colorWithAlphaComponent:", 0.85));
    stop.layer().setCornerRadius_(16);
    stop.addSubview_(makeLabel(L("结束专注", "End Session"), 16, 0.65, color("whiteColor"), [0, 0, innerW, 48]));
    addGesture("UITapGestureRecognizer", "stop", stop);
    ui.card.contentView().addSubview_(stop);
    y += 48;
  } else {
    // duration chips
    const durs = [15, 25, 45, 60, 90];
    const chipW = (innerW - 8 * (durs.length - 1)) / durs.length;
    durs.forEach((d, i) => {
      const chip = make("UIView").initWithFrame_([pad + i * (chipW + 8), y, chipW, 42]);
      const sel = d === durationMin;
      chip.setBackgroundColor_(sel ? color("systemBlueColor") : tileBg);
      chip.layer().setCornerRadius_(14);
      chip.addSubview_(makeLabel(d + L("分", "m"), 15, 0.6, sel ? color("whiteColor") : fg, [0, 0, chipW, 42]));
      addGesture("UITapGestureRecognizer", "dur." + d, chip);
      ui.card.contentView().addSubview_(chip);
    });
    y += 54;
    const blocked = blockedApps();
    const pick = make("UIView").initWithFrame_([pad, y, innerW, 48]);
    pick.setBackgroundColor_(tileBg);
    pick.layer().setCornerRadius_(16);
    pick.addSubview_(makeIcon("shield.fill", 18, color("systemBlueColor"), [14, 15, 18, 18]));
    const pickLbl = makeLabel(
      L(`要拦的 App：${blocked.length} 个`, `Blocked apps: ${blocked.length}`),
      15, 0.5, fg, [42, 0, innerW - 80, 48]);
    pickLbl.setTextAlignment_(0);
    pick.addSubview_(pickLbl);
    pick.addSubview_(makeIcon("chevron.right", 14, sub, [innerW - 30, 17, 14, 14]));
    addGesture("UITapGestureRecognizer", "picker", pick);
    ui.card.contentView().addSubview_(pick);
    y += 60;
    const start = make("UIView").initWithFrame_([pad, y, innerW, 52]);
    start.setBackgroundColor_(color("systemBlueColor"));
    start.layer().setCornerRadius_(16);
    start.addSubview_(makeLabel(
      L(`开始专注 ${durationMin} 分钟`, `Start ${durationMin} min`),
      17, 0.65, color("whiteColor"), [0, 0, innerW, 52]));
    addGesture("UITapGestureRecognizer", "start", start);
    ui.card.contentView().addSubview_(start);
    y += 52;
  }
  const ch = y + pad;
  ui.card.setFrame_([(W - cw) / 2, Math.max(70, (H - ch) / 2 - 40), cw, ch]);
}
function showCard() {
  if (!ui || cardOpen || locked || landscape) return;
  cardOpen = true;
  pickerOpen = false;
  buildCard();
  ui.shade.setUserInteractionEnabled_(true);
  ui.card.setAlpha_(0);
  ui.card.setHidden_(false);
  animate(0.3, () => { ui.card.setAlpha_(1); ui.shade.setAlpha_(0.22); });
  refreshPill();
}
function hideCard() {
  if (!cardOpen) return;
  cardOpen = false;
  pickerOpen = false;
  animate(0.25, () => { ui.card.setAlpha_(0); ui.shade.setAlpha_(0); });
  after(0.27, () => {
    ui.card.setHidden_(true);
    ui.shade.setUserInteractionEnabled_(false);
  });
  refreshPill();
}

// ---------- app picker ----------
function buildPicker() {
  const fg = color("labelColor"), sub = color("secondaryLabelColor");
  const cw = Math.min(W * 0.92, 380), pad = 16, innerW = cw - pad * 2;
  const apps = ensureAppsLoaded();
  const blocked = new Set(blockedApps());
  clearSubviews(ui.card.contentView());
  const head = makeLabel(L("勾选要拦的 App", "Pick apps to block"), 16, 0.65, fg, [pad, 14, innerW - 70, 22]);
  head.setTextAlignment_(0);
  ui.card.contentView().addSubview_(head);
  const done = make("UIView").initWithFrame_([cw - pad - 64, 10, 64, 30]);
  done.setBackgroundColor_(color("systemBlueColor"));
  done.layer().setCornerRadius_(15);
  done.addSubview_(makeLabel(L("完成", "Done"), 14, 0.6, color("whiteColor"), [0, 0, 64, 30]));
  addGesture("UITapGestureRecognizer", "pickerdone", done);
  ui.card.contentView().addSubview_(done);

  const scroll = make("UIScrollView").initWithFrame_([0, 48, cw, Math.min(H * 0.55, 480)]);
  scroll.setShowsVerticalScrollIndicator_(false);
  const cols = 4, cellW = innerW / cols, cellH = 76;
  // render in batches to avoid jank
  const renderBatch = (startIdx) => {
    if (!pickerOpen) return;
    const end = Math.min(apps.length, startIdx + 48);
    for (let i = startIdx; i < end; i++) {
      const a = apps[i];
      const x = pad + (i % cols) * cellW, yy = Math.floor(i / cols) * cellH;
      const cell = make("UIView").initWithFrame_([x, yy, cellW, cellH]);
      const img = appIconFor(a.id);
      if (img) {
        const iv = make("UIImageView").initWithImage_(img);
        iv.setFrame_([(cellW - 44) / 2, 2, 44, 44]);
        iv.setContentMode_(1);
        iv.setClipsToBounds_(true);
        iv.layer().setCornerRadius_(11);
        cell.addSubview_(iv);
      }
      cell.addSubview_(makeLabel(a.name, 10, 0.25, sub, [2, 48, cellW - 4, 14]));
      if (blocked.has(a.id)) {
        const badge = make("UIView").initWithFrame_([(cellW + 44) / 2 - 11, 0, 22, 22]);
        badge.setBackgroundColor_(color("systemRedColor"));
        badge.layer().setCornerRadius_(11);
        badge.addSubview_(makeIcon("shield.fill", 12, color("whiteColor"), [5, 5, 12, 12]));
        cell.addSubview_(badge);
      }
      addGesture("UITapGestureRecognizer", "block." + a.id, cell);
      scroll.addSubview_(cell);
    }
    if (end < apps.length) after(0.02, () => renderBatch(end));
  };
  renderBatch(0);
  const rows = Math.ceil(apps.length / cols);
  try { scroll.setContentSize_([cw, rows * cellH + 8]); } catch (e) {}
  ui.card.contentView().addSubview_(scroll);
  const ch = 48 + Math.min(H * 0.55, 480) + 10;
  ui.card.setFrame_([(W - cw) / 2, Math.max(60, (H - ch) / 2 - 30), cw, ch]);
}

// ---------- shield ----------
function showShield(bundleId) {
  if (!ui || shieldOpen) return;
  shieldOpen = true;
  shieldApp = bundleId;
  const delay = clamp(Number(pref("shieldDelay")) || 5, 3, 15);
  shieldReadyAt = Date.now() + delay * 1000;
  const fg = color("labelColor"), sub = color("secondaryLabelColor");
  clearSubviews(ui.shield.contentView());
  const cw = Math.min(W * 0.88, 360), pad = 22, innerW = cw - pad * 2;
  let y = pad + 6;
  ui.shield.contentView().addSubview_(makeIcon("shield.fill", 40, color("systemBlueColor"), [(cw - 40) / 2, y, 40, 40]));
  y += 52;
  const app = (appCache || []).find(a => a.id === bundleId);
  ui.shield.contentView().addSubview_(makeLabel(
    L("专注结界", "Focus Shield"), 21, 0.7, fg, [pad, y, innerW, 28]));
  y += 34;
  const msg = makeLabel(
    L(`还剩 ${fmtRemain(sessionEnd - Date.now())}，${app ? app.name : ""} 先放一放？`,
      `${fmtRemain(sessionEnd - Date.now())} left. Skip ${app ? app.name : "this app"}?`),
    14, 0.25, sub, [pad, y, innerW, 20]);
  ui.shield.contentView().addSubview_(msg);
  y += 36;
  const back = make("UIView").initWithFrame_([pad, y, innerW, 50]);
  back.setBackgroundColor_(color("systemBlueColor"));
  back.layer().setCornerRadius_(16);
  back.addSubview_(makeLabel(L("回桌面，继续专注", "Back to Home"), 16, 0.65, color("whiteColor"), [0, 0, innerW, 50]));
  addGesture("UITapGestureRecognizer", "shieldback", back);
  ui.shield.contentView().addSubview_(back);
  y += 62;
  const open = make("UIView").initWithFrame_([pad, y, innerW, 46]);
  open.setBackgroundColor_(color("systemBackgroundColor").call("colorWithAlphaComponent:", 0.44));
  open.layer().setCornerRadius_(16);
  ui.shieldOpenLbl = makeLabel("", 14, 0.5, sub, [0, 0, innerW, 46]);
  open.addSubview_(ui.shieldOpenLbl);
  addGesture("UITapGestureRecognizer", "shieldopen", open);
  ui.shield.contentView().addSubview_(open);
  y += 46 + pad;
  ui.shield.setFrame_([(W - cw) / 2, Math.max(90, (H - y) / 2 - 40), cw, y]);
  ui.shieldShade.setUserInteractionEnabled_(true);
  ui.shield.setAlpha_(0);
  ui.shield.setHidden_(false);
  animate(0.3, () => { ui.shield.setAlpha_(1); ui.shieldShade.setAlpha_(0.35); });
  tick();
  refreshShieldBtn();
  refreshPill();
}
function refreshShieldBtn() {
  if (!shieldOpen || !ui.shieldOpenLbl) return;
  const left = Math.ceil((shieldReadyAt - Date.now()) / 1000);
  const grace = clamp(Number(pref("graceMin")) || 2, 1, 10);
  ui.shieldOpenLbl.setText_(left > 0
    ? L(`仍要打开（${left} 秒后可点）`, `Open anyway (${left}s)`)
    : L(`仍要打开，放行 ${grace} 分钟`, `Open anyway, ${grace} min grace`));
}
function hideShield() {
  if (!shieldOpen) return;
  shieldOpen = false;
  shieldApp = null;
  animate(0.25, () => { ui.shield.setAlpha_(0); ui.shieldShade.setAlpha_(0); });
  after(0.27, () => {
    ui.shield.setHidden_(true);
    ui.shieldShade.setUserInteractionEnabled_(false);
  });
  refreshPill();
}
function goHome() {
  // try private home press, fall back to launching SpringBoard
  if (has(sb(), "_simulateHomeButtonPress")) { send(sb(), "_simulateHomeButtonPress"); return; }
  send(sb(), "launchApplicationWithIdentifier:suspended:", "com.apple.springboard", false);
}

// ---------- session ----------
function startSession() {
  sessionEnd = Date.now() + durationMin * 60000;
  graceUntil = {};
  hideCard();
  tick();
  refreshPill();
  log(TAG, "开始专注", durationMin + "分钟", "拦", blockedApps().length, "个App");
}
function endSession(completed) {
  const wasMin = durationMin;
  sessionEnd = 0;
  graceUntil = {};
  hideShield();
  if (completed) {
    const st = todayStats();
    storeSet(st.key, (st.sessions + 1) + "," + (st.minutes + wasMin));
    tick();
    after(0.25, tick);
    log(TAG, "专注完成", wasMin + "分钟");
  } else {
    log(TAG, "专注提前结束");
  }
  if (cardOpen) buildCard();
  refreshPill();
}

// ---------- build ----------
function build() {
  const scene = send(sb(), "windowSceneManager") && send(sb().windowSceneManager(), "embeddedDisplayWindowScene");
  if (!scene) { after(1.5, () => { if (!ui) build(); }); return; }
  const sz = scene.screen().bounds();
  W = Math.min(sz[2], sz[3]);
  H = Math.max(sz[2], sz[3]);

  const window = make("SBFTouchPassThroughWindow").call("initWithWindowScene:role:debugName:", scene, null, "FocusGuard");
  window.setFrame_([0, 0, W, H]);
  window.setWindowLevel_(1500);
  window.setBackgroundColor_(color("clearColor"));
  window.setHidden_(false);
  whenGone(window, "setHidden:", 1);

  ui = { window, target: make(TARGET) };

  ui.shade = make("UIView").initWithFrame_([0, 0, W, H]);
  ui.shade.setBackgroundColor_(color("blackColor"));
  ui.shade.setAlpha_(0);
  ui.shade.setUserInteractionEnabled_(false);
  window.addSubview_(ui.shade);

  ui.card = make("UIVisualEffectView").initWithEffect_(makeGlassEffect());
  ui.card.setClipsToBounds_(true);
  ui.card.layer().setCornerRadius_(28);
  ui.card.setHidden_(true);
  window.addSubview_(ui.card);

  ui.shieldShade = make("UIView").initWithFrame_([0, 0, W, H]);
  ui.shieldShade.setBackgroundColor_(color("blackColor"));
  ui.shieldShade.setAlpha_(0);
  ui.shieldShade.setUserInteractionEnabled_(false);
  window.addSubview_(ui.shieldShade);

  ui.shield = make("UIVisualEffectView").initWithEffect_(makeGlassEffect());
  ui.shield.setClipsToBounds_(true);
  ui.shield.layer().setCornerRadius_(28);
  ui.shield.setHidden_(true);
  window.addSubview_(ui.shield);

  ui.pill = make("UIVisualEffectView").initWithEffect_(makeGlassEffect());
  ui.pill.setClipsToBounds_(true);
  ui.pill.layer().setCornerRadius_(19);
  ui.pill.setFrame_([12, H - 150, 92, 38]);
  window.addSubview_(ui.pill);
  ui.pillLbl = makeLabel(L("🎯 专注", "🎯 Focus"), 14, 0.6, color("labelColor"), [0, 0, 92, 38]);
  ui.pill.contentView().addSubview_(ui.pillLbl);
  ui.haptic = make("UIImpactFeedbackGenerator").initWithStyle_(1);

  addGesture("UITapGestureRecognizer", "pill", ui.pill);
  addGesture("UITapGestureRecognizer", "shade", ui.shade);

  landscape = Number(send(sb(), "activeInterfaceOrientation")) >= 3;
  locked = readRealLocked();
  refreshPill();

  every(1.0, () => {
    if (!ui) return;
    const rl = readRealLocked();
    if (rl !== locked) locked = rl;
    const ls = Number(send(sb(), "activeInterfaceOrientation")) >= 3;
    if (ls !== landscape) {
      landscape = ls;
      if (landscape) { hideCard(); hideShield(); }
    }
    if (sessionEnd && !inSession()) endSession(true);
    if (inSession() && !locked && !landscape) {
      const front = frontmostId();
      if (front && blockedApps().includes(front) && !(graceUntil[front] > Date.now())) {
        if (!shieldOpen) showShield(front);
      } else if (shieldOpen && front !== shieldApp) {
        hideShield();
      }
    }
    if (shieldOpen) refreshShieldBtn();
    if (cardOpen && inSession() && !pickerOpen) buildCard();
    refreshPill();
  });

  after(1.0, () => { try { ensureAppsLoaded(); } catch (e) {} });
  log(TAG, `v${VERSION} 已就绪`);
}

hook(TARGET, ACTION, (self, orig, g) => {
  const name = g && has(g, "name") ? String(g.name() || "") : "";
  if (!name.startsWith(PREFIX)) return orig();
  const kind = name.slice(PREFIX.length);
  if (kind === "pill") { tick(); cardOpen ? hideCard() : showCard(); return; }
  if (kind === "shade") { hideCard(); return; }
  if (kind.startsWith("dur.")) { durationMin = Number(kind.slice(4)) || 25; tick(); buildCard(); return; }
  if (kind === "picker") { pickerOpen = true; tick(); buildPicker(); return; }
  if (kind === "pickerdone") { pickerOpen = false; tick(); buildCard(); return; }
  if (kind.startsWith("block.")) {
    const id = kind.slice(6);
    let list = blockedApps();
    list = list.includes(id) ? list.filter(x => x !== id) : list.concat(id);
    storeSet("blocked", list);
    tick();
    buildPicker();
    return;
  }
  if (kind === "start") { startSession(); return; }
  if (kind === "stop") { endSession(false); return; }
  if (kind === "shieldback") { tick(); hideShield(); goHome(); return; }
  if (kind === "shieldopen") {
    if (Date.now() < shieldReadyAt) { tick(); return; }
    const grace = clamp(Number(pref("graceMin")) || 2, 1, 10);
    if (shieldApp) graceUntil[shieldApp] = Date.now() + grace * 60000;
    tick();
    hideShield();
    return;
  }
});

try {
  onSwitch(enabled => {
    if (!ui) return;
    if (!enabled) { hideCard(); hideShield(); }
    ui.window.setHidden_(!enabled);
    refreshPill();
    log(TAG, enabled ? "已启用" : "已隐藏");
  });
  onPrefs(() => refreshPill());
} catch (e) {}
after(1.0, () => {
  try { build(); } catch (e) { log(TAG, "build 失败", String(e && e.stack || e)); }
});
