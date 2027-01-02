// EdgeQuickPanel v1.9.2 for jinsb (iOS 27)
// DIY frosted-glass edge handle & quick control panel in SpringBoard.
// Features: custom grid layout (columns/width/tileHeight/radius/accent/order),
// live toggle highlight state, 26+ built-in actions, direct Shortcuts runner (`shortcut:Name`),
// smart App launching by display name or Bundle ID with real cached App icons,
// and a bottom "Recent Apps" quick icon dock (respecting Face ID hidden apps).
// Zero ObjC blocks (uses SBFloatingDockController target/action + UIView beginAnimations).

const TAG = "[EdgeQuickPanel]";
const VERSION = "1.9.2";

const TAB_KEYS = ["all", "toggles", "actions", "apps"];
const SLOT_KEYS = ["q1", "q2", "q3", "q4", "q5"];
const TOGGLE_IDS = new Set(["wifi", "bt", "dark", "lowpower", "flash", "rotate", "dnd", "silent", "airplane", "awake", "cellular", "hotspot", "nightshift"]);
const ACTION_IDS = new Set(["killbg", "shot", "cc", "nc", "switcher", "lock", "spotlight", "siri", "power", "volup", "voldown", "briup", "bridown", "play", "next", "prev", "record", "scene_sleep", "scene_day"]);
const APP_IDS = new Set(SLOT_KEYS);
let currentTab = "all";
let autoHidden = false;
let pickerMode = false;
let layoutMode = false;
let layoutDraft = [];
let pickerSlot = "q1";
let pickerApps = [];
let panelBuilt = false;
let tapGR = null, dtapGR = null;
let pickerTiles = [];
let pickerBuildGen = 0;
let pickerScrollY = 0, layoutScrollY = 0;
let favCache = null, autoHideCache = null;
let killArmedUntil = 0;
let suppressTapIdx = -1, suppressTapUntil = 0;
let swipeOpened = false;

function isEn() {
  const opt = String(pref("lang") || "Auto").trim();
  if (opt === "English") return true;
  if (opt === "中文") return false;
  try {
    const langs = cls("NSLocale").preferredLanguages();
    if (langs && has(langs, "count") && Number(send(langs, "count")) > 0) {
      const first = String(send(langs, "objectAtIndex:", 0) || "").toLowerCase();
      return !first.startsWith("zh");
    }
  } catch (e) {}
  return false;
}

const I18N_EN = {
  dark: "Dark Mode", lowpower: "Low Power", flash: "Flashlight", rotate: "Rot. Lock",
  dnd: "DND", airplane: "Airplane", wifi: "Wi-Fi", bt: "Bluetooth",
  silent: "Silent", awake: "Keep Awake", killbg: "Kill Apps", shot: "Screenshot",
  cc: "Control", nc: "Alerts", switcher: "Switcher", lock: "Lock",
  spotlight: "Search", siri: "Siri", power: "Power",
  volup: "Vol +", voldown: "Vol -", briup: "Bri +", bridown: "Bri -",
  play: "Play/Pause", next: "Next", prev: "Prev",
  cellular: "Cellular", hotspot: "Hotspot", nightshift: "Night Shift",
  record: "Record", scene_sleep: "Sleep Scene", scene_day: "Day Scene",
  panelTitle: "Quick Panel", recentTitle: "Recent Apps",
  tab_all: "All", tab_toggles: "Toggles", tab_actions: "Actions", tab_apps: "Apps",
  q1: "Settings", q2: "Camera", q3: "Shortcuts", q4: "Shortcut 4", q5: "App 5",
};

const TAB_LABELS_ZH = { all: "全部", toggles: "开关", actions: "动作", apps: "应用" };

function tabLabel(k) {
  return isEn() ? (I18N_EN["tab_" + k] || k) : (TAB_LABELS_ZH[k] || k);
}

function handleHeightVal() {
  return clamp(Number(pref("handleHeight")) || 38, 28, 90);
}

function glassFrostVal() {
  const v = Number(pref("glassOpacity"));
  return clamp((isNaN(v) ? 0 : v) / 100, 0, 0.60);
}

function makeGlassEffect(clearMode) {
  const tint = glassFrostVal();
  try {
    const ge = cls("UIGlassEffect");
    if (ge) {
      let eff = null;
      if (has(ge, "effectWithStyle:")) {
        // 1 = ClearGlass (true crystal optical refraction), 0 = Regular LiquidGlass
        eff = ge.call("effectWithStyle:", clearMode ? 1 : 0);
      } else if (has(ge, "effect")) {
        eff = ge.call("effect");
      }
      if (eff) {
        try { if (has(eff, "setInteractive:")) send(eff, "setInteractive:", true); } catch (e) {}
        try {
          if (has(eff, "setTintColor:")) {
            // Only apply subtle neutral white tint when user explicitly dials glassOpacity > 0
            // Never use systemBackgroundColor (pure black in Dark Mode muddies the glass!)
            if (tint > 0.01) {
              const t = color("whiteColor").call("colorWithAlphaComponent:", tint);
              send(eff, "setTintColor:", t);
            } else {
              send(eff, "setTintColor:", null);
            }
          }
        } catch (e) {}
        return eff;
      }
    }
  } catch (e) {}
  // Fallback for iOS without UIGlassEffect: ultra-thin material blur
  try {
    return cls("UIBlurEffect").call("effectWithStyle:", clearMode ? 11 : 8);
  } catch (e) {
    return null;
  }
}

function themeColors() {
  const th = String(pref("panelTheme") || "LiquidGlass");
  if (th === "LiquidGlass" || th === "ClearGlass") {
    const isClear = th === "ClearGlass";
    return {
      dark: null,
      isLiquid: true,
      isClear,
      cardBg: color("clearColor"),
      tileBg: color("systemBackgroundColor").call("colorWithAlphaComponent:", isClear ? 0.36 : 0.44),
      fg: color("labelColor"),
      sub: color("secondaryLabelColor"),
      sep: color("whiteColor").call("colorWithAlphaComponent:", 0.24),
      track: color("systemBackgroundColor").call("colorWithAlphaComponent:", isClear ? 0.32 : 0.38),
      showBlur: true,
    };
  }
  if (th === "Dark") {
    return {
      dark: true,
      cardBg: color("blackColor").call("colorWithAlphaComponent:", 0.94),
      tileBg: color("whiteColor").call("colorWithAlphaComponent:", 0.12),
      fg: color("whiteColor"),
      sub: color("whiteColor").call("colorWithAlphaComponent:", 0.65),
      sep: color("whiteColor").call("colorWithAlphaComponent:", 0.14),
      track: color("whiteColor").call("colorWithAlphaComponent:", 0.18),
      showBlur: false,
    };
  }
  if (th === "Light") {
    return {
      dark: false,
      cardBg: color("whiteColor").call("colorWithAlphaComponent:", 0.96),
      tileBg: color("blackColor").call("colorWithAlphaComponent:", 0.06),
      fg: color("blackColor"),
      sub: color("blackColor").call("colorWithAlphaComponent:", 0.55),
      sep: color("blackColor").call("colorWithAlphaComponent:", 0.12),
      track: color("blackColor").call("colorWithAlphaComponent:", 0.1),
      showBlur: false,
    };
  }
  return {
    dark: null,
    cardBg: color("clearColor"),
    tileBg: color("tertiarySystemFillColor"),
    fg: color("labelColor"),
    sub: color("secondaryLabelColor"),
    sep: color("separatorColor"),
    track: color("tertiarySystemFillColor"),
    showBlur: true,
  };
}

function readBattery() {
  try {
    const dev = cls("UIDevice").currentDevice();
    send(dev, "setBatteryMonitoringEnabled:", true);
    const lvl = Number(send(dev, "batteryLevel"));
    const st = Number(send(dev, "batteryState")); // 2 charging, 3 full
    const pct = lvl >= 0 ? Math.round(lvl * 100) : -1;
    return { pct, charging: st === 2 || st === 3 };
  } catch (e) {
    return { pct: -1, charging: false };
  }
}

function getCurrentBrightness() {
  try { return clamp(Number(cls("UIScreen").mainScreen().brightness()), 0, 1); } catch (e) { return 0.5; }
}
function setBrightnessLevel(v) {
  const c = cls("BrightnessSystemClient");
  if (!c) return;
  const level = clamp(v, 0, 1);
  send(kept.brightness = kept.brightness || c.new(), "setProperty:forKey:", level, "DisplayBrightness");
}
function getCurrentVolume() {
  try {
    const vc = send(sb(), "volumeControl");
    if (vc && has(vc, "_effectiveVolume")) return clamp(Number(send(vc, "_effectiveVolume")), 0, 1);
    const av = shared("AVSystemController", "sharedAVSystemController");
    if (av && has(av, "volumeCategoryForAudioCategory:")) return 0.5;
  } catch (e) {}
  return 0.5;
}
function setVolumeLevel(v) {
  const level = clamp(v, 0, 1);
  try {
    const vc = send(sb(), "volumeControl");
    if (vc && has(vc, "_setMediaVolume:")) { send(vc, "_setMediaVolume:", level); return; }
    if (vc && has(vc, "setActiveCategoryVolume:")) { send(vc, "setActiveCategoryVolume:", level); return; }
    const av = shared("AVSystemController", "sharedAVSystemController");
    if (av && has(av, "setVolumeTo:forCategory:")) { send(av, "setVolumeTo:forCategory:", level, "Audio/Video"); }
  } catch (e) {}
}

function applyHandleTheme() {
  if (!ui) return;
  const mode = String(pref("handleColor") || "LiquidGlass");
  if (mode === "LiquidGlass") {
    ui.blur.setHidden_(false);
    try { ui.blur.setEffect_(makeGlassEffect(false)); } catch (e) {}
    ui.handle.setBackgroundColor_(color("whiteColor").call("colorWithAlphaComponent:", 0.04));
    ui.icon.setTintColor_(color("labelColor"));
    return;
  }
  if (mode === "Accent") {
    ui.blur.setHidden_(true);
    ui.handle.setBackgroundColor_(accentUIColor().call("colorWithAlphaComponent:", 0.92));
    ui.icon.setTintColor_(color("whiteColor"));
  } else if (mode === "White") {
    ui.blur.setHidden_(true);
    ui.handle.setBackgroundColor_(color("whiteColor").call("colorWithAlphaComponent:", 0.9));
    ui.icon.setTintColor_(color("blackColor"));
  } else if (mode === "Gray") {
    ui.blur.setHidden_(true);
    ui.handle.setBackgroundColor_(color("systemGrayColor").call("colorWithAlphaComponent:", 0.85));
    ui.icon.setTintColor_(color("whiteColor"));
  } else {
    ui.blur.setHidden_(false);
    ui.handle.setBackgroundColor_(color("clearColor"));
    ui.icon.setTintColor_(color("labelColor"));
  }
}

const DEFAULT_ZH_TO_EN = {
  "效率面板": "Quick Panel",
  "设置": "Settings",
  "相机": "Camera",
  "快捷指令": "Shortcuts",
  "跑指令示例": "Run Shortcut",
};

function labelForDef(id, def) {
  if (isEn() && I18N_EN[id]) return I18N_EN[id];
  return def.title || def.fallback || id;
}

function localizedCustomLabel(rawLabel) {
  if (isEn() && DEFAULT_ZH_TO_EN[rawLabel]) return DEFAULT_ZH_TO_EN[rawLabel];
  return rawLabel;
}
const TARGET = "SBFloatingDockController";
const ACTION = "handlePresentFloatingDockHoverGesture:";
const PREFIX = "eqp.";
const HANDLE_W = 54, HANDLE_H = 38, OFF_X = 22, NUB_X = 16;
const TAG_BASE = 7100;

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
const isRight = () => pref("side") !== "Left";

function onScene(accessor) {
  const app = sb();
  const scene = send(app, "activeDisplayWindowScene") || send(app, "embeddedDisplayWindowScene");
  return has(scene, accessor) ? send(scene, accessor) : null;
}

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

let on = true, locked = false, landscape = false, isOpen = false, nubbed = false;
let W = 0, H = 0, handleY = 0, idleId = 0, dragStartY = 0;
let panelW = 290, panelH = 320;
let ui = null, state = null;
const kept = {};
const buttons = [];

// ---- Installed apps & icon cache ----
let appCache = null;
let appCount = -1;
let hiddenIds = [];
const iconCache = new Map();

function readHiddenIds() {
  try {
    const k = cls("APApplication");
    if (!k) { hiddenIds = []; return; }
    const found = send(k, "hiddenAppBundleIdentifiers");
    const arr = Array.isArray(found) ? found : (found && has(found, "allObjects") ? found.allObjects() : []);
    hiddenIds = Array.isArray(arr) ? arr.map(String) : [];
  } catch (e) {
    hiddenIds = [];
  }
}

function ensureAppsLoaded() {
  try {
    const ctrl = shared("SBApplicationController");
    if (!ctrl) return [];
    const cnt = Number(send(ctrl, "valueForKeyPath:", "allInstalledApplications.@count")) || 0;
    if (appCache && cnt === appCount) return appCache;
    const ids = send(ctrl, "valueForKeyPath:", "allInstalledApplications.bundleIdentifier");
    const names = send(ctrl, "valueForKeyPath:", "allInstalledApplications.displayName");
    const off = send(ctrl, "valueForKeyPath:", "allInstalledApplications.hasHiddenTag");
    if (!Array.isArray(ids) || !Array.isArray(names) || ids.length !== names.length) return appCache || [];
    appCache = ids.map((id, i) => ({
      id: typeof id === "string" ? id : "",
      name: typeof names[i] === "string" ? names[i] : "",
      hiddenTag: Array.isArray(off) ? !!off[i] : false,
    })).filter(a => a.id && a.name && !a.hiddenTag);
    appCount = cnt;
    return appCache;
  } catch (e) {
    return appCache || [];
  }
}

function appIconFor(bundleId) {
  if (!bundleId) return null;
  if (iconCache.has(bundleId)) return iconCache.get(bundleId);
  try {
    const img = cls("UIImage").call("_applicationIconImageForBundleIdentifier:format:scale:", bundleId, 2, device.scale || 3);
    if (img) iconCache.set(bundleId, img);
    return img || null;
  } catch (e) {
    return null;
  }
}

function findAppByQuery(query) {
  const q = String(query || "").trim();
  if (!q) return null;
  const list = ensureAppsLoaded();
  if (!list.length) return null;
  const ql = q.toLowerCase();

  // Exact bundle ID match
  let hit = list.find(a => a.id.toLowerCase() === ql);
  if (hit) return hit;
  // Exact display name match
  hit = list.find(a => a.name.toLowerCase() === ql);
  if (hit) return hit;
  // Prefix match
  hit = list.find(a => a.name.toLowerCase().startsWith(ql));
  if (hit) return hit;
  // Substring match
  hit = list.find(a => a.name.toLowerCase().includes(ql));
  return hit || null;
}

function getRecentApps(limit) {
  try {
    readHiddenIds();
    const list = ensureAppsLoaded();
    const byId = new Map(list.map(a => [a.id, a]));
    const switcher = shared("SBMainSwitcherControllerCoordinator");
    let layouts = send(switcher, "recentAppLayouts");
    if (!Array.isArray(layouts)) {
      if (layouts && has(layouts, "count")) {
        const tmp = [];
        for (let i = 0, n = layouts.count(); i < n; i++) tmp.push(layouts.call("objectAtIndex:", i));
        layouts = tmp;
      } else {
        layouts = [];
      }
    }
    const found = [];
    const seen = new Set();
    for (const layout of layouts) {
      if (found.length >= limit) break;
      const items = send(layout, "allItems");
      if (!items) continue;
      let arr = Array.isArray(items) ? items : [];
      if (!Array.isArray(items) && has(items, "count")) {
        for (let i = 0, n = items.count(); i < n; i++) arr.push(items.call("objectAtIndex:", i));
      }
      const item = arr.find(it => has(it, "bundleIdentifier"));
      if (!item) continue;
      const bid = String(send(item, "bundleIdentifier") || "");
      if (!bid || seen.has(bid) || hiddenIds.includes(bid)) continue;
      seen.add(bid);
      const info = byId.get(bid);
      if (info) found.push(info);
    }
    return found;
  } catch (e) {
    return [];
  }
}

function resolveTarget(raw) {
  const target = String(raw || "").trim();
  if (!target) return { kind: "empty" };
  const lower = target.toLowerCase();

  // Shortcut: `shortcut:名字` or `shortcuts:名字`
  if (lower.startsWith("shortcut:") || lower.startsWith("shortcuts:")) {
    const colon = target.indexOf(":");
    const name = target.slice(colon + 1).trim();
    return { kind: "shortcut", name, url: name ? "shortcuts://run-shortcut?name=" + encodeURIComponent(name) : "shortcuts://" };
  }

  // URL scheme or web URL
  if (target.includes("://")) {
    return { kind: "url", url: target };
  }

  // Explicit `app:微信` prefix
  if (lower.startsWith("app:")) {
    const q = target.slice(4).trim();
    const hit = findAppByQuery(q);
    if (hit) return { kind: "app", bundleId: hit.id, name: hit.name };
    return { kind: "app", bundleId: q, name: q };
  }

  // Looks like a Bundle ID (contains dot and ASCII only)
  if (/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(target)) {
    const hit = findAppByQuery(target);
    return { kind: "app", bundleId: target, name: hit ? hit.name : "" };
  }

  // Otherwise treat as App display name lookup (e.g. 微信 / QQ / 支付宝)
  const hit = findAppByQuery(target);
  if (hit) return { kind: "app", bundleId: hit.id, name: hit.name };

  return { kind: "unknown", raw: target };
}

function launchApp(bundleId) {
  if (!bundleId) return;
  send(sb(), "launchApplicationWithIdentifier:suspended:", bundleId, false);
}

function openTarget(raw) {
  const res = resolveTarget(raw);
  if (res.kind === "shortcut") {
    log(TAG, "运行快捷指令:", res.name || "(列表)");
    const url = cls("NSURL").call("URLWithString:", res.url);
    if (url) send(sb(), "openURL:options:completionHandler:", url, {}, null);
  } else if (res.kind === "url") {
    const url = cls("NSURL").call("URLWithString:", res.url);
    if (url) send(sb(), "openURL:options:completionHandler:", url, {}, null);
  } else if (res.kind === "app") {
    log(TAG, "打开 App:", res.name || res.bundleId);
    launchApp(res.bundleId);
  } else if (res.kind === "unknown") {
    log(TAG, "未找到匹配 App 或链接:", res.raw);
  }
}

function accentUIColor() {
  const map = {
    Blue: "systemBlueColor",
    Purple: "systemPurpleColor",
    Green: "systemGreenColor",
    Orange: "systemOrangeColor",
    Pink: "systemPinkColor",
    Teal: "systemTealColor",
  };
  return color(map[String(pref("accentColor") || "Blue")] || "systemBlueColor");
}

function tick() {
  if (pref("haptics") && ui && ui.haptic) {
    try { ui.haptic.impactOccurred(); } catch (e) {}
  }
}

// ---- System toggles & actions ----
function toggleDarkMode() {
  const c = cls("UISUserInterfaceStyleMode");
  if (!c) return;
  const mode = kept.style = kept.style || c.call("alloc").call("initWithDelegate:", null);
  const dark = cls("UIScreen").mainScreen().traitCollection().userInterfaceStyle() === 2;
  send(mode, "setModeValue:", dark ? 1 : 2);
}
const isDark = () => { try { return cls("UIScreen").mainScreen().traitCollection().userInterfaceStyle() === 2; } catch (e) { return false; } };

function setLowPower(on) {
  const p = shared("_PMLowPowerMode");
  if (p) send(p, "setPowerMode:fromSource:", on ? 1 : 0, "Settings");
}
function toggleLowPower() { setLowPower(!isLowPower()); }
const isLowPower = () => { try { const p = shared("_PMLowPowerMode"); return !!(p && p.getPowerMode()); } catch (e) { return false; } };

function toggleFlashlight() {
  const light = shared("SBUIFlashlightController");
  if (!has(light, "setLevel:")) return;
  if (light.level() > 0) {
    light.call("setLevel:", 0);
    send(light, "coolDown");
  } else {
    send(light, "warmUp");
    const lvl = Math.min(4, Math.max(1, Number(send(light, "_loadFlashlightLevel")) || 2));
    light.call("setLevel:", lvl);
  }
}
const isFlashOn = () => { try { const l = shared("SBUIFlashlightController"); return !!(l && l.level() > 0); } catch (e) { return false; } };

function toggleRotationLock() {
  const lock = shared("SBOrientationLockManager");
  if (lock) lock.isUserLocked() ? lock.unlock() : lock.call("lock");
}
const isRotateLocked = () => { try { const l = shared("SBOrientationLockManager"); return !!(l && l.isUserLocked()); } catch (e) { return false; } };

function getDNDService() {
  const c = cls("DNDModeAssertionService");
  if (!c) return null;
  return kept.dnd = kept.dnd || c.call("serviceForClientIdentifier:", "com.apple.donotdisturb.control-center.module");
}
function setDND(on) {
  const dnd = getDNDService(), details = cls("DNDModeAssertionDetails");
  if (!dnd || !details) return;
  const active = !!send(dnd, "activeModeAssertionWithError:", 0);
  if (on === active) return;
  if (!on) { send(dnd, "invalidateAllActiveModeAssertionsWithError:", 0); return; }
  const d = send(details, "userRequestedAssertionDetailsWithIdentifier:modeIdentifier:lifetime:",
    "com.apple.control-center.manual-toggle", "com.apple.donotdisturb.mode.default", null);
  send(dnd, "takeModeAssertionWithDetails:error:", d, 0);
}
function toggleDND() { setDND(!isDNDOn()); }
const isDNDOn = () => { try { const d = getDNDService(); return !!(d && send(d, "activeModeAssertionWithError:", 0)); } catch (e) { return false; } };

function toggleAirplane() {
  const a = send(sb(), "airplaneModeController");
  if (a) send(a, "setInAirplaneMode:", !a.isInAirplaneMode());
}
const isAirplaneOn = () => { try { const a = send(sb(), "airplaneModeController"); return !!(a && a.isInAirplaneMode()); } catch (e) { return false; } };

function toggleWiFi() {
  const w = send(sb(), "wifiManager");
  if (w) send(w, "setWiFiEnabled:", !w.wiFiEnabled());
}
const isWiFiOn = () => { try { const w = send(sb(), "wifiManager"); return !!(w && w.wiFiEnabled()); } catch (e) { return false; } };

function toggleBT() {
  const b = shared("BluetoothManager");
  if (b) send(b, "setEnabled:", !b.enabled());
}
const isBTOn = () => { try { const b = shared("BluetoothManager"); return !!(b && b.enabled()); } catch (e) { return false; } };

function setSilent(on) {
  const ringer = send(sb(), "ringerControl");
  if (!ringer) return;
  if (!!Number(send(ringer, "valueForKey:", "_ringerMuted")) === on) return;
  send(ringer, "setRingerMuted:withFeedback:reason:clientType:", on, true, "EdgeQuickPanel", 1);
}
function toggleSilent() { setSilent(!isSilentOn()); }
const isSilentOn = () => { try { const r = send(sb(), "ringerControl"); return !!(r && Number(send(r, "valueForKey:", "_ringerMuted"))); } catch (e) { return false; } };

function toggleAwake() {
  if (kept.awake) {
    send(kept.awake, "invalidate");
    kept.awake = null;
    return;
  }
  const coord = send(sb(), "idleTimerGlobalCoordinator");
  kept.awake = send(coord, "acquireIdleTimerDisableAssertionForReason:", "EdgeQuickPanel");
  if (kept.awake) whenGone(kept.awake, "invalidate", 0);
}
const isAwakeOn = () => !!kept.awake;

function loadBundleOnce(path) {
  kept.loadedBundles = kept.loadedBundles || {};
  if (kept.loadedBundles[path]) return true;
  try {
    const b = cls("NSBundle").call("bundleWithPath:", path);
    if (b && has(b, "load")) send(b, "load");
    kept.loadedBundles[path] = true;
    return true;
  } catch (e) { return false; }
}
function cellularDetail() {
  if (kept.cellularDetail) return kept.cellularDetail;
  loadBundleOnce("/System/Library/PrivateFrameworks/Preferences.framework");
  const c = cls("PSCellularDataSettingsDetail");
  if (c) { try { kept.cellularDetail = c.new(); } catch (e) {} }
  return kept.cellularDetail || null;
}
function cellularCache() {
  if (kept.cellularCache) return kept.cellularCache;
  loadBundleOnce("/System/Library/PrivateFrameworks/SettingsCellularUI.framework");
  const c = cls("PSUICoreTelephonyDataCache");
  if (c) { try { kept.cellularCache = c.new(); } catch (e) {} }
  return kept.cellularCache || null;
}
function cellularVC() {
  if (kept.cellularVC) return kept.cellularVC;
  loadBundleOnce("/System/Library/ControlCenter/Bundles/ConnectivityModule.bundle");
  const c = cls("CCUIConnectivityCellularDataViewController");
  if (c) {
    try {
      kept.cellularVC = c.new();
      if (kept.cellularVC && has(kept.cellularVC, "startObservingStateChanges")) send(kept.cellularVC, "startObservingStateChanges");
    } catch (e) {}
  }
  return kept.cellularVC || null;
}
function isCellularOn() {
  try {
    const vc = cellularVC();
    if (vc) {
      if (has(vc, "_updateState")) send(vc, "_updateState");
      if (has(vc, "enabled")) return !!send(vc, "enabled");
      if (has(vc, "isEnabled")) return !!send(vc, "isEnabled");
    }
    const d = cellularDetail();
    if (d && has(d, "enabled")) return !!send(d, "enabled");
    const cache = cellularCache();
    if (cache && has(cache, "isCellularDataEnabled")) return !!send(cache, "isCellularDataEnabled");
  } catch (e) {}
  return kept.cellular === undefined ? false : !!kept.cellular;
}
function toggleCellular() {
  const target = !isCellularOn();
  const vc = cellularVC();
  if (vc && has(vc, "_toggleState")) {
    send(vc, "_toggleState"); kept.cellular = target;
    log(TAG, "蜂窝 route CCUIConnectivityCellularDataViewController ->", target); return;
  }
  let fired = false;
  const d = cellularDetail();
  if (d && has(d, "setEnabled:")) { send(d, "setEnabled:", target); fired = true; log(TAG, "蜂窝 route PSCellularDataSettingsDetail ->", target); }
  const cache = cellularCache();
  if (cache && has(cache, "setCellularDataEnabled:")) { send(cache, "setCellularDataEnabled:", target); fired = true; log(TAG, "蜂窝 route PSUICoreTelephonyDataCache ->", target); }
  loadBundleOnce("/System/Library/PrivateFrameworks/Preferences.framework");
  const rc = cls("RadiosPreferences");
  if (rc) {
    kept.radios = kept.radios || rc.new();
    if (kept.radios && has(kept.radios, "setCellularDataEnabled:")) { send(kept.radios, "setCellularDataEnabled:", target); fired = true; log(TAG, "蜂窝 route RadiosPreferences ->", target); }
  }
  if (fired) { kept.cellular = target; return; }
  log(TAG, "蜂窝数据接口不可用，打开设置页");
  hidePanel();
  after(0.08, () => openSettingsPage("MOBILE_DATA_SETTINGS_ID"));
}
function hotspotVC() {
  if (kept.hotspotVC) return kept.hotspotVC;
  loadBundleOnce("/System/Library/ControlCenter/Bundles/ConnectivityModule.bundle");
  const c = cls("CCUIConnectivityHotspotViewController");
  if (c) { try { kept.hotspotVC = c.new(); } catch (e) {} }
  return kept.hotspotVC || null;
}
function isHotspotOn() {
  try {
    const vc = hotspotVC();
    if (vc && has(vc, "isDiscoverable")) return !!send(vc, "isDiscoverable");
    if (vc && has(vc, "discoverable")) return !!send(vc, "discoverable");
  } catch (e) {}
  return !!kept.hotspot;
}
function toggleHotspot() {
  const target = !isHotspotOn();
  const vc = hotspotVC();
  if (vc && has(vc, "_toggleState")) {
    send(vc, "_toggleState"); kept.hotspot = target;
    log(TAG, "热点 route CCUIConnectivityHotspotViewController ->", target); return;
  }
  loadBundleOnce("/System/Library/PreferenceBundles/WirelessModemSettings.bundle");
  const mm = cls("MISManager");
  const mgr = mm && has(mm, "sharedManager") ? send(mm, "sharedManager") : null;
  if (mgr && has(mgr, "setState:")) {
    send(mgr, "setState:", target ? 1023 : 1022); kept.hotspot = target;
    log(TAG, "热点 route MISManager ->", target); return;
  }
  const w = shared("SBWiFiManager");
  if (w && has(w, "setTetheringEnabled:")) {
    send(w, "setTetheringEnabled:", target); kept.hotspot = target;
    log(TAG, "热点 route SBWiFiManager ->", target); return;
  }
  log(TAG, "个人热点接口不可用，打开设置页");
  hidePanel();
  after(0.08, () => openSettingsPage("INTERNET_TETHERING"));
}
function isNightShiftOn() { return !!kept.nightshift; }
function toggleNightShift() {
  const target = !kept.nightshift;
  const c = cls("CBBlueLightClient");
  if (c) {
    kept.blueLight = kept.blueLight || c.new();
    if (kept.blueLight && has(kept.blueLight, "setEnabled:")) { send(kept.blueLight, "setEnabled:", target); kept.nightshift = target; return; }
  }
  const a = cls("CBAdaptationClient");
  if (a) {
    kept.adaptation = kept.adaptation || a.new();
    if (kept.adaptation && has(kept.adaptation, "setEnabled:")) { send(kept.adaptation, "setEnabled:", target); kept.nightshift = target; return; }
  }
  log(TAG, "夜览接口不可用");
}
function screenRecorder() {
  loadBundleOnce("/System/Library/Frameworks/ReplayKit.framework");
  const c = cls("RPScreenRecorder");
  if (c && has(c, "sharedRecorder")) return send(c, "sharedRecorder");
  return null;
}
function isRecordingOn() {
  try {
    const r = screenRecorder();
    if (r && has(r, "isRecording")) return !!send(r, "isRecording");
    if (r && has(r, "recording")) return !!send(r, "recording");
  } catch (e) {}
  return !!kept.record;
}
function toggleScreenRecord() {
  const target = !isRecordingOn();
  loadBundleOnce("/System/Library/ControlCenter/Bundles/ReplayKitModule.bundle");
  for (const name of ["CCUIRecordScreenShortcut", "RPControlCenterModule"]) {
    const c = cls(name);
    if (!c) continue;
    kept.recordShortcut = kept.recordShortcut || c.new();
    const sc = kept.recordShortcut;
    if (sc && has(sc, "_toggleState")) {
      send(sc, "_toggleState"); kept.record = target;
      log(TAG, "录屏 route", name, "->", target); return;
    }
    if (sc && target && has(sc, "_startRecording")) { send(sc, "_startRecording"); kept.record = true; log(TAG, "录屏 route", name, "_startRecording"); return; }
    if (sc && !target && has(sc, "_stopRecording")) { send(sc, "_stopRecording"); kept.record = false; log(TAG, "录屏 route", name, "_stopRecording"); return; }
  }
  const cc = cls("RPControlCenterClient");
  const client = cc && has(cc, "sharedInstance") ? send(cc, "sharedInstance") : null;
  if (client && target && has(client, "startRecordingWithHandler:")) {
    send(client, "startRecordingWithHandler:", null); kept.record = true;
    log(TAG, "录屏 route RPControlCenterClient start"); return;
  }
  if (client && !target && has(client, "stopCurrentSession:")) {
    send(client, "stopCurrentSession:", null); kept.record = false;
    log(TAG, "录屏 route RPControlCenterClient stop"); return;
  }
  const r = screenRecorder();
  if (r && target && has(r, "startRecordingWithHandler:")) {
    send(r, "startRecordingWithHandler:", null); kept.record = true;
    log(TAG, "录屏 route RPScreenRecorder start"); return;
  }
  if (r && !target && has(r, "stopRecordingAndSaveToCameraRoll:")) {
    send(r, "stopRecordingAndSaveToCameraRoll:", true); kept.record = false;
    log(TAG, "录屏 route RPScreenRecorder stop"); return;
  }
  log(TAG, "屏幕录制接口不可用，打开控制中心");
  openControlCenter();
}
function runSleepScene() {
  setDND(true); setLowPower(true); setSilent(true); setBrightnessLevel(0.15);
  log(TAG, "睡眠场景已开启");
}
function runDayScene() {
  setDND(false); setLowPower(false); setSilent(false); setBrightnessLevel(0.6);
  log(TAG, "日常场景已恢复");
}
function openSettingsPage(page) {
  try {
    const url = cls("NSURL").call("URLWithString:", "prefs:root=" + page);
    if (url) send(sb(), "openURL:options:completionHandler:", url, {}, null);
  } catch (e) {}
}
function cycleFlashlightLevel() {
  const light = shared("SBUIFlashlightController");
  if (!has(light, "setLevel:")) return;
  const cur = Number(light.level()) || 0;
  const next = cur >= 4 ? 0 : cur + 1;
  if (next === 0) { light.call("setLevel:", 0); send(light, "coolDown"); }
  else { send(light, "warmUp"); light.call("setLevel:", next); }
  log(TAG, "手电筒档位:", next);
}

function stepVolume(up) { send(send(sb(), "volumeControl"), "changeVolumeByDelta:", (up ? 1 : -1) / 16); }
function stepBrightness(step) {
  const c = cls("BrightnessSystemClient");
  if (!c) return;
  const level = clamp(cls("UIScreen").mainScreen().brightness() + step, 0, 1);
  send(kept.brightness = kept.brightness || c.new(), "setProperty:forKey:", level, "DisplayBrightness");
}

function closeBackgroundApps() {
  const switcher = shared("SBMainSwitcherControllerCoordinator");
  const list = send(switcher, "recentAppLayouts");
  const media = shared("SBMediaController");
  const playing = send(media, "nowPlayingApplication");
  const keepId = playing ? playing.bundleIdentifier() : null;
  const each = (a, f) => {
    if (Array.isArray(a)) a.forEach(f);
    else if (a && has(a, "count")) for (let i = 0, n = a.count(); i < n; i++) f(a.call("objectAtIndex:", i));
  };
  const ids = new Set();
  each(list, layout => each(send(layout, "allItems"), item => {
    const id = send(item, "bundleIdentifier");
    if (id && id !== keepId) ids.add(id);
  }));
  ids.forEach(id => send(switcher, "_deleteAppLayoutsMatchingBundleIdentifier:", id));
  log(TAG, `已清理后台 ${ids.size} 个 App`);
}

function openControlCenter() {
  const cc = onScene("controlCenterController");
  if (!cc) return;
  if (send(cc, "isPresented")) send(cc, "dismissAnimated:", true);
  else send(cc, "presentAnimated:", true);
}

function openNotificationCenter() {
  send(shared("SBCoverSheetPresentationManager", "sharedInstanceForMainDisplay"),
    "setCoverSheetPresented:animated:withCompletion:", true, true, null);
}

function activateSiri() {
  const c = cls("SiriSimpleActivationSource");
  if (!c) return;
  const source = c.new();
  after(0.4, () => send(source, "activateFromSource:", 1));
}

const REGISTRY = {
  dark:      { title: "深色", icon: "moon.fill", fn: toggleDarkMode, active: isDark, keepOpen: true },
  lowpower:  { title: "低电量", icon: "battery.25percent", fn: toggleLowPower, active: isLowPower, keepOpen: true },
  flash:     { title: "手电筒", icon: "flashlight.on.fill", fn: toggleFlashlight, active: isFlashOn, keepOpen: true },
  rotate:    { title: "旋转锁", icon: "lock.rotation", fn: toggleRotationLock, active: isRotateLocked, keepOpen: true },
  dnd:       { title: "勿扰", icon: "moon.zzz.fill", fn: toggleDND, active: isDNDOn, keepOpen: true },
  airplane:  { title: "飞行", icon: "airplane", fn: toggleAirplane, active: isAirplaneOn, keepOpen: true },
  wifi:      { title: "Wi-Fi", icon: "wifi", fn: toggleWiFi, active: isWiFiOn, keepOpen: true },
  bt:        { title: "蓝牙", icon: "dot.radiowaves.left.and.right", fn: toggleBT, active: isBTOn, keepOpen: true },
  silent:    { title: "静音", icon: "bell.slash.fill", fn: toggleSilent, active: isSilentOn, keepOpen: true },
  awake:     { title: "常亮", icon: "sun.max.trianglebadge.exclamationmark.fill", fn: toggleAwake, active: isAwakeOn, keepOpen: true },
  cellular:  { title: "蜂窝", icon: "antenna.radiowaves.left.and.right", fn: toggleCellular, active: isCellularOn, keepOpen: true },
  hotspot:   { title: "热点", icon: "personalhotspot", fn: toggleHotspot, active: isHotspotOn, keepOpen: true },
  nightshift:{ title: "夜览", icon: "eye.fill", fn: toggleNightShift, active: isNightShiftOn, keepOpen: true },

  killbg:    { title: "清后台", icon: "xmark.square.fill", fn: closeBackgroundApps },
  shot:      { title: "截屏", icon: "camera.viewfinder", fn: () => after(0.28, () => send(sb(), "takeScreenshot")) },
  cc:        { title: "控制中心", icon: "switch.2", fn: openControlCenter },
  nc:        { title: "通知中心", icon: "bell.badge.fill", fn: openNotificationCenter },
  switcher:  { title: "多任务", icon: "square.on.square", fn: () => send(onScene("switcherController"), "toggleMainSwitcherWithSource:animated:", 1, true) },
  lock:      { title: "锁屏", icon: "lock.fill", fn: () => send(sb(), "_simulateLockButtonPress") },
  spotlight: { title: "聚焦", icon: "magnifyingglass", fn: () => send(sb(), "_toggleSearch") },
  siri:      { title: "Siri", icon: "waveform.circle.fill", fn: activateSiri },
  power:     { title: "关机", icon: "power", fn: () => send(shared("SBMainWorkspace"), "presentPowerDownTransientOverlay") },

  volup:     { title: "音量+", icon: "speaker.plus.fill", fn: () => stepVolume(true), keepOpen: true },
  voldown:   { title: "音量-", icon: "speaker.minus.fill", fn: () => stepVolume(false), keepOpen: true },
  briup:     { title: "亮度+", icon: "sun.max.fill", fn: () => stepBrightness(1 / 12), keepOpen: true },
  bridown:   { title: "亮度-", icon: "sun.min.fill", fn: () => stepBrightness(-1 / 12), keepOpen: true },
  play:      { title: "播/停", icon: "playpause.fill", fn: () => send(shared("SBMediaController"), "togglePlayPauseForEventSource:", 0), keepOpen: true },
  next:      { title: "下一曲", icon: "forward.fill", fn: () => send(shared("SBMediaController"), "changeTrack:eventSource:", 1, 0), keepOpen: true },
  prev:      { title: "上一曲", icon: "backward.fill", fn: () => send(shared("SBMediaController"), "changeTrack:eventSource:", -1, 0), keepOpen: true },
  record:    { title: "录屏", icon: "record.circle", fn: toggleScreenRecord, active: isRecordingOn },
  scene_sleep:{ title: "睡眠场景", icon: "bed.double.fill", fn: runSleepScene, keepOpen: true },
  scene_day: { title: "日常场景", icon: "sunrise.fill", fn: runDayScene, keepOpen: true },

  q1: { custom: true, labelKey: "q1Label", targetKey: "q1Target", fallback: "设置", icon: "gearshape.fill" },
  q2: { custom: true, labelKey: "q2Label", targetKey: "q2Target", fallback: "相机", icon: "camera.fill" },
  q3: { custom: true, labelKey: "q3Label", targetKey: "q3Target", fallback: "快捷指令", icon: "bolt.fill" },
  q4: { custom: true, labelKey: "q4Label", targetKey: "q4Target", fallback: "指令4", icon: "sparkles" },
  q5: { custom: true, labelKey: "q5Label", targetKey: "q5Target", fallback: "应用5", icon: "app.badge.fill" },
};

const DEFAULT_ORDER = [
  "wifi", "bt", "dark", "lowpower",
  "flash", "rotate", "dnd", "silent",
  "airplane", "awake", "killbg", "shot",
  "volup", "voldown", "briup", "bridown",
  "play", "next", "cc", "lock",
  "q1", "q2", "q3", "q4", "q5",
  "cellular", "hotspot", "nightshift", "record", "scene_sleep", "scene_day",
];

function getSavedSlot(slotId) {
  if (!state) return null;
  try {
    const raw = state.objectForKey_("slot_" + slotId);
    if (!raw) return null;
    const obj = JSON.parse(String(raw));
    if (obj && obj.id) return obj;
  } catch (e) {}
  return null;
}

function saveSlot(slotId, bundleId, name) {
  if (!state) return;
  try {
    state.call("setObject:forKey:", JSON.stringify({ id: String(bundleId), name: String(name || bundleId) }), "slot_" + slotId);
  } catch (e) {}
}

function clearSlot(slotId) {
  if (!state) return;
  try { state.call("removeObjectForKey:", "slot_" + slotId); } catch (e) {}
}

function loadAppList(key) {
  if (!state) return [];
  try {
    const raw = state.objectForKey_(key);
    if (!raw) return [];
    const arr = JSON.parse(String(raw));
    if (!Array.isArray(arr)) return [];
    return arr.filter(a => a && a.id).map(a => ({ id: String(a.id), name: String(a.name || a.id) }));
  } catch (e) { return []; }
}
function saveAppList(key, arr) {
  if (!state) return;
  try { state.call("setObject:forKey:", JSON.stringify(arr), key); } catch (e) {}
}
function getFavApps() { if (!favCache) favCache = loadAppList("favApps"); return favCache; }
function saveFavApps(arr) { favCache = arr; saveAppList("favApps", arr); }
function isFavApp(id) { return getFavApps().some(a => a.id === id); }
function toggleFavApp(app) {
  const list = getFavApps().slice();
  const i = list.findIndex(a => a.id === app.id);
  if (i >= 0) { list.splice(i, 1); saveFavApps(list); return false; }
  list.push({ id: app.id, name: app.name || app.id }); saveFavApps(list); return true;
}
function getAutoHideApps() { if (!autoHideCache) autoHideCache = loadAppList("autoHideApps"); return autoHideCache; }
function saveAutoHideApps(arr) { autoHideCache = arr; saveAppList("autoHideApps", arr); }
function isAutoHiddenId(id) { return getAutoHideApps().some(a => a.id === id); }
function toggleAutoHideApp(app) {
  const list = getAutoHideApps().slice();
  const i = list.findIndex(a => a.id === app.id);
  if (i >= 0) { list.splice(i, 1); saveAutoHideApps(list); return false; }
  list.push({ id: app.id, name: app.name || app.id }); saveAutoHideApps(list); return true;
}

function getAllRegistryIds() {
  return Object.keys(REGISTRY);
}

function getSavedLayout() {
  if (!state) return null;
  try {
    const raw = state.objectForKey_("savedLayout");
    if (!raw) return null;
    const arr = JSON.parse(String(raw));
    if (!Array.isArray(arr) || !arr.length) return null;
    const seen = new Set();
    const clean = [];
    for (const entry of arr) {
      if (entry && entry.id && REGISTRY[entry.id] && !seen.has(entry.id)) {
        seen.add(entry.id);
        clean.push({ id: entry.id, hidden: !!entry.hidden });
      }
    }
    // Append any newly added registry IDs automatically
    for (const id of getAllRegistryIds()) {
      if (!seen.has(id)) clean.push({ id, hidden: !DEFAULT_ORDER.includes(id) });
    }
    return clean;
  } catch (e) {}
  return null;
}

function saveLayout(arr) {
  if (!state) return;
  try { state.call("setObject:forKey:", JSON.stringify(arr), "savedLayout"); } catch (e) {}
}

function clearLayout() {
  if (!state) return;
  try { state.call("removeObjectForKey:", "savedLayout"); } catch (e) {}
}

function currentLayoutForEditor() {
  const saved = getSavedLayout();
  if (saved) return saved.map(x => ({ id: x.id, hidden: !!x.hidden }));
  const defSet = new Set(DEFAULT_ORDER);
  const out = DEFAULT_ORDER.filter(id => REGISTRY[id]).map(id => ({ id, hidden: false }));
  for (const id of getAllRegistryIds()) {
    if (!defSet.has(id)) out.push({ id, hidden: true });
  }
  return out;
}

function editorLabelForId(id) {
  const def = REGISTRY[id];
  if (!def) return id;
  if (def.custom) {
    const s = getSavedSlot(id);
    if (s && s.name) return `${id.toUpperCase()} · ${s.name}`;
    return `${id.toUpperCase()} · ${labelForDef(id, def)}`;
  }
  return labelForDef(id, def);
}

function resolveItemList() {
  const savedLayout = getSavedLayout();
  let ids;
  if (savedLayout) {
    ids = savedLayout.filter(x => !x.hidden).map(x => x.id);
  } else {
    const raw = String(pref("customOrder") || "").trim();
    ids = raw
      ? raw.split(/[,，\s;；]+/).map(s => s.trim().toLowerCase()).filter(id => REGISTRY[id])
      : DEFAULT_ORDER;
  }

  const list = [];
  for (const id of ids) {
    const def = REGISTRY[id];
    if (!def) continue;
    if (def.custom) {
      const saved = getSavedSlot(id);
      if (saved) {
        list.push({
          id,
          title: saved.name || saved.id,
          icon: def.icon,
          appImage: appIconFor(saved.id),
          customBundleId: saved.id,
          targetKey: def.targetKey,
        });
        continue;
      }
      const target = String(pref(def.targetKey) || "").trim();
      const label = String(pref(def.labelKey) || "").trim();
      if (!target && !label) continue;
      const res = resolveTarget(target);
      const appImg = res.kind === "app" ? appIconFor(res.bundleId) : null;
      const displayTitle = label
        ? localizedCustomLabel(label)
        : (res.kind === "app" && res.name ? res.name : (res.kind === "shortcut" && res.name ? res.name : labelForDef(id, def)));
      list.push({
        id,
        title: displayTitle,
        icon: res.kind === "shortcut" ? "bolt.circle.fill" : def.icon,
        appImage: appImg,
        targetKey: def.targetKey,
      });
    } else {
      list.push({ id, ...def, title: labelForDef(id, def) });
    }
  }
  if (pref("showFavorites") !== false) {
    for (const fav of getFavApps()) {
      list.push({ id: "fav." + fav.id, title: fav.name, icon: "star.fill", appImage: appIconFor(fav.id), customBundleId: fav.id, isFav: true });
    }
  }
  return list.length ? list : DEFAULT_ORDER.filter(id => !REGISTRY[id].custom).map(id => ({ id, ...REGISTRY[id], title: labelForDef(id, REGISTRY[id]) }));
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

function addGesture(kind, name, view) {
  const g = make(kind).call("initWithTarget:action:", ui.target, ACTION);
  g.setName_(PREFIX + name);
  view.addGestureRecognizer_(g);
  return g;
}

function refreshActiveColors() {
  const accent = accentUIColor();
  const th = themeColors();
  const white = color("whiteColor");

  for (const b of buttons) {
    if (b.isRecent) continue;
    const active = b.item.active ? !!b.item.active() : false;
    b.view.setBackgroundColor_(active ? accent : th.tileBg);
    if (b.img && !b.item.appImage) b.img.setTintColor_(active ? white : th.fg);
    if (b.lbl) b.lbl.setTextColor_(active ? white : th.fg);
  }
}

function refreshBatteryLabel() {
  if (!ui || !ui.batteryLabel) return;
  try {
    const bat = readBattery();
    const th = themeColors();
    ui.batteryLabel.setText_((bat.charging ? "⚡" : "") + (bat.pct >= 0 ? bat.pct + "%" : "--%"));
    ui.batteryLabel.setTextColor_(bat.charging ? color("systemGreenColor") : (bat.pct >= 0 && bat.pct <= 20 ? color("systemRedColor") : th.sub));
  } catch (e) {}
}
function refreshRecentsOnOpen() {
  if (pref("showRecents") === false) return true;
  const current = buttons.filter(b => b.isRecent);
  if (!current.length) return true;
  const limit = clamp(Number(pref("recentCount")) || 4, 3, 6);
  const recents = getRecentApps(limit);
  if (recents.length !== current.length) return false;
  for (let i = 0; i < recents.length; i++) {
    const b = current[i], a = recents[i];
    b.item = { bundleId: a.id, name: a.name };
    if (b.nameLabel) b.nameLabel.setText_(a.name);
    const img = appIconFor(a.id);
    if (img && b.imgView) b.imgView.setImage_(img);
    else if (img && !b.imgView) return false;
  }
  return true;
}

function updateSliderVisual(kind, ratio) {
  const r = clamp(ratio, 0, 1);
  const pctText = Math.round(r * 100) + "%";
  if (kind === "bri" && ui && ui.briFill && ui.briTrack) {
    const f = ui.briTrack.bounds();
    ui.briFill.setFrame_([0, 0, Math.max(f[3], f[2] * r), f[3]]);
    if (ui.briPct) ui.briPct.setText_(pctText);
  } else if (kind === "vol" && ui && ui.volFill && ui.volTrack) {
    const f = ui.volTrack.bounds();
    ui.volFill.setFrame_([0, 0, Math.max(f[3], f[2] * r), f[3]]);
    if (ui.volPct) ui.volPct.setText_(pctText);
  }
}

function isCurrentAppAutoHidden() {
  try {
    const front = send(sb(), "_accessibilityFrontMostApplication");
    if (!front) return false;
    const bidRaw = String(send(front, "bundleIdentifier") || "");
    if (bidRaw && isAutoHiddenId(bidRaw)) return true;
    if (!pref("enableAutoHide")) return false;
    const raw = String(pref("hideApps") || "").trim();
    if (!raw) return false;
    const list = raw.split(/[,，\n;；]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
    if (!list.length) return false;
    const bid = bidRaw.toLowerCase();
    const dname = String(send(front, "displayName") || "").toLowerCase();
    return list.some(x => (bid && (bid === x || bid.includes(x))) || (dname && dname.includes(x)));
  } catch (e) {
    return false;
  }
}

function runQuickAction(id) {
  const def = REGISTRY[id];
  if (def && def.fn) {
    tick();
    def.fn();
  }
}

function resetPanelState() {
  currentTab = "all";
  handleY = H * 0.42;
  if (state) state.call("setDouble:forKey:", handleY, "handleY");
  placeHandle(handleY);
  if (isOpen) buildPanelButtons();
  tick();
  log(TAG, isEn() ? "Layout reset" : "已重置布局与位置");
}

function clearPanelChrome() {
  buttons.forEach(b => b.view.removeFromSuperview());
  buttons.length = 0;
  if (ui.extraViews) { ui.extraViews.forEach(v => v.removeFromSuperview()); ui.extraViews.length = 0; }
  else ui.extraViews = [];
  if (ui.titleLabel) { ui.titleLabel.removeFromSuperview(); ui.titleLabel = null; }
  if (ui.recentSep) { ui.recentSep.removeFromSuperview(); ui.recentSep = null; }
  if (ui.recentTitle) { ui.recentTitle.removeFromSuperview(); ui.recentTitle = null; }
  ui.briTrack = null; ui.briFill = null; ui.briPct = null;
  ui.volTrack = null; ui.volFill = null; ui.volPct = null;
  ui.batteryLabel = null; ui.slotPills = null;
  ui.pickerTitle = null; ui.pickerClearLabel = null;
  ui.activeScroll = null; ui.activeScrollKind = null;
}

function filterByTab(items, useTabs) {
  if (!useTabs || currentTab === "all") return items;
  if (currentTab === "toggles") return items.filter(it => TOGGLE_IDS.has(it.id));
  if (currentTab === "actions") return items.filter(it => ACTION_IDS.has(it.id));
  if (currentTab === "apps") return items.filter(it => APP_IDS.has(it.id) || it.isFav);
  return items;
}

function pickerModeTitle() {
  if (pickerSlot === "fav") return isEn() ? "Favorites (tap to add/remove)" : "收藏 App（点选添加/取消）";
  if (pickerSlot === "hide") return isEn() ? "Auto-Hide Apps (tap to toggle)" : "自动隐藏名单（点选开关）";
  return isEn() ? "Pick App" : "选择 App";
}
function pickerSelected(app) {
  if (!app) return false;
  if (pickerSlot === "fav") return isFavApp(app.id);
  if (pickerSlot === "hide") return isAutoHiddenId(app.id);
  const saved = getSavedSlot(pickerSlot);
  return !!(saved && saved.id === app.id);
}
function refreshPickerPills() {
  if (!ui || !ui.slotPills) return;
  const accent = accentUIColor();
  const th = themeColors();
  for (const pill of ui.slotPills) {
    const active = pickerSlot === pill.sk;
    pill.view.setBackgroundColor_(active ? accent : th.tileBg);
    let txt = pill.baseLabel;
    if (SLOT_KEYS.includes(pill.sk)) { if (getSavedSlot(pill.sk)) txt += "•"; }
    else if (pill.sk === "fav") { const n = getFavApps().length; if (n) txt += n; }
    else if (pill.sk === "hide") { const n = getAutoHideApps().length; if (n) txt += n; }
    pill.label.setText_(txt);
    pill.label.setTextColor_(active ? color("whiteColor") : th.fg);
  }
  if (ui.pickerTitle) ui.pickerTitle.setText_(pickerModeTitle());
  if (ui.pickerClearLabel) ui.pickerClearLabel.setText_(
    (pickerSlot === "fav" || pickerSlot === "hide") ? (isEn() ? "Clear All" : "清空") : (isEn() ? "Clear" : "清除"));
}
function refreshPickerBadges() {
  for (let i = 0; i < pickerTiles.length; i++) {
    const t = pickerTiles[i];
    if (t && t.badge) t.badge.setHidden_(!pickerSelected(pickerApps[i]));
  }
}

function buildAppPickerUI(thTheme, pad, gap, radius) {
  const accent = accentUIColor();
  let curY = pad;

  // Header: Back + Title + Clear
  const backBtn = make("UIView").initWithFrame_([pad, curY - 1, 52, 22]);
  backBtn.setBackgroundColor_(thTheme.tileBg);
  backBtn.layer().setCornerRadius_(11);
  backBtn.addSubview_(makeLabel(isEn() ? "‹ Back" : "‹ 返回", 11.5, 0.5, thTheme.fg, [0, 0, 52, 22]));
  addGesture("UITapGestureRecognizer", "pickback", backBtn);
  ui.content.addSubview_(backBtn);
  ui.extraViews.push(backBtn);

  const ttl = makeLabel(pickerModeTitle(), 12, 0.6, thTheme.fg, [pad + 56, curY, panelW - pad * 2 - 112, 20]);
  ui.content.addSubview_(ttl);
  ui.extraViews.push(ttl);
  ui.pickerTitle = ttl;

  const clrBtn = make("UIView").initWithFrame_([panelW - pad - 48, curY - 1, 48, 22]);
  clrBtn.setBackgroundColor_(thTheme.tileBg);
  clrBtn.layer().setCornerRadius_(11);
  const clrLbl = makeLabel(isEn() ? "Clear" : "清除", 11, 0.45, color("systemRedColor"), [0, 0, 48, 22]);
  clrBtn.addSubview_(clrLbl);
  ui.pickerClearLabel = clrLbl;
  addGesture("UITapGestureRecognizer", "pickclr", clrBtn);
  ui.content.addSubview_(clrBtn);
  ui.extraViews.push(clrBtn);
  curY += 30;

  // Mode pills: q1..q5 slots + favorites (★) + auto-hide list (⊘), switched in place
  const modes = SLOT_KEYS.concat(["fav", "hide"]);
  const baseLabels = { fav: "★", hide: "⊘" };
  const sw = (panelW - pad * 2 - gap * 0.5 * (modes.length - 1)) / modes.length;
  ui.slotPills = [];
  for (let i = 0; i < modes.length; i++) {
    const sk = modes[i];
    const sv = make("UIView").initWithFrame_([pad + i * (sw + gap * 0.5), curY, sw, 26]);
    sv.layer().setCornerRadius_(10);
    const baseLabel = baseLabels[sk] || sk.toUpperCase();
    const lbl = makeLabel(baseLabel, 11, 0.55, thTheme.fg, [0, 0, sw, 26]);
    sv.addSubview_(lbl);
    addGesture("UITapGestureRecognizer", "pickslot." + sk, sv);
    ui.content.addSubview_(sv);
    ui.extraViews.push(sv);
    ui.slotPills.push({ sk, view: sv, label: lbl, baseLabel });
  }
  refreshPickerPills();
  curY += 34;

  // Scrollable 4-column grid of installed apps, tiles built in batches
  readHiddenIds();
  const rawList = ensureAppsLoaded() || [];
  pickerApps = rawList
    .filter(a => a && a.id && !hiddenIds.includes(a.id))
    .slice()
    .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
  const showList = pickerApps;

  const viewH = Math.min(360, Math.max(220, H - 220));
  const scroll = make("UIScrollView").initWithFrame_([pad, curY, panelW - pad * 2, viewH]);
  scroll.setShowsVerticalScrollIndicator_(true);
  try { send(scroll, "setDelaysContentTouches:", false); } catch (e) {}
  ui.activeScroll = scroll;
  ui.activeScrollKind = "picker";

  const cols = 4;
  const cw = (panelW - pad * 2 - gap * (cols - 1)) / cols;
  const ch = 64;
  const rows = Math.ceil(showList.length / cols);
  pickerTiles = new Array(showList.length);
  const buildTile = (i) => {
    const app = showList[i];
    const r = Math.floor(i / cols);
    const c = i % cols;
    const tile = make("UIView").initWithFrame_([c * (cw + gap), r * (ch + 6), cw, ch]);
    tile.setBackgroundColor_(thTheme.tileBg);
    tile.layer().setCornerRadius_(12);
    const iconImg = appIconFor(app.id);
    if (iconImg) {
      const iv = make("UIImageView").initWithImage_(iconImg);
      iv.setFrame_([(cw - 32) / 2, 7, 32, 32]);
      iv.setClipsToBounds_(true);
      iv.layer().setCornerRadius_(8);
      iv.setContentMode_(1);
      tile.addSubview_(iv);
    }
    const nm = String(app.name || app.id).slice(0, 8);
    tile.addSubview_(makeLabel(nm, 9.5, 0.35, thTheme.fg, [2, 43, cw - 4, 15]));
    const badge = make("UIView").initWithFrame_([cw - 20, 4, 16, 16]);
    badge.setBackgroundColor_(accent);
    badge.layer().setCornerRadius_(8);
    badge.addSubview_(makeLabel("✓", 10, 0.7, color("whiteColor"), [0, 0, 16, 16]));
    badge.setHidden_(!pickerSelected(app));
    tile.addSubview_(badge);
    addGesture("UITapGestureRecognizer", "pickapp." + i, tile);
    scroll.addSubview_(tile);
    pickerTiles[i] = { tile, badge };
  };
  const gen = ++pickerBuildGen;
  const firstBatch = Math.min(showList.length, 48);
  for (let i = 0; i < firstBatch; i++) buildTile(i);
  if (showList.length > firstBatch) {
    const step = (start) => {
      if (gen !== pickerBuildGen || !pickerMode) return;
      const end = Math.min(showList.length, start + 48);
      for (let i = start; i < end; i++) buildTile(i);
      if (end < showList.length) after(0.02, () => step(end));
    };
    after(0.02, () => step(firstBatch));
  }
  const contentH = Math.max(viewH, rows * (ch + 6));
  scroll.setContentSize_([panelW - pad * 2, contentH]);
  ui.content.addSubview_(scroll);
  ui.extraViews.push(scroll);
  if (pickerScrollY > 0) {
    try { send(scroll, "setContentOffset:", [0, Math.min(pickerScrollY, Math.max(0, contentH - viewH))]); } catch (e) {}
  }

  curY += viewH + pad;
  panelH = curY;
  ui.card.layer().setCornerRadius_(radius);
  placePanel();
}

function buildLayoutEditorUI(thTheme, pad, gap, radius) {
  const accent = accentUIColor();
  let curY = pad;

  const doneBtn = make("UIView").initWithFrame_([pad, curY - 1, 56, 22]);
  doneBtn.setBackgroundColor_(accent);
  doneBtn.layer().setCornerRadius_(11);
  doneBtn.addSubview_(makeLabel(isEn() ? "Done" : "完成", 11.5, 0.65, color("whiteColor"), [0, 0, 56, 22]));
  addGesture("UITapGestureRecognizer", "laydone", doneBtn);
  ui.content.addSubview_(doneBtn);
  ui.extraViews.push(doneBtn);

  const ttl = makeLabel(isEn() ? "Edit Layout" : "编辑布局", 13, 0.6, thTheme.fg, [pad + 60, curY, panelW - pad * 2 - 120, 20]);
  ui.content.addSubview_(ttl);
  ui.extraViews.push(ttl);

  const defBtn = make("UIView").initWithFrame_([panelW - pad - 52, curY - 1, 52, 22]);
  defBtn.setBackgroundColor_(thTheme.tileBg);
  defBtn.layer().setCornerRadius_(11);
  defBtn.addSubview_(makeLabel(isEn() ? "Reset" : "默认", 11, 0.5, thTheme.sub, [0, 0, 52, 22]));
  addGesture("UITapGestureRecognizer", "layreset", defBtn);
  ui.content.addSubview_(defBtn);
  ui.extraViews.push(defBtn);
  curY += 32;

  const viewH = Math.min(390, Math.max(240, H - 220));
  const scroll = make("UIScrollView").initWithFrame_([pad, curY, panelW - pad * 2, viewH]);
  scroll.setShowsVerticalScrollIndicator_(true);
  try { send(scroll, "setDelaysContentTouches:", false); } catch (e) {}
  ui.activeScroll = scroll;
  ui.activeScrollKind = "layout";

  const rowW = panelW - pad * 2;
  const rowH = 38;
  const rowGap = 5;
  for (let i = 0; i < layoutDraft.length; i++) {
    const entry = layoutDraft[i];
    const rv = make("UIView").initWithFrame_([0, i * (rowH + rowGap), rowW, rowH]);
    rv.setBackgroundColor_(thTheme.tileBg);
    rv.layer().setCornerRadius_(10);
    rv.setAlpha_(entry.hidden ? 0.52 : 1.0);

    // Eye toggle button (left)
    const eye = make("UIView").initWithFrame_([5, 6, 30, 26]);
    eye.setBackgroundColor_(entry.hidden ? color("clearColor") : accent);
    eye.layer().setCornerRadius_(8);
    eye.addSubview_(makeLabel(entry.hidden ? "○" : "✓", 12, 0.7, entry.hidden ? thTheme.sub : color("whiteColor"), [0, 0, 30, 26]));
    addGesture("UITapGestureRecognizer", "laytog." + i, eye);
    rv.addSubview_(eye);

    // Title
    const lbl = makeLabel(editorLabelForId(entry.id), 12, 0.45, thTheme.fg, [42, 0, rowW - 110, rowH]);
    lbl.setTextAlignment_(0);
    rv.addSubview_(lbl);

    // Up button
    const up = make("UIView").initWithFrame_([rowW - 64, 6, 28, 26]);
    up.setBackgroundColor_(thTheme.track);
    up.layer().setCornerRadius_(8);
    up.addSubview_(makeLabel("▲", 10, 0.6, i === 0 ? thTheme.sub : thTheme.fg, [0, 0, 28, 26]));
    if (i > 0) addGesture("UITapGestureRecognizer", "layup." + i, up);
    rv.addSubview_(up);

    // Down button
    const dn = make("UIView").initWithFrame_([rowW - 32, 6, 28, 26]);
    dn.setBackgroundColor_(thTheme.track);
    dn.layer().setCornerRadius_(8);
    dn.addSubview_(makeLabel("▼", 10, 0.6, i === layoutDraft.length - 1 ? thTheme.sub : thTheme.fg, [0, 0, 28, 26]));
    if (i < layoutDraft.length - 1) addGesture("UITapGestureRecognizer", "laydn." + i, dn);
    rv.addSubview_(dn);

    scroll.addSubview_(rv);
  }
  const layoutContentH = Math.max(viewH, layoutDraft.length * (rowH + rowGap));
  scroll.setContentSize_([rowW, layoutContentH]);
  ui.content.addSubview_(scroll);
  if (layoutScrollY > 0) {
    try { send(scroll, "setContentOffset:", [0, Math.min(layoutScrollY, Math.max(0, layoutContentH - viewH))]); } catch (e) {}
  }
  ui.extraViews.push(scroll);

  curY += viewH + pad;
  panelH = curY;
  ui.card.layer().setCornerRadius_(radius);
  placePanel();
}

function buildPanelButtons() {
  if (ui && ui.activeScroll && ui.activeScrollKind) {
    try {
      const off = ui.activeScroll.contentOffset();
      if (off && off.length >= 2) {
        if (ui.activeScrollKind === "picker" && pickerMode) pickerScrollY = Math.max(0, off[1]);
        if (ui.activeScrollKind === "layout" && layoutMode) layoutScrollY = Math.max(0, off[1]);
      }
    } catch (e) {}
  }
  pickerBuildGen++;
  clearPanelChrome();

  const thTheme = themeColors();
  ui.card.setBackgroundColor_(thTheme.isLiquid ? color("clearColor") : thTheme.cardBg);
  try {
    if (thTheme.isLiquid) {
      ui.card.setEffect_(makeGlassEffect(thTheme.isClear));
    } else {
      ui.card.setEffect_(thTheme.showBlur ? cls("UIBlurEffect").call("effectWithStyle:", 8) : null);
    }
  } catch (e) {}
  // No inner black frostView box — let true full-bleed rounded UIGlassEffect shine cleanly!
  const cols = clamp(Number(pref("columns")) || 4, 3, 5);
  panelW = clamp(Number(pref("panelWidth")) || 290, 220, Math.min(350, W - 28));
  ui.frostView = null;
  if (thTheme.isLiquid) {
    // Subtle top specular highlight rim for Liquid Glass (zero CGColor risk)
    try {
      const sheen = make("UIView").initWithFrame_([22, 1, Math.max(40, panelW - 44), 1]);
      sheen.setBackgroundColor_(color("whiteColor").call("colorWithAlphaComponent:", thTheme.isClear ? 0.55 : 0.42));
      sheen.setUserInteractionEnabled_(false);
      ui.content.addSubview_(sheen);
      ui.extraViews.push(sheen);
    } catch (e) {}
  }
  const iconOnly = pref("iconOnly") === true;
  const rawTh = clamp(Number(pref("tileHeight")) || 58, 42, 72);
  let th = iconOnly ? Math.min(rawTh, 46) : rawTh;
  const radius = clamp(Number(pref("cornerRadius")) || 24, 14, 34);
  const pad = 12;
  let gap = 8;

  if (pickerMode) {
    buildAppPickerUI(thTheme, pad, gap, radius);
    return;
  }
  if (layoutMode) {
    buildLayoutEditorUI(thTheme, pad, gap, radius);
    return;
  }

  const rawTitle = String(pref("panelTitle") || "").trim();
  const titleText = rawTitle ? localizedCustomLabel(rawTitle) : "";
  const showBattery = pref("showBattery") !== false;
  const useTabs = pref("useTabs") === true;
  const showSliders = pref("showSliders") !== false;

  let curY = pad;
  // ---- Top Header: Title + Edit Layout (✎) + App Picker (+) + Reset Btn + Live Battery ----
  const showResetBtn = pref("showResetBtn") !== false;
  const showAppPicker = pref("showAppPicker") !== false;
  const showLayoutBtn = pref("showLayoutBtn") !== false;
  if (titleText || showBattery || showResetBtn || showAppPicker || showLayoutBtn) {
    const rightReserve = (showBattery ? 64 : 0) + (showResetBtn ? 28 : 0) + (showAppPicker ? 28 : 0) + (showLayoutBtn ? 28 : 0);
    if (titleText) {
      ui.titleLabel = makeLabel(titleText, 13, 0.55, thTheme.sub, [pad, curY - 1, panelW - pad * 2 - rightReserve, 18]);
      ui.titleLabel.setTextAlignment_((showBattery || showResetBtn || showAppPicker || showLayoutBtn) ? 0 : 1);
      ui.content.addSubview_(ui.titleLabel);
    }
    if (showLayoutBtn) {
      const lx = panelW - pad - (showBattery ? 62 : 0) - (showResetBtn ? 28 : 0) - (showAppPicker ? 28 : 0) - 24;
      const lb = make("UIView").initWithFrame_([lx, curY - 2, 22, 20]);
      lb.setBackgroundColor_(thTheme.tileBg);
      lb.layer().setCornerRadius_(10);
      lb.addSubview_(makeLabel("✎", 11, 0.6, thTheme.fg, [0, 0, 22, 20]));
      addGesture("UITapGestureRecognizer", "layopen", lb);
      ui.content.addSubview_(lb);
      ui.extraViews.push(lb);
    }
    if (showAppPicker) {
      const px = panelW - pad - (showBattery ? 62 : 0) - (showResetBtn ? 28 : 0) - 24;
      const pb = make("UIView").initWithFrame_([px, curY - 2, 22, 20]);
      pb.setBackgroundColor_(thTheme.tileBg);
      pb.layer().setCornerRadius_(10);
      pb.addSubview_(makeLabel("+", 13, 0.65, thTheme.fg, [0, -1, 22, 20]));
      addGesture("UITapGestureRecognizer", "pickopen", pb);
      ui.content.addSubview_(pb);
      ui.extraViews.push(pb);
    }
    if (showResetBtn) {
      const rx = panelW - pad - (showBattery ? 62 : 0) - 24;
      const rb = make("UIView").initWithFrame_([rx, curY - 2, 22, 20]);
      rb.setBackgroundColor_(thTheme.tileBg);
      rb.layer().setCornerRadius_(10);
      const rl = makeLabel("↺", 12, 0.6, thTheme.sub, [0, 0, 22, 20]);
      rb.addSubview_(rl);
      addGesture("UITapGestureRecognizer", "reset", rb);
      ui.content.addSubview_(rb);
      ui.extraViews.push(rb);
    }
    if (showBattery) {
      const bat = readBattery();
      const batColor = bat.charging ? color("systemGreenColor") : (bat.pct >= 0 && bat.pct <= 20 ? color("systemRedColor") : thTheme.sub);
      const batText = (bat.charging ? "⚡" : "") + (bat.pct >= 0 ? bat.pct + "%" : "--%");
      const bl = makeLabel(batText, 11.5, 0.6, batColor, [panelW - pad - 58, curY - 1, 58, 18]);
      bl.setTextAlignment_(2);
      ui.content.addSubview_(bl);
      ui.extraViews.push(bl);
      ui.batteryLabel = bl;
    }
    curY += 24;
  }

  // ---- Optional Category Tabs ----
  if (useTabs) {
    const tabH = 26;
    const tabW = (panelW - pad * 2 - gap * 0.5 * (TAB_KEYS.length - 1)) / TAB_KEYS.length;
    const accent = accentUIColor();
    for (let t = 0; t < TAB_KEYS.length; t++) {
      const k = TAB_KEYS[t];
      const active = currentTab === k;
      const tv = make("UIView").initWithFrame_([pad + t * (tabW + gap * 0.5), curY, tabW, tabH]);
      tv.layer().setCornerRadius_(13);
      tv.setBackgroundColor_(active ? accent : thTheme.tileBg);
      const tl = makeLabel(tabLabel(k), 10.5, active ? 0.65 : 0.35, active ? color("whiteColor") : thTheme.fg, [2, 0, tabW - 4, tabH]);
      tv.addSubview_(tl);
      addGesture("UITapGestureRecognizer", "tab." + k, tv);
      ui.content.addSubview_(tv);
      ui.extraViews.push(tv);
    }
    curY += tabH + 10;
  }

  // ---- Main Grid ----
  const allItems = resolveItemList();
  const items = filterByTab(allItems, useTabs);
  const rows = items.length ? Math.ceil(items.length / cols) : 0;
  const topY = curY;

  // Height cap: shrink tiles first, then make the grid itself scrollable
  const showRecents = pref("showRecents") !== false;
  const recentLimit = clamp(Number(pref("recentCount")) || 4, 3, 6);
  const recents = showRecents ? getRecentApps(recentLimit) : [];
  const maxPanelH = Math.max(320, H - 96);
  const fixedH = topY + (showSliders ? 38 : 0) + (recents.length ? 86 : 0) + pad;
  let gridH = rows ? rows * th + (rows - 1) * gap : 0;
  let gridScroll = null, gridScrollH = gridH;
  if (gridH > 0 && fixedH + gridH > maxPanelH) {
    const avail = Math.max(140, maxPanelH - fixedH);
    const shrunk = Math.floor((avail - (rows - 1) * gap) / rows);
    th = Math.max(42, Math.min(th, shrunk));
    gridH = rows * th + (rows - 1) * gap;
    if (gridH > avail) {
      gridScrollH = avail;
      gridScroll = make("UIScrollView").initWithFrame_([pad, topY, panelW - pad * 2, avail]);
      gridScroll.setShowsVerticalScrollIndicator_(true);
      try { send(gridScroll, "setDelaysContentTouches:", false); } catch (e) {}
      gridScroll.setContentSize_([panelW - pad * 2, gridH]);
      ui.content.addSubview_(gridScroll);
      ui.extraViews.push(gridScroll);
    } else {
      gridScrollH = gridH;
    }
  }
  const gridParent = gridScroll || ui.content;

  const tw = (panelW - pad * 2 - gap * (cols - 1)) / cols;
  const iconSize = iconOnly ? 21 : (th >= 56 ? 20 : 17);
  const fontSize = cols >= 5 ? 9.5 : 10.5;

  for (let i = 0; i < items.length; i++) {
    const r = Math.floor(i / cols), c = i % cols;
    const x = (gridScroll ? 0 : pad) + c * (tw + gap);
    const y = (gridScroll ? 0 : topY) + r * (th + gap);
    const frame = [x, y, tw, th];
    const item = items[i];

    const tile = make("UIView").initWithFrame_(frame);
    tile.setBackgroundColor_(thTheme.tileBg);
    tile.layer().setCornerRadius_(Math.min(16, radius - 6));
    tile.setTag_(TAG_BASE + i);

    let img;
    if (item.appImage) {
      const appSz = iconOnly ? Math.min(30, th - 12) : Math.min(28, th - 26);
      img = make("UIImageView").initWithImage_(item.appImage);
      img.setContentMode_(1);
      img.setClipsToBounds_(true);
      img.layer().setCornerRadius_(Math.round(appSz * 0.24));
      img.setFrame_([(tw - appSz) / 2, iconOnly ? (th - appSz) / 2 : Math.max(5, Math.round((th - 20 - appSz) / 2)), appSz, appSz]);
    } else {
      img = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", item.icon));
      img.setTintColor_(thTheme.fg);
      img.setContentMode_(1);
      img.setFrame_([(tw - iconSize) / 2, iconOnly ? (th - iconSize) / 2 : Math.round(th * 0.16), iconSize, iconSize]);
    }
    tile.addSubview_(img);

    let lbl = null;
    if (!iconOnly) {
      lbl = makeLabel(item.title, fontSize, 0.25, thTheme.fg, [2, th - 20, tw - 4, 15]);
      tile.addSubview_(lbl);
    }

    addGesture("UITapGestureRecognizer", "btn." + i, tile);
    if (pref("enableTileLongPress") !== false) {
      const lg = addGesture("UILongPressGestureRecognizer", "btnlong." + i, tile);
      send(lg, "setMinimumPressDuration:", 0.45);
    }
    gridParent.addSubview_(tile);
    buttons.push({ idx: i, view: tile, img, lbl, item, isRecent: false });
  }
  if (rows > 0) curY = topY + gridScrollH;

  // ---- Optional Brightness & Volume Pill Sliders ----
  if (showSliders) {
    curY += 10;
    const sH = 28;
    const sW = (panelW - pad * 2 - gap) / 2;
    const accent = accentUIColor();

    const showSliderPct = pref("showSliderPct") !== false;
    const makeSliderBar = (kind, x, iconName, initRatio) => {
      const tr = make("UIView").initWithFrame_([x, curY, sW, sH]);
      tr.setBackgroundColor_(thTheme.track);
      tr.layer().setCornerRadius_(sH / 2);
      tr.setClipsToBounds_(true);

      const fl = make("UIView").initWithFrame_([0, 0, Math.max(sH, sW * clamp(initRatio, 0, 1)), sH]);
      fl.setBackgroundColor_(kind === "bri" ? color("systemYellowColor").call("colorWithAlphaComponent:", 0.85) : accent);
      fl.layer().setCornerRadius_(sH / 2);
      tr.addSubview_(fl);

      const ic = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", iconName));
      ic.setTintColor_(color("whiteColor"));
      ic.setContentMode_(1);
      ic.setFrame_([8, 6, 16, 16]);
      tr.addSubview_(ic);

      let pctLbl = null;
      if (showSliderPct) {
        pctLbl = makeLabel(Math.round(clamp(initRatio, 0, 1) * 100) + "%", 10, 0.65, color("whiteColor"), [sW - 42, 0, 34, sH]);
        pctLbl.setTextAlignment_(2);
        tr.addSubview_(pctLbl);
      }

      addGesture("UIPanGestureRecognizer", "slide." + kind, tr);
      addGesture("UITapGestureRecognizer", "slidetap." + kind, tr);
      ui.content.addSubview_(tr);
      ui.extraViews.push(tr);
      return { tr, fl, pctLbl };
    };

    const bri = makeSliderBar("bri", pad, "sun.max.fill", getCurrentBrightness());
    ui.briTrack = bri.tr; ui.briFill = bri.fl; ui.briPct = bri.pctLbl;
    const vol = makeSliderBar("vol", pad + sW + gap, "speaker.wave.2.fill", getCurrentVolume());
    ui.volTrack = vol.tr; ui.volFill = vol.fl; ui.volPct = vol.pctLbl;
    curY += sH;
  }

  // ---- Bottom Recent Apps icon bar ----
  if (recents.length) {
    ui.recentSep = make("UIView").initWithFrame_([pad, curY + 10, panelW - pad * 2, 0.5]);
    ui.recentSep.setBackgroundColor_(thTheme.sep);
    ui.content.addSubview_(ui.recentSep);

    ui.recentTitle = makeLabel(isEn() ? I18N_EN.recentTitle : "最近使用", 10.5, 0.4, thTheme.sub, [pad, curY + 15, panelW - pad * 2, 14]);
    ui.recentTitle.setTextAlignment_(0);
    ui.content.addSubview_(ui.recentTitle);

    const slotW = (panelW - pad * 2) / recents.length;
    const ico = recents.length >= 6 ? 34 : (recents.length === 5 ? 38 : 42);
    const barY = curY + 32;

    for (let j = 0; j < recents.length; j++) {
      const a = recents[j];
      const idx = items.length + j;
      const sx = pad + j * slotW;
      const holder = make("UIView").initWithFrame_([sx, barY, slotW, 56]);
      holder.setTag_(TAG_BASE + idx);

      const appImg = appIconFor(a.id);
      let iv = null;
      if (appImg) {
        iv = make("UIImageView").initWithImage_(appImg);
        iv.setFrame_([(slotW - ico) / 2, 0, ico, ico]);
        iv.setContentMode_(1);
        iv.setClipsToBounds_(true);
        iv.layer().setCornerRadius_(Math.round(ico * 0.24));
        holder.addSubview_(iv);
      }

      const nl = makeLabel(a.name, 9.5, 0.2, thTheme.sub, [1, ico + 2, slotW - 2, 13]);
      holder.addSubview_(nl);

      addGesture("UITapGestureRecognizer", "btn." + idx, holder);
      ui.content.addSubview_(holder);
      buttons.push({ idx, view: holder, imgView: iv, nameLabel: nl, isRecent: true, item: { bundleId: a.id, name: a.name } });
    }
    curY += 86;
  }

  panelH = curY + pad;
  if (ui.frostView) {
    try { ui.frostView.setFrame_([0, 0, panelW, panelH]); } catch (e) {}
  }
  ui.card.layer().setCornerRadius_(radius);

  refreshActiveColors();
  placePanel();
  panelBuilt = true;
}

function placeHandle(y) {
  const hh = handleHeightVal();
  handleY = clamp(y, 70, H - 70 - hh);
  const out = OFF_X + (nubbed ? NUB_X : 0);
  ui.handle.setFrame_([isRight() ? W - HANDLE_W + out : -out, handleY, HANDLE_W, hh]);
  ui.blur.setFrame_([0, 0, HANDLE_W, hh]);
  ui.icon.setFrame_([isRight() ? 8 : HANDLE_W - 28, Math.round((hh - 20) / 2), 20, 20]);
  ui.handle.layer().setCornerRadius_(nubbed ? 7 : hh / 2);
  ui.blur.layer().setCornerRadius_(nubbed ? 7 : hh / 2);
}

function placePanel() {
  const pos = String(pref("panelPosition") || "Handle");
  let px, py;
  if (pos === "Center") {
    px = Math.round((W - panelW) / 2);
    py = Math.round((H - panelH) / 2);
  } else if (pos === "Bottom") {
    px = Math.round((W - panelW) / 2);
    py = H - panelH - 52;
  } else {
    px = isRight() ? (W - panelW - 14) : 14;
    py = clamp(handleY - panelH / 2 + handleHeightVal() / 2, 54, H - panelH - 44);
  }
  // Reset transform to identity BEFORE setFrame so UIKit never skews padding/contentView!
  try { ui.card.setTransform_([1, 0, 0, 1, 0, 0]); } catch (e) {}
  ui.card.setFrame_([px, clamp(py, 44, H - panelH - 36), panelW, panelH]);
  try { ui.card.setBounds_([0, 0, panelW, panelH]); } catch (e) {}
  try { ui.content.setFrame_([0, 0, panelW, panelH]); } catch (e) {}
}

function applyAlpha() {
  if (!ui) return;
  const base = Number(pref("opacity"));
  ui.handle.setAlpha_(pref("showHandle") ? clamp(isNaN(base) ? 0.85 : base, 0.2, 1) : 0.02);
}

function setNubbed(nub) {
  if (nubbed === nub || !ui) return;
  nubbed = nub;
  animate(0.28, () => placeHandle(handleY));
}

function startIdle() {
  const id = ++idleId;
  if (pref("shrink")) {
    after(5, () => {
      if (id === idleId && on && !isOpen) setNubbed(true);
    });
  }
}

function animDuration(kind) {
  const sp = String(pref("panelAnim") || "Smooth");
  if (sp === "None") return 0;
  if (sp === "Fast") return 0.1;
  return kind === "show" ? 0.22 : 0.2;
}

function showPanel() {
  if (!ui || isOpen) return;
  isOpen = true;
  idleId++;
  nubbed = false;
  tick();
  if (!panelBuilt || pickerMode || layoutMode) {
    pickerMode = false;
    layoutMode = false;
    buildPanelButtons();
  } else {
    // Instant open: reuse views, refresh toggle states + sliders + battery + recents
    refreshActiveColors();
    refreshBatteryLabel();
    try {
      updateSliderVisual("bri", getCurrentBrightness());
      updateSliderVisual("vol", getCurrentVolume());
    } catch (e) {}
    if (!refreshRecentsOnOpen()) buildPanelButtons();
    else placePanel();
  }
  placeHandle(handleY);
  ui.card.setHidden_(false);
  ui.shade.setUserInteractionEnabled_(true);
  const d = animDuration("show");
  if (d <= 0) {
    ui.shade.setAlpha_(1);
    ui.card.setAlpha_(1);
    ui.card.setTransform_([1, 0, 0, 1, 0, 0]);
    ui.handle.setAlpha_(0);
    return;
  }
  ui.card.setAlpha_(0);
  ui.card.setTransform_([0.92, 0, 0, 0.92, 0, 0]);
  animate(d, () => {
    ui.shade.setAlpha_(1);
    ui.card.setAlpha_(1);
    ui.card.setTransform_([1, 0, 0, 1, 0, 0]);
    ui.handle.setAlpha_(0);
  });
}

function hidePanel() {
  if (!ui || !isOpen) return;
  isOpen = false;
  pickerMode = false;
  layoutMode = false;
  ui.shade.setUserInteractionEnabled_(false);
  const d = animDuration("hide");
  if (d <= 0) {
    ui.shade.setAlpha_(0);
    ui.card.setAlpha_(0);
    ui.card.setHidden_(true);
    applyAlpha();
    startIdle();
    return;
  }
  animate(d, () => {
    ui.shade.setAlpha_(0);
    ui.card.setAlpha_(0);
    ui.card.setTransform_([0.94, 0, 0, 0.94, 0, 0]);
    applyAlpha();
  });
  after(d + 0.03, () => {
    if (!isOpen && ui) {
      ui.card.setHidden_(true);
      try { ui.card.setTransform_([1, 0, 0, 1, 0, 0]); } catch (e) {}
    }
  });
  startIdle();
}

function readRealLocked() {
  try {
    const lsm = shared("SBLockScreenManager");
    if (lsm && has(lsm, "isUILocked")) return !!lsm.isUILocked();
  } catch (e) {}
  return locked;
}

function syncLockedState(force) {
  const real = readRealLocked();
  if (force || real !== locked) {
    const wasLocked = locked;
    locked = real;
    if (locked && isOpen) hidePanel();
    if (wasLocked && !locked && ui) {
      applyAlpha();
      placeHandle(handleY);
    }
    updateVisibility();
  }
}

function updateVisibility() {
  if (!ui) return;
  ui.window.setHidden_(!on || locked || landscape || (autoHidden && !isOpen));
}

function build() {
  const scene = send(sb(), "windowSceneManager") && send(sb().windowSceneManager(), "embeddedDisplayWindowScene");
  if (!scene) {
    after(1.5, () => { if (!ui) build(); });
    return;
  }
  const sz = scene.screen().bounds();
  W = Math.min(sz[2], sz[3]);
  H = Math.max(sz[2], sz[3]);
  state = make("NSUserDefaults").initWithSuiteName_("com.leguan.edgequickpanel.jinsb");
  handleY = Number(state.objectForKey_("handleY")) || H * 0.42;

  const window = make("SBFTouchPassThroughWindow").call("initWithWindowScene:role:debugName:", scene, null, "EdgeQuickPanel");
  window.setFrame_([0, 0, W, H]);
  window.setWindowLevel_(1500);
  window.setBackgroundColor_(color("clearColor"));
  whenGone(window, "setHidden:", 1);

  ui = { window, target: make(TARGET) };

  ui.shade = make("UIView").initWithFrame_([0, 0, W, H]);
  ui.shade.setBackgroundColor_(color("blackColor").call("colorWithAlphaComponent:", 0.25));
  ui.shade.setAlpha_(0);
  ui.shade.setUserInteractionEnabled_(false);
  window.addSubview_(ui.shade);

  ui.card = make("UIVisualEffectView").initWithEffect_(cls("UIBlurEffect").call("effectWithStyle:", 8));
  ui.card.setClipsToBounds_(true);
  ui.card.layer().setCornerRadius_(24);
  ui.card.setHidden_(true);
  ui.content = ui.card.contentView();
  window.addSubview_(ui.card);

  ui.handle = make("UIView").initWithFrame_([0, 0, HANDLE_W, HANDLE_H]);
  const layer = ui.handle.layer();
  layer.setShadowOpacity_(0.35);
  layer.setShadowRadius_(5);
  layer.setShadowOffset_([0, 0]);
  ui.blur = make("UIVisualEffectView").initWithEffect_(cls("UIBlurEffect").call("effectWithStyle:", 4));
  ui.blur.setFrame_([0, 0, HANDLE_W, HANDLE_H]);
  ui.blur.setUserInteractionEnabled_(false);
  ui.blur.setClipsToBounds_(true);
  ui.handle.addSubview_(ui.blur);

  ui.icon = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", "slider.horizontal.3"));
  ui.icon.setTintColor_(color("labelColor"));
  ui.icon.setContentMode_(1);
  ui.handle.addSubview_(ui.icon);
  window.addSubview_(ui.handle);

  ui.haptic = make("UIImpactFeedbackGenerator").initWithStyle_(1);

  tapGR = addGesture("UITapGestureRecognizer", "tap", ui.handle);
  if (pref("enableDoubleTap") === true) {
    dtapGR = addGesture("UITapGestureRecognizer", "dbltap", ui.handle);
    send(dtapGR, "setNumberOfTapsRequired:", 2);
    send(tapGR, "requireGestureRecognizerToFail:", dtapGR);
  }
  const lpG = addGesture("UILongPressGestureRecognizer", "longpress", ui.handle);
  send(lpG, "setMinimumPressDuration:", 0.45);
  addGesture("UIPanGestureRecognizer", "pan", ui.handle);
  addGesture("UITapGestureRecognizer", "shade", ui.shade);
  addGesture("UIPanGestureRecognizer", "shadepan", ui.shade);

  every(1.0, () => {
    if (!ui) return;
    // Always re-sync real lock state first (never stay stuck hidden after unlock!)
    syncLockedState(false);
    const ls = Number(send(sb(), "activeInterfaceOrientation")) >= 3;
    if (ls !== landscape) {
      landscape = ls;
      if (landscape && isOpen) hidePanel();
      if (!landscape) { placeHandle(handleY); applyAlpha(); }
      updateVisibility();
    }
    if (!on || locked) return;
    const hide = isCurrentAppAutoHidden();
    if (hide !== autoHidden) {
      autoHidden = hide;
      updateVisibility();
    }
  });

  landscape = Number(send(sb(), "activeInterfaceOrientation")) >= 3;
  try {
    const lsm = shared("SBLockScreenManager");
    locked = !!(lsm && has(lsm, "isUILocked") && lsm.isUILocked());
  } catch (e) {}

  placeHandle(handleY);
  applyHandleTheme();
  applyAlpha();
  updateVisibility();
  startIdle();
  // Warm installed apps list gently after start
  after(1.0, () => { try { ensureAppsLoaded(); } catch (e) {} });
  log(TAG, `v${VERSION} 已就绪 · 侧边:`, isRight() ? "右" : "左");
}

hook(TARGET, ACTION, (self, orig, g) => {
  const name = g && has(g, "name") ? String(g.name() || "") : "";
  if (!name.startsWith(PREFIX)) return orig();

  const kind = name.slice(PREFIX.length);
  if (kind === "tap") {
    if (isOpen) hidePanel();
    else showPanel();
    return;
  }
  if (kind === "dbltap") {
    if (pref("enableDoubleTap") === true) {
      runQuickAction(String(pref("doubleTapAction") || "lock"));
    } else {
      if (isOpen) hidePanel();
      else showPanel();
    }
    return;
  }
  if (kind === "longpress") {
    if (Number(g.state()) === 1 && pref("enableLongPress") !== false) {
      runQuickAction(String(pref("longPressAction") || "shot"));
    }
    return;
  }
  if (kind === "reset") {
    resetPanelState();
    return;
  }
  if (kind === "pickopen") {
    tick();
    layoutMode = false;
    pickerMode = true;
    pickerScrollY = 0;
    buildPanelButtons();
    return;
  }
  if (kind === "layopen") {
    tick();
    pickerMode = false;
    layoutMode = true;
    layoutScrollY = 0;
    layoutDraft = currentLayoutForEditor();
    buildPanelButtons();
    return;
  }
  if (kind === "laydone") {
    tick();
    saveLayout(layoutDraft);
    layoutMode = false;
    panelBuilt = false;
    buildPanelButtons();
    return;
  }
  if (kind === "layreset") {
    tick();
    clearLayout();
    layoutDraft = currentLayoutForEditor();
    buildPanelButtons();
    return;
  }
  if (kind.startsWith("laytog.")) {
    const idx = Number(kind.slice(7));
    if (layoutDraft[idx]) {
      tick();
      layoutDraft[idx].hidden = !layoutDraft[idx].hidden;
      saveLayout(layoutDraft);
      buildPanelButtons();
    }
    return;
  }
  if (kind.startsWith("layup.")) {
    const idx = Number(kind.slice(6));
    if (idx > 0 && idx < layoutDraft.length) {
      tick();
      const tmp = layoutDraft[idx - 1];
      layoutDraft[idx - 1] = layoutDraft[idx];
      layoutDraft[idx] = tmp;
      saveLayout(layoutDraft);
      buildPanelButtons();
    }
    return;
  }
  if (kind.startsWith("laydn.")) {
    const idx = Number(kind.slice(6));
    if (idx >= 0 && idx < layoutDraft.length - 1) {
      tick();
      const tmp = layoutDraft[idx + 1];
      layoutDraft[idx + 1] = layoutDraft[idx];
      layoutDraft[idx] = tmp;
      saveLayout(layoutDraft);
      buildPanelButtons();
    }
    return;
  }
  if (kind === "pickback") {
    tick();
    pickerMode = false;
    buildPanelButtons();
    return;
  }
  if (kind === "pickclr") {
    tick();
    if (pickerSlot === "fav") { saveFavApps([]); panelBuilt = false; refreshPickerPills(); refreshPickerBadges(); return; }
    if (pickerSlot === "hide") { saveAutoHideApps([]); refreshPickerPills(); refreshPickerBadges(); return; }
    clearSlot(pickerSlot);
    pickerMode = false;
    buildPanelButtons();
    return;
  }
  if (kind.startsWith("pickslot.")) {
    const sk = kind.slice(9);
    if (SLOT_KEYS.includes(sk) || sk === "fav" || sk === "hide") {
      tick();
      pickerSlot = sk;
      refreshPickerPills();
      refreshPickerBadges();
    }
    return;
  }
  if (kind.startsWith("pickapp.")) {
    const idx = Number(kind.slice(8));
    const app = pickerApps[idx];
    if (app && app.id) {
      tick();
      if (pickerSlot === "fav") {
        toggleFavApp(app);
        panelBuilt = false;
        refreshPickerPills();
        refreshPickerBadges();
        return;
      }
      if (pickerSlot === "hide") {
        toggleAutoHideApp(app);
        refreshPickerPills();
        refreshPickerBadges();
        return;
      }
      saveSlot(pickerSlot, app.id, app.name || app.id);
      pickerMode = false;
      buildPanelButtons();
    }
    return;
  }
  if (kind === "shade") {
    hidePanel();
    return;
  }
  if (kind === "shadepan") {
    if (pref("enableSwipe") !== false && isOpen && Number(g.state()) === 2) {
      const tr = g.translationInView_(ui.window);
      const towardEdge = isRight() ? tr[0] > 48 : tr[0] < -48;
      if (towardEdge && Math.abs(tr[0]) > Math.abs(tr[1]) * 1.2) hidePanel();
    }
    return;
  }
  if (kind === "pan") {
    const st = Number(g.state());
    if (st === 1) {
      idleId++;
      swipeOpened = false;
      if (nubbed) setNubbed(false);
      dragStartY = handleY;
    } else if (st === 2) {
      const tr = g.translationInView_(ui.window);
      if (pref("enableSwipe") !== false && !swipeOpened && Math.abs(tr[0]) > 36 && Math.abs(tr[0]) > Math.abs(tr[1]) * 1.2) {
        const towardCenter = isRight() ? tr[0] < -36 : tr[0] > 36;
        const towardEdge = isRight() ? tr[0] > 36 : tr[0] < -36;
        if (!isOpen && towardCenter) { swipeOpened = true; showPanel(); return; }
        if (isOpen && towardEdge) { swipeOpened = true; hidePanel(); return; }
      }
      if (!swipeOpened && Math.abs(tr[1]) >= Math.abs(tr[0])) placeHandle(dragStartY + tr[1]);
    } else if (st === 3 || st === 4) {
      if (!swipeOpened && state) state.call("setDouble:forKey:", handleY, "handleY");
      startIdle();
    }
    return;
  }
  if (kind.startsWith("tab.")) {
    const tKey = kind.slice(4);
    if (TAB_KEYS.includes(tKey)) {
      tick();
      currentTab = tKey;
      buildPanelButtons();
    }
    return;
  }
  if (kind.startsWith("slide.") || kind.startsWith("slidetap.")) {
    const isTap = kind.startsWith("slidetap.");
    const sk = kind.slice(isTap ? 9 : 6);
    const tr = sk === "bri" ? ui.briTrack : ui.volTrack;
    if (tr) {
      try {
        const pt = g.locationInView_(tr);
        const w = tr.bounds()[2] || 1;
        const ratio = clamp(pt[0] / w, 0, 1);
        updateSliderVisual(sk, ratio);
        if (sk === "bri") setBrightnessLevel(ratio);
        else setVolumeLevel(ratio);
      } catch (e) {}
    }
    return;
  }
  if (kind.startsWith("btnlong.")) {
    if (Number(g.state()) !== 1) return;
    const idx = Number(kind.slice(8));
    const entry = buttons.find(b => b.idx === idx);
    if (!entry || entry.isRecent) return;
    suppressTapIdx = idx;
    suppressTapUntil = Date.now() + 700;
    tick();
    const id = entry.item.id;
    if (entry.item.isFav) {
      toggleFavApp({ id: entry.item.customBundleId, name: entry.item.title });
      panelBuilt = false;
      buildPanelButtons();
      return;
    }
    if (SLOT_KEYS.includes(id)) {
      pickerSlot = id;
      layoutMode = false;
      pickerMode = true;
      pickerScrollY = 0;
      buildPanelButtons();
      return;
    }
    if (id === "flash") { cycleFlashlightLevel(); after(0.15, () => { if (isOpen) refreshActiveColors(); }); return; }
    if (id === "killbg") {
      killArmedUntil = 0;
      hidePanel();
      after(0.08, () => closeBackgroundApps());
      return;
    }
    const settingsPages = {
      wifi: "WIFI", bt: "Bluetooth", cellular: "MOBILE_DATA_SETTINGS_ID",
      hotspot: "INTERNET_TETHERING", dnd: "DO_NOT_DISTURB", airplane: "AIRPLANE_MODE",
      dark: "DISPLAY", nightshift: "DISPLAY", lowpower: "BATTERY_USAGE",
      silent: "Sounds", rotate: "General",
    };
    if (settingsPages[id]) {
      hidePanel();
      after(0.08, () => openSettingsPage(settingsPages[id]));
    }
    return;
  }
  if (kind.startsWith("btn.")) {
    const idx = Number(kind.slice(4));
    if (idx === suppressTapIdx && Date.now() < suppressTapUntil) return;
    const entry = buttons.find(b => b.idx === idx);
    if (entry) {
      tick();
      if (entry.item.id === "killbg" && pref("confirmKillBg") !== false && Date.now() > killArmedUntil) {
        killArmedUntil = Date.now() + 3000;
        entry.view.setBackgroundColor_(color("systemRedColor"));
        if (entry.lbl) { entry.lbl.setText_(isEn() ? "Tap again" : "再点确认"); entry.lbl.setTextColor_(color("whiteColor")); }
        if (entry.img && !entry.item.appImage) entry.img.setTintColor_(color("whiteColor"));
        after(3.05, () => {
          if (isOpen && Date.now() > killArmedUntil) {
            if (entry.lbl) entry.lbl.setText_(entry.item.title);
            refreshActiveColors();
          }
        });
        return;
      }
      if (entry.item.id === "killbg") killArmedUntil = 0;
      if (entry.isRecent) {
        hidePanel();
        after(0.08, () => launchApp(entry.item.bundleId));
      } else if (entry.item.customBundleId) {
        hidePanel();
        after(0.08, () => launchApp(entry.item.customBundleId));
      } else if (entry.item.targetKey) {
        hidePanel();
        after(0.08, () => openTarget(pref(entry.item.targetKey)));
      } else if (entry.item.keepOpen) {
        // Optimistic highlight, then verify twice (Wi-Fi/BT state lags)
        if (entry.item.active) {
          const predicted = !entry.item.active();
          const th = themeColors();
          entry.view.setBackgroundColor_(predicted ? accentUIColor() : th.tileBg);
          if (entry.img && !entry.item.appImage) entry.img.setTintColor_(predicted ? color("whiteColor") : th.fg);
          if (entry.lbl) entry.lbl.setTextColor_(predicted ? color("whiteColor") : th.fg);
        }
        if (entry.item.fn) entry.item.fn();
        after(0.15, () => { if (isOpen) refreshActiveColors(); });
        after(0.7, () => { if (isOpen) refreshActiveColors(); });
      } else {
        hidePanel();
        after(0.08, () => { if (entry.item.fn) entry.item.fn(); });
      }
    }
    return;
  }
});

if (cls("SBLockScreenManager")) {
  hook("SBLockScreenManager", "lockUIFromSource:withOptions:", (self, orig, src, opts) => {
    const r = orig();
    locked = true;
    if (isOpen) hidePanel();
    updateVisibility();
    after(0.4, () => syncLockedState(false));
    return r;
  });
  hook("SBLockScreenManager", "_finishUIUnlockFromSource:withOptions:", (self, orig, src, opts) => {
    const r = orig();
    locked = false;
    autoHidden = false;
    if (ui) {
      applyAlpha();
      placeHandle(handleY);
    }
    updateVisibility();
    after(0.25, () => syncLockedState(true));
    return r;
  });
}
if (cls("SBCoverSheetPresentationManager")) {
  try {
    const cspm = shared("SBCoverSheetPresentationManager", "sharedInstanceForMainDisplay");
    if (cspm && has(cspm, "setCoverSheetPresented:animated:withCompletion:")) {
      hook("SBCoverSheetPresentationManager", "setCoverSheetPresented:animated:withCompletion:", (self, orig, pres, anim, comp) => {
        const r = orig();
        after(0.15, () => syncLockedState(true));
        return r;
      });
    }
  } catch (e) {}
}

onSwitch(enabled => {
  on = !!enabled;
  if (!on && isOpen) hidePanel();
  updateVisibility();
  log(TAG, on ? "已启用" : "已隐藏");
});

onPrefs(() => {
  if (!ui) return;
  panelBuilt = false;
  placeHandle(handleY);
  applyHandleTheme();
  applyAlpha();
  if (isOpen) buildPanelButtons();
  if (!pref("shrink") && nubbed) setNubbed(false);
  else startIdle();
  log(TAG, "设置已更新");
});

after(0.3, build);
