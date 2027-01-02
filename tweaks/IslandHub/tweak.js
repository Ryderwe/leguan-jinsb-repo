// IslandHub v1.1.1 for jinsb (iOS 27)
// Tap the Dynamic Island (when idle) to expand a liquid-glass info card:
// status row, now playing, quick toggles, brightness/volume, recent apps,
// storage & uptime. A little pet lives on the island. Pure local, no network.
// Overlay route: own pass-through window; the real island view
// (SBSystemApertureContainerView) is only read for its rect/state, so live
// activities keep their native tap when the island is compact/expanded.

const TAG = "[IslandHub]";
const VERSION = "1.1.1";
const TARGET = "SBFloatingDockController";
const ACTION = "handlePresentFloatingDockHoverGesture:";
const PREFIX = "ih.";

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

const kept = {};
let ui = null, W = 0, H = 0;
let locked = false, landscape = false, isOpen = false;
let islandView = null, islandRect = null, islandKind = "idle";
let cardW = 340, cardH = 300, openGen = 0;
let petX = null, petDir = 1, petWalking = false, petBubbleUntil = 0, petTick = 0;
let musicRefs = null, tileRefs = [], sliderRefs = {};
let appCache = null, appCount = -1;
const iconCache = new Map();

// ---------- glass ----------
function makeGlassEffect() {
  const tint = clamp((Number(pref("glassOpacity")) || 0) / 100, 0, 0.6);
  try {
    const ge = cls("UIGlassEffect");
    if (ge && has(ge, "effectWithStyle:")) {
      const eff = ge.call("effectWithStyle:", 0); // 0 = LiquidGlass
      if (eff) {
        try { if (has(eff, "setInteractive:")) send(eff, "setInteractive:", true); } catch (e) {}
        try {
          if (has(eff, "setTintColor:")) {
            send(eff, "setTintColor:", tint > 0.01
              ? color("whiteColor").call("colorWithAlphaComponent:", tint) : null);
          }
        } catch (e) {}
        return eff;
      }
    }
  } catch (e) {}
  try { return cls("UIBlurEffect").call("effectWithStyle:", 8); } catch (e) { return null; }
}

// ---------- system readers ----------
function readBattery() {
  try {
    const dev = cls("UIDevice").currentDevice();
    send(dev, "setBatteryMonitoringEnabled:", true);
    const lvl = Number(send(dev, "batteryLevel"));
    const st = Number(send(dev, "batteryState"));
    return { pct: lvl >= 0 ? Math.round(lvl * 100) : -1, charging: st === 2 || st === 3 };
  } catch (e) { return { pct: -1, charging: false }; }
}
function getBrightness() {
  try { return clamp(Number(cls("UIScreen").mainScreen().brightness()), 0, 1); } catch (e) { return 0.5; }
}
function setBrightness(v) {
  const c = cls("BrightnessSystemClient");
  if (!c) return;
  send(kept.brightness = kept.brightness || c.new(), "setProperty:forKey:", clamp(v, 0, 1), "DisplayBrightness");
}
function getVolume() {
  try {
    const vc = send(sb(), "volumeControl");
    if (vc && has(vc, "_effectiveVolume")) return clamp(Number(send(vc, "_effectiveVolume")), 0, 1);
  } catch (e) {}
  return 0.5;
}
function setVolume(v) {
  const level = clamp(v, 0, 1);
  try {
    const vc = send(sb(), "volumeControl");
    if (vc && has(vc, "_setMediaVolume:")) { send(vc, "_setMediaVolume:", level); return; }
    if (vc && has(vc, "setActiveCategoryVolume:")) { send(vc, "setActiveCategoryVolume:", level); return; }
    const av = shared("AVSystemController", "sharedAVSystemController");
    if (av && has(av, "setVolumeTo:forCategory:")) send(av, "setVolumeTo:forCategory:", level, "Audio/Video");
  } catch (e) {}
}
function readStorage() {
  try {
    const fm = send(cls("NSFileManager"), "defaultManager");
    const attrs = send(fm, "attributesOfFileSystemForPath:error:", "/", null);
    if (!attrs) return null;
    const free = Number(send(attrs, "objectForKey:", "NSFileSystemFreeSize"));
    const total = Number(send(attrs, "objectForKey:", "NSFileSystemSize"));
    if (!(total > 0)) return null;
    return { freeGB: free / 1e9, totalGB: total / 1e9 };
  } catch (e) { return null; }
}
function readUptime() {
  try {
    const pi = send(cls("NSProcessInfo"), "processInfo");
    const s = Number(send(pi, "systemUptime"));
    if (!(s > 0)) return "";
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d > 0) return L(`开机 ${d} 天 ${h} 小时`, `Up ${d}d ${h}h`);
    if (h > 0) return L(`开机 ${h} 小时 ${m} 分`, `Up ${h}h ${m}m`);
    return L(`开机 ${m} 分钟`, `Up ${m}m`);
  } catch (e) { return ""; }
}

// ---------- toggles (same routes as EdgeQuickPanel, verified on device) ----------
const isFlashOn = () => { try { const l = shared("SBUIFlashlightController"); return !!(l && l.level() > 0); } catch (e) { return false; } };
function toggleFlash() {
  const light = shared("SBUIFlashlightController");
  if (!has(light, "setLevel:")) return;
  if (light.level() > 0) { light.call("setLevel:", 0); send(light, "coolDown"); }
  else {
    send(light, "warmUp");
    light.call("setLevel:", Math.min(4, Math.max(1, Number(send(light, "_loadFlashlightLevel")) || 2)));
  }
}
const isDark = () => { try { return cls("UIScreen").mainScreen().traitCollection().userInterfaceStyle() === 2; } catch (e) { return false; } };
function toggleDark() {
  const c = cls("UISUserInterfaceStyleMode");
  if (!c) return;
  const mode = kept.style = kept.style || c.call("alloc").call("initWithDelegate:", null);
  send(mode, "setModeValue:", isDark() ? 1 : 2);
}
function dndService() {
  const c = cls("DNDModeAssertionService");
  if (!c) return null;
  return kept.dnd = kept.dnd || c.call("serviceForClientIdentifier:", "com.apple.donotdisturb.control-center.module");
}
const isDNDOn = () => { try { const d = dndService(); return !!(d && send(d, "activeModeAssertionWithError:", 0)); } catch (e) { return false; } };
function toggleDND() {
  const dnd = dndService(), details = cls("DNDModeAssertionDetails");
  if (!dnd || !details) return;
  if (isDNDOn()) { send(dnd, "invalidateAllActiveModeAssertionsWithError:", 0); return; }
  const d = send(details, "userRequestedAssertionDetailsWithIdentifier:modeIdentifier:lifetime:",
    "com.apple.control-center.manual-toggle", "com.apple.donotdisturb.mode.default", null);
  send(dnd, "takeModeAssertionWithDetails:error:", d, 0);
}
const isLowPower = () => { try { const p = shared("_PMLowPowerMode"); return !!(p && p.getPowerMode()); } catch (e) { return false; } };
function toggleLowPower() {
  const p = shared("_PMLowPowerMode");
  if (p) send(p, "setPowerMode:fromSource:", isLowPower() ? 0 : 1, "Settings");
}
const isWiFiOn = () => { try { const w = send(sb(), "wifiManager"); return !!(w && w.wiFiEnabled()); } catch (e) { return false; } };
function toggleWiFi() { const w = send(sb(), "wifiManager"); if (w) send(w, "setWiFiEnabled:", !w.wiFiEnabled()); }
const isBTOn = () => { try { const b = shared("BluetoothManager"); return !!(b && b.enabled()); } catch (e) { return false; } };
function toggleBT() { const b = shared("BluetoothManager"); if (b) send(b, "setEnabled:", !b.enabled()); }

const TOGGLES = [
  { id: "flash", icon: "flashlight.on.fill", zh: "手电筒", en: "Torch", active: isFlashOn, fn: toggleFlash },
  { id: "dark", icon: "moon.fill", zh: "深色", en: "Dark", active: isDark, fn: toggleDark },
  { id: "dnd", icon: "moon.zzz.fill", zh: "勿扰", en: "DND", active: isDNDOn, fn: toggleDND },
  { id: "lowpower", icon: "battery.25percent", zh: "低电量", en: "Low Power", active: isLowPower, fn: toggleLowPower },
  { id: "wifi", icon: "wifi", zh: "Wi-Fi", en: "Wi-Fi", active: isWiFiOn, fn: toggleWiFi },
  { id: "bt", icon: "bluetooth", zh: "蓝牙", en: "Bluetooth", active: isBTOn, fn: toggleBT },
];

// ---------- now playing ----------
let mrSource = null;
function ensureMRSource() {
  if (mrSource) return mrSource;
  try {
    const k = cls("MRNowPlayingController");
    if (k && has(k, "localRouteController")) {
      mrSource = send(k, "localRouteController");
      send(mrSource, "beginLoadingUpdates");
    }
  } catch (e) {}
  return mrSource;
}
function artworkOf(item, mc) {
  try {
    const art = item && send(item, "artwork");
    if (art) {
      const d = send(art, "imageData");
      if (d) return cls("UIImage").call("imageWithData:", d);
      const im = send(art, "image");
      if (im) return im;
    }
  } catch (e) {}
  try {
    const info = mc && (send(mc, "_nowPlayingInfo") || send(mc, "currentNowPlayingInfo"));
    if (info) {
      const d = send(info, "objectForKey:", "kMRMediaRemoteNowPlayingInfoArtworkData");
      if (d) return cls("UIImage").call("imageWithData:", d);
    }
  } catch (e) {}
  return null;
}
function readNowPlaying() {
  const mc = shared("SBMediaController");
  const mcPlaying = !!(mc && send(mc, "isPlaying"));
  try {
    const src = ensureMRSource();
    const resp = src && send(src, "response");
    const q = resp && send(resp, "playbackQueue");
    const item = q && send(q, "contentItemWithOffset:", 0);
    const data = item && send(item, "metadata");
    if (data) {
      const str = k => { const v = send(data, "valueForKey:", k); return typeof v === "string" ? v : ""; };
      const title = str("title");
      if (title) {
        const num = k => { const v = Number(send(data, "valueForKey:", k)); return Number.isFinite(v) ? v : 0; };
        const rate = num("playbackRate");
        return {
          title, artist: str("trackArtistName") || str("artistName"),
          length: num("duration"), elapsed: num("elapsedTime"),
          since: num("elapsedTimeTimestamp"), rate,
          playing: rate > 0 || mcPlaying, artwork: artworkOf(item, mc),
        };
      }
    }
  } catch (e) {}
  try {
    const info = mc && (send(mc, "_nowPlayingInfo") || send(mc, "currentNowPlayingInfo"));
    if (info) {
      const gs = ks => { for (const k of ks) { const v = send(info, "objectForKey:", k); if (typeof v === "string" && v) return v; } return ""; };
      const gn = ks => { for (const k of ks) { const v = send(info, "objectForKey:", k); if (v !== null && v !== undefined) return Number(v) || 0; } return 0; };
      const title = gs(["kMRMediaRemoteNowPlayingInfoTitle", "title"]);
      if (title) {
        const rate = gn(["kMRMediaRemoteNowPlayingInfoPlaybackRate", "playbackRate"]);
        return {
          title, artist: gs(["kMRMediaRemoteNowPlayingInfoArtist", "artist"]),
          length: gn(["kMRMediaRemoteNowPlayingInfoDuration", "duration"]),
          elapsed: gn(["kMRMediaRemoteNowPlayingInfoElapsedTime", "elapsedTime"]),
          since: 0, rate, playing: rate > 0 || mcPlaying, artwork: artworkOf(null, mc),
        };
      }
    }
  } catch (e) {}
  return null;
}
function songElapsed(song) {
  if (!song) return 0;
  let e = song.elapsed || 0;
  if (song.since > 0 && song.playing) e += Math.max(0, Date.now() / 1000 - song.since) * (song.rate || 1);
  return song.length > 0 ? clamp(e, 0, song.length) : Math.max(0, e);
}
const fmtTime = s => {
  s = Math.max(0, Math.floor(s || 0));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};

// ---------- recent apps ----------
function ensureAppsLoaded() {
  try {
    const ctrl = shared("SBApplicationController");
    if (!ctrl) return [];
    const cnt = Number(send(ctrl, "valueForKeyPath:", "allInstalledApplications.@count")) || 0;
    if (appCache && cnt === appCount) return appCache;
    const ids = send(ctrl, "valueForKeyPath:", "allInstalledApplications.bundleIdentifier");
    const names = send(ctrl, "valueForKeyPath:", "allInstalledApplications.displayName");
    if (!Array.isArray(ids) || !Array.isArray(names) || ids.length !== names.length) return appCache || [];
    appCache = ids.map((id, i) => ({ id: String(id || ""), name: String(names[i] || "") })).filter(a => a.id && a.name);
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
function getRecentApps(limit) {
  try {
    const byId = new Map(ensureAppsLoaded().map(a => [a.id, a]));
    const switcher = shared("SBMainSwitcherControllerCoordinator");
    let layouts = send(switcher, "recentAppLayouts");
    const toArr = v => {
      if (Array.isArray(v)) return v;
      const out = [];
      if (v && has(v, "count")) for (let i = 0, n = v.count(); i < n; i++) out.push(v.call("objectAtIndex:", i));
      return out;
    };
    const found = [], seen = new Set();
    for (const layout of toArr(layouts)) {
      if (found.length >= limit) break;
      const item = toArr(send(layout, "allItems")).find(it => has(it, "bundleIdentifier"));
      if (!item) continue;
      const bid = String(send(item, "bundleIdentifier") || "");
      if (!bid || seen.has(bid)) continue;
      seen.add(bid);
      const info = byId.get(bid);
      if (info) found.push(info);
    }
    return found;
  } catch (e) { return []; }
}

// ---------- island geometry ----------
function findIsland() {
  if (islandView && send(islandView, "window")) return true;
  islandView = null;
  for (const n of ["SBSystemApertureContainerView", "SAUIElementView"]) {
    let vs = [];
    try { vs = views(n) || []; } catch (e) {}
    if (!Array.isArray(vs)) {
      const tmp = [];
      if (vs && has(vs, "count")) for (let i = 0, c = vs.count(); i < c; i++) tmp.push(vs.call("objectAtIndex:", i));
      vs = tmp;
    }
    for (const v of vs) {
      const w = send(v, "window");
      if (!w) continue;
      let wn = "";
      try { wn = String(send(w, "class") || ""); } catch (e) {}
      if (!wn.includes("Aperture")) continue;
      islandView = v;
      return true;
    }
  }
  return false;
}
let lastIslandScan = 0;
function refreshIslandRect() {
  let r = null;
  if (!islandView && Date.now() - lastIslandScan < 5000 && islandRect) return islandRect;
  lastIslandScan = Date.now();
  if (findIsland()) {
    const conv = send(islandView, "convertRect:toView:", send(islandView, "bounds"), null);
    if (Array.isArray(conv) && conv[2] > 40 && conv[3] > 20) r = conv;
  }
  if (!r) r = [W / 2 - 62, 11, 125, 37]; // fallback: standard island pill
  islandRect = r;
  islandKind = r[3] > 44 ? "expanded" : (r[2] > 140 ? "compact" : "idle");
  return r;
}

// ---------- UI helpers ----------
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
    const arr = Array.isArray(subs) ? subs : [];
    if (!Array.isArray(subs) && subs && has(subs, "count")) {
      for (let i = 0, n = subs.count(); i < n; i++) arr.push(subs.call("objectAtIndex:", i));
    }
    for (const s of arr) send(s, "removeFromSuperview");
  } catch (e) {}
}
function tick() {
  if (ui && ui.haptic) { try { ui.haptic.impactOccurred(); } catch (e) {} }
}

// ---------- card build ----------
function buildCard() {
  const pad = 18, gap = 10;
  cardW = Math.min(W * 0.92, 380);
  const innerW = cardW - pad * 2;
  const fg = color("labelColor"), sub = color("secondaryLabelColor");
  const tileBg = color("systemBackgroundColor").call("colorWithAlphaComponent:", 0.44);
  clearSubviews(ui.content);
  tileRefs = []; sliderRefs = {}; musicRefs = null;
  let y = pad;

  if (pref("showStatus") !== false) {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0"), mm = String(now.getMinutes()).padStart(2, "0");
    const weekZh = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][now.getDay()];
    const weekEn = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][now.getDay()];
    const timeLbl = makeLabel(hh + ":" + mm, 30, 0.65, fg, [pad, y, 120, 38]);
    timeLbl.setTextAlignment_(0);
    ui.content.addSubview_(timeLbl);
    const dateLbl = makeLabel(
      L(`${now.getMonth() + 1}月${now.getDate()}日 ${weekZh}`, `${now.getMonth() + 1}/${now.getDate()} ${weekEn}`),
      13, 0.3, sub, [pad + 2, y + 40, 140, 18]);
    dateLbl.setTextAlignment_(0);
    ui.content.addSubview_(dateLbl);

    const bat = readBattery();
    const batIcon = bat.charging ? "battery.100percent.bolt"
      : bat.pct >= 75 ? "battery.100percent" : bat.pct >= 40 ? "battery.50percent" : "battery.25percent";
    const batColor = bat.pct >= 0 && bat.pct <= 20 && !bat.charging
      ? color("systemRedColor") : bat.charging ? color("systemGreenColor") : fg;
    const pillW = 92;
    const pill = make("UIView").initWithFrame_([cardW - pad - pillW, y + 4, pillW, 34]);
    pill.setBackgroundColor_(tileBg);
    pill.layer().setCornerRadius_(17);
    pill.addSubview_(makeIcon(batIcon, 22, batColor, [12, 6, 26, 22]));
    const pctLbl = makeLabel(bat.pct >= 0 ? bat.pct + "%" : "--", 15, 0.6, fg, [40, 0, 44, 34]);
    pill.addSubview_(pctLbl);
    ui.content.addSubview_(pill);
    y += 64;
  }

  const song = pref("showMusic") !== false ? readNowPlaying() : null;
  if (song) {
    const rowH = 86;
    const row = make("UIView").initWithFrame_([pad, y, innerW, rowH]);
    row.setBackgroundColor_(tileBg);
    row.layer().setCornerRadius_(20);
    const art = make("UIImageView").initWithFrame_([12, 12, 52, 52]);
    if (song.artwork) art.setImage_(song.artwork);
    else art.setImage_(cls("UIImage").call("systemImageNamed:", "music.note"));
    art.setContentMode_(2); // aspect fill
    art.setClipsToBounds_(true);
    art.layer().setCornerRadius_(12);
    if (!song.artwork) art.setTintColor_(sub);
    row.addSubview_(art);
    const titleLbl = makeLabel(song.title, 15, 0.6, fg, [76, 10, innerW - 88, 20]);
    titleLbl.setTextAlignment_(0);
    row.addSubview_(titleLbl);
    const artistLbl = makeLabel(song.artist || L("未知歌手", "Unknown Artist"), 12, 0.25, sub, [76, 30, innerW - 88, 16]);
    artistLbl.setTextAlignment_(0);
    row.addSubview_(artistLbl);
    // progress
    const barW = innerW - 88;
    const barBg = make("UIView").initWithFrame_([76, 52, barW, 4]);
    barBg.setBackgroundColor_(color("systemBackgroundColor").call("colorWithAlphaComponent:", 0.35));
    barBg.layer().setCornerRadius_(2);
    const barFill = make("UIView").initWithFrame_([0, 0, 0, 4]);
    barFill.setBackgroundColor_(fg);
    barFill.layer().setCornerRadius_(2);
    barBg.addSubview_(barFill);
    row.addSubview_(barBg);
    const timeLbl = makeLabel("", 10, 0.25, sub, [76, 58, barW, 14]);
    timeLbl.setTextAlignment_(0);
    row.addSubview_(timeLbl);
    // controls
    const ctrlY = 44, ctrlSize = 30;
    const mkCtrl = (name, icon, cx) => {
      const b = make("UIView").initWithFrame_([cx - ctrlSize / 2, ctrlY, ctrlSize, ctrlSize]);
      b.addSubview_(makeIcon(icon, 20, fg, [5, 5, 20, 20]));
      addGesture("UITapGestureRecognizer", name, b);
      row.addSubview_(b);
      return b;
    };
    // controls sit right of artwork block bottom-right
    mkCtrl("music.prev", "backward.fill", innerW - 96);
    const playBtn = mkCtrl("music.play", song.playing ? "pause.fill" : "play.fill", innerW - 58);
    mkCtrl("music.next", "forward.fill", innerW - 20);
    ui.content.addSubview_(row);
    musicRefs = { song, barFill, barW, timeLbl, titleLbl, artistLbl, playBtn };
    refreshMusicProgress();
    y += rowH + gap;
  }

  if (pref("showNotifs") !== false && notifList.length) {
    const nHead = makeLabel(
      L(`实时通知 · ${notifList.length}`, `Live Notifications · ${notifList.length}`),
      12, 0.6, sub, [pad + 2, y, innerW, 16]);
    nHead.setTextAlignment_(0);
    ui.content.addSubview_(nHead);
    y += 20;
    for (const n of notifList.slice(0, 4)) {
      const row = make("UIView").initWithFrame_([pad, y, innerW, 46]);
      row.setBackgroundColor_(tileBg);
      row.layer().setCornerRadius_(14);
      const img = n.bundleId ? appIconFor(n.bundleId) : null;
      if (img) {
        const iv = make("UIImageView").initWithImage_(img);
        iv.setFrame_([8, 8, 30, 30]);
        iv.setContentMode_(1);
        iv.setClipsToBounds_(true);
        iv.layer().setCornerRadius_(8);
        row.addSubview_(iv);
      } else {
        row.addSubview_(makeIcon("bell.fill", 18, sub, [14, 14, 18, 18]));
      }
      const head = [n.appName, n.title].filter(Boolean).join(" · ") || L("通知", "Notification");
      const hLbl = makeLabel(head, 13, 0.6, fg, [46, 5, innerW - 96, 17]);
      hLbl.setTextAlignment_(0);
      row.addSubview_(hLbl);
      const mLbl = makeLabel(n.message || n.subtitle || "", 11.5, 0.2, sub, [46, 23, innerW - 58, 16]);
      mLbl.setTextAlignment_(0);
      row.addSubview_(mLbl);
      const tLbl = makeLabel(timeAgo(n.ts), 10, 0.25, sub, [innerW - 52, 5, 44, 14]);
      tLbl.setTextAlignment_(2);
      row.addSubview_(tLbl);
      if (n.bundleId) addGesture("UITapGestureRecognizer", "notif." + n.bundleId, row);
      ui.content.addSubview_(row);
      y += 46 + 6;
    }
    y += gap - 6;
  }

  if (pref("showQuick") !== false) {
    const cols = 6, tileH = 58;
    const tw = (innerW - gap * (cols - 1)) / cols;
    TOGGLES.forEach((t, i) => {
      const tile = make("UIView").initWithFrame_([pad + i * (tw + gap), y, tw, tileH]);
      tile.layer().setCornerRadius_(16);
      const ic = makeIcon(t.icon, 20, fg, [(tw - 20) / 2, 8, 20, 20]);
      tile.addSubview_(ic);
      tile.addSubview_(makeLabel(L(t.zh, t.en), 9.5, 0.3, fg, [0, tileH - 20, tw, 14]));
      addGesture("UITapGestureRecognizer", "toggle." + t.id, tile);
      ui.content.addSubview_(tile);
      tileRefs.push({ def: t, view: tile, icon: ic });
    });
    refreshTiles();
    y += tileH + gap;
  }

  if (pref("showSliders") !== false) {
    const sH = 30, sW = (innerW - gap) / 2;
    const mkSlider = (kind, x, iconName, ratio, fillColor) => {
      const tr = make("UIView").initWithFrame_([x, y, sW, sH]);
      tr.setBackgroundColor_(color("systemBackgroundColor").call("colorWithAlphaComponent:", 0.38));
      tr.layer().setCornerRadius_(sH / 2);
      tr.setClipsToBounds_(true);
      const fl = make("UIView").initWithFrame_([0, 0, Math.max(sH, sW * clamp(ratio, 0, 1)), sH]);
      fl.setBackgroundColor_(fillColor);
      fl.layer().setCornerRadius_(sH / 2);
      tr.addSubview_(fl);
      tr.addSubview_(makeIcon(iconName, 16, color("whiteColor"), [8, 7, 16, 16]));
      const pct = makeLabel(Math.round(clamp(ratio, 0, 1) * 100) + "%", 10, 0.65, color("whiteColor"), [sW - 44, 0, 36, sH]);
      pct.setTextAlignment_(2);
      tr.addSubview_(pct);
      addGesture("UIPanGestureRecognizer", "slide." + kind, tr);
      addGesture("UITapGestureRecognizer", "slidetap." + kind, tr);
      ui.content.addSubview_(tr);
      sliderRefs[kind] = { track: tr, fill: fl, pct, w: sW, h: sH };
    };
    mkSlider("bri", pad, "sun.max.fill", getBrightness(),
      color("systemYellowColor").call("colorWithAlphaComponent:", 0.85));
    mkSlider("vol", pad + sW + gap, "speaker.wave.2.fill", getVolume(), color("systemBlueColor"));
    y += sH + gap;
  }

  if (pref("showRecents") !== false) {
    const recents = getRecentApps(6);
    if (recents.length) {
      const slotW = innerW / recents.length, ico = 40;
      recents.forEach((a, i) => {
        const holder = make("UIView").initWithFrame_([pad + i * slotW, y, slotW, 58]);
        const img = appIconFor(a.id);
        if (img) {
          const iv = make("UIImageView").initWithImage_(img);
          iv.setFrame_([(slotW - ico) / 2, 0, ico, ico]);
          iv.setContentMode_(1);
          iv.setClipsToBounds_(true);
          iv.layer().setCornerRadius_(10);
          holder.addSubview_(iv);
        }
        holder.addSubview_(makeLabel(a.name, 9, 0.2, sub, [1, ico + 2, slotW - 2, 13]));
        addGesture("UITapGestureRecognizer", "app." + a.id, holder);
        ui.content.addSubview_(holder);
      });
      y += 58 + gap;
    }
  }

  if (pref("showFooter") !== false) {
    const st = readStorage();
    const parts = [];
    if (st) parts.push(L(`存储可用 ${st.freeGB.toFixed(1)} / ${st.totalGB.toFixed(0)} GB`,
      `Storage ${st.freeGB.toFixed(1)} / ${st.totalGB.toFixed(0)} GB free`));
    const up = readUptime();
    if (up) parts.push(up);
    if (parts.length) {
      ui.content.addSubview_(makeLabel(parts.join("  ·  "), 11, 0.25, sub, [pad, y, innerW, 16]));
      y += 16 + 6;
    }
  }

  cardH = y + pad - gap;
}

function refreshTiles() {
  const fg = color("labelColor");
  for (const r of tileRefs) {
    let on = false;
    try { on = !!r.def.active(); } catch (e) {}
    r.view.setBackgroundColor_(on
      ? color("systemBlueColor").call("colorWithAlphaComponent:", 0.85)
      : color("systemBackgroundColor").call("colorWithAlphaComponent:", 0.44));
    r.icon.setTintColor_(on ? color("whiteColor") : fg);
  }
}
function refreshMusicProgress() {
  if (!musicRefs) return;
  const song = musicRefs.song;
  const e = songElapsed(song);
  const ratio = song.length > 0 ? clamp(e / song.length, 0, 1) : 0;
  musicRefs.barFill.setFrame_([0, 0, musicRefs.barW * ratio, 4]);
  musicRefs.timeLbl.setText_(fmtTime(e) + " / " + fmtTime(song.length));
}
function updateSlider(kind, ratio) {
  const s = sliderRefs[kind];
  if (!s) return;
  ratio = clamp(ratio, 0, 1);
  s.fill.setFrame_([0, 0, Math.max(s.h, s.w * ratio), s.h]);
  s.pct.setText_(Math.round(ratio * 100) + "%");
}

// ---------- open / close ----------
function cardFinalFrame() {
  return [(W - cardW) / 2, Math.max(8, (islandRect ? islandRect[1] : 11)), cardW, cardH];
}
function showCard() {
  if (isOpen || locked || landscape) return;
  refreshIslandRect();
  buildCard();
  isOpen = true;
  const gen = ++openGen;
  try { ui.card.setEffect_(makeGlassEffect()); } catch (e) {}
  ui.card.setTransform_([1, 0, 0, 1, 0, 0]);
  ui.card.setFrame_(islandRect.slice());
  ui.card.layer().setCornerRadius_(islandRect[3] / 2);
  ui.black.setFrame_(islandRect.slice());
  ui.black.layer().setCornerRadius_(islandRect[3] / 2);
  ui.black.setAlpha_(0.92);
  ui.black.setHidden_(false);
  ui.content.setAlpha_(0);
  ui.card.setHidden_(false);
  ui.shade.setUserInteractionEnabled_(true);
  animate(0.38, () => {
    ui.card.setFrame_(cardFinalFrame());
    ui.card.layer().setCornerRadius_(36);
    ui.black.setFrame_(cardFinalFrame());
    ui.black.layer().setCornerRadius_(36);
    ui.black.setAlpha_(0);
    ui.content.setAlpha_(1);
    ui.shade.setAlpha_(0.18);
  });
  unreadNotifs = 0;
  if (ui.badge) ui.badge.setHidden_(true);
  hidePeek();
  placePet(true);
  const auto = Number(pref("autoCloseSec")) || 0;
  if (auto > 0) after(auto, () => { if (isOpen && gen === openGen) hideCard(); });
  log(TAG, "展开信息卡", islandKind);
}
function hideCard() {
  if (!isOpen) return;
  isOpen = false;
  openGen++;
  refreshIslandRect();
  animate(0.32, () => {
    ui.card.setFrame_(islandRect.slice());
    ui.card.layer().setCornerRadius_(islandRect[3] / 2);
    ui.black.setFrame_(islandRect.slice());
    ui.black.layer().setCornerRadius_(islandRect[3] / 2);
    ui.black.setAlpha_(0.92);
    ui.content.setAlpha_(0);
    ui.shade.setAlpha_(0);
  });
  after(0.34, () => {
    if (!isOpen) {
      ui.card.setHidden_(true);
      ui.black.setHidden_(true);
      ui.shade.setUserInteractionEnabled_(false);
    }
  });
  placePet(true);
}

// ---------- pet ----------
const PETS = { "小猫": "🐱", "小狗": "🐶", "兔子": "🐰", "狐狸": "🦊", "熊猫": "🐼", "企鹅": "🐧" };
function petSize() { return clamp(Number(pref("petSize")) || 30, 20, 44); }
function petHomeX() {
  // perch on the island's right end (or card's top-right when open)
  if (isOpen) return (W + cardW) / 2 - petSize() * 0.9;
  const r = islandRect || [W / 2 - 62, 11, 125, 37];
  return r[0] + r[2] - petSize() * 0.85;
}
function petY() {
  const top = isOpen ? cardFinalFrame()[1] : (islandRect ? islandRect[1] : 11);
  return top - petSize() * 0.55;
}
function placePet(animated) {
  if (!ui || !ui.pet) return;
  const show = pref("petEnable") !== false && !locked && !landscape && islandKind !== "expanded";
  ui.pet.setHidden_(!show);
  ui.bubble.setHidden_(!show || Date.now() > petBubbleUntil);
  if (!show) return;
  const size = petSize();
  if (petX === null || isOpen) petX = petHomeX();
  const frame = [petX, petY(), petBox(), petBox()];
  if (animated) animate(0.38, () => ui.pet.setFrame_(frame));
  else ui.pet.setFrame_(frame);
  ui.bubble.setFrame_([petX + size * 0.75, petY() - size * 0.55, size, size * 0.8]);
}
function petSay(emoji, seconds) {
  if (!ui || !ui.bubble) return;
  ui.bubble.setText_(emoji);
  petBubbleUntil = Date.now() + (seconds || 2.5) * 1000;
  placePet(false);
}
function petStateEmoji() {
  const bat = readBattery();
  const hour = new Date().getHours();
  if (isDNDOn() || hour >= 23 || hour < 6) return "💤";
  const mc = shared("SBMediaController");
  if (mc && send(mc, "isPlaying")) return "🎵";
  if (bat.charging) return "⚡";
  if (bat.pct >= 0 && bat.pct <= 20) return "🪫";
  return "";
}
function petTickFn() {
  if (!ui || locked || landscape || pref("petEnable") === false) return;
  petTick++;
  catAnimate();
  // gentle bob
  if (!petWalking && !isOpen) {
    const dy = (petTick % 2 === 0) ? -1.5 : 0;
    ui.pet.setTransform_([petDir < 0 ? -1 : 1, 0, 0, 1, 0, dy]);
  }
  // status bubble refresh
  if (Date.now() > petBubbleUntil && petTick % 5 === 0) {
    const e = petStateEmoji();
    if (e) petSay(e, 4);
    else ui.bubble.setHidden_(true);
  }
  // occasional stroll along the island top
  if (!isOpen && !petWalking && pref("petWalk") !== false && islandKind === "idle" && petTick % 17 === 0) {
    const r = islandRect;
    if (!r) return;
    const size = petSize();
    const leftX = r[0] - size * 0.25, rightX = r[0] + r[2] - size * 0.85;
    const target = (petX !== null && Math.abs(petX - leftX) < 4) ? rightX : leftX;
    petDir = target < petX ? -1 : 1;
    petWalking = true;
    ui.pet.setTransform_([petDir < 0 ? -1 : 1, 0, 0, 1, 0, 0]);
    animate(2.6, () => ui.pet.setFrame_([target, petY(), petBox(), petBox()]));
    after(2.7, () => { petX = target; petWalking = false; placePet(false); });
  }
}

// ---------- visibility / lock ----------
function readRealLocked() {
  try {
    const lsm = shared("SBLockScreenManager");
    if (lsm && has(lsm, "isUILocked")) return !!lsm.isUILocked();
  } catch (e) {}
  return locked;
}
function syncVisibility() {
  if (!ui) return;
  refreshIslandRect();
  const canTap = pref("enableTap") !== false && !locked && !landscape && islandKind === "idle" && !isOpen;
  ui.tapZone.setFrame_(islandRect.slice());
  ui.tapZone.setUserInteractionEnabled_(canTap);
  ui.window.setHidden_(locked || landscape);
  updateBadge();
  if (!petWalking) placePet(false);
}

// ---------- build ----------
function build() {
  const scene = send(sb(), "windowSceneManager") && send(sb().windowSceneManager(), "embeddedDisplayWindowScene");
  if (!scene) { after(1.5, () => { if (!ui) build(); }); return; }
  const sz = scene.screen().bounds();
  W = Math.min(sz[2], sz[3]);
  H = Math.max(sz[2], sz[3]);

  const window = make("SBFTouchPassThroughWindow").call("initWithWindowScene:role:debugName:", scene, null, "IslandHub");
  window.setFrame_([0, 0, W, H]);
  window.setWindowLevel_(100000001); // above System Aperture window (IslandPal uses 1e8)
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
  ui.card.layer().setCornerRadius_(36);
  ui.card.setHidden_(true);
  ui.content = ui.card.contentView();
  window.addSubview_(ui.card);
  ui.black = make("UIView").initWithFrame_([0, 0, 10, 10]);
  ui.black.setBackgroundColor_(color("blackColor"));
  ui.black.setUserInteractionEnabled_(false);
  ui.black.setHidden_(true);
  ui.black.setClipsToBounds_(true);
  window.addSubview_(ui.black);

  ui.tapZone = make("UIView").initWithFrame_([W / 2 - 62, 11, 125, 37]);
  ui.tapZone.setBackgroundColor_(color("clearColor"));
  window.addSubview_(ui.tapZone);

  ui.pet = make("UIView").initWithFrame_([W / 2 + 40, 0, petBox(), petBox()]);
  ui.pet.setBackgroundColor_(color("clearColor"));
  ui.pet.setUserInteractionEnabled_(true);
  window.addSubview_(ui.pet);
  rebuildPet();

  ui.badge = makeLabel("", 11, 0.7, color("whiteColor"), [0, 0, 22, 22]);
  ui.badge.setBackgroundColor_(color("systemRedColor"));
  ui.badge.setClipsToBounds_(true);
  ui.badge.layer().setCornerRadius_(11);
  ui.badge.setHidden_(true);
  ui.badge.setUserInteractionEnabled_(false);
  window.addSubview_(ui.badge);

  ui.peek = make("UIVisualEffectView").initWithEffect_(makeGlassEffect());
  ui.peek.setClipsToBounds_(true);
  ui.peek.layer().setCornerRadius_(22);
  ui.peek.setHidden_(true);
  window.addSubview_(ui.peek);
  ui.bubble = makeLabel("", 15, 0.25, color("labelColor"), [0, 0, 30, 24]);
  ui.bubble.setHidden_(true);
  ui.bubble.setUserInteractionEnabled_(false);
  window.addSubview_(ui.bubble);

  ui.haptic = make("UIImpactFeedbackGenerator").initWithStyle_(1);

  addGesture("UITapGestureRecognizer", "island", ui.tapZone);
  addGesture("UITapGestureRecognizer", "pet", ui.pet);
  addGesture("UITapGestureRecognizer", "peek", ui.peek);
  addGesture("UITapGestureRecognizer", "shade", ui.shade);
  addGesture("UIPanGestureRecognizer", "shadepan", ui.shade);
  addGesture("UIPanGestureRecognizer", "cardpan", ui.card);

  landscape = Number(send(sb(), "activeInterfaceOrientation")) >= 3;
  locked = readRealLocked();
  refreshIslandRect();
  petX = petHomeX();
  syncVisibility();

  every(1.0, () => {
    if (!ui) return;
    const realLocked = readRealLocked();
    if (realLocked !== locked) {
      locked = realLocked;
      if (locked && isOpen) hideCard();
    }
    const ls = Number(send(sb(), "activeInterfaceOrientation")) >= 3;
    if (ls !== landscape) {
      landscape = ls;
      if (landscape && isOpen) hideCard();
    }
    if (isOpen && islandKind === "expanded") hideCard();
    syncVisibility();
    if (isOpen) refreshMusicProgress();
    petTickFn();
  });

  after(1.0, () => { try { ensureAppsLoaded(); } catch (e) {} });
  log(TAG, `v${VERSION} 已就绪 · 岛状态`, islandKind, JSON.stringify(islandRect));
}

// ---------- gesture dispatch ----------
hook(TARGET, ACTION, (self, orig, g) => {
  const name = g && has(g, "name") ? String(g.name() || "") : "";
  if (!name.startsWith(PREFIX)) return orig();
  const kind = name.slice(PREFIX.length);

  if (kind === "island") {
    if (islandKind === "idle" && !locked && !landscape) { tick(); showCard(); }
    return;
  }
  if (kind === "pet") {
    tick();
    catJump();
    petSay("❤️", 2);
    if (!isOpen && islandKind === "idle" && !locked && !landscape) showCard();
    else if (isOpen) hideCard();
    return;
  }
  if (kind === "shade") { hideCard(); return; }
  if (kind === "shadepan" || kind === "cardpan") {
    if (isOpen && Number(g.state()) === 2) {
      const tr = g.translationInView_(ui.window);
      if (tr[1] < -48 && Math.abs(tr[1]) > Math.abs(tr[0])) hideCard();
    }
    return;
  }
  if (kind.startsWith("toggle.")) {
    const t = TOGGLES.find(x => x.id === kind.slice(7));
    if (t) {
      tick();
      try { t.fn(); } catch (e) { log(TAG, "开关失败", t.id, String(e)); }
      refreshTiles();
      after(0.35, refreshTiles);
      after(0.8, refreshTiles);
    }
    return;
  }
  if (kind.startsWith("slide.") || kind.startsWith("slidetap.")) {
    const isTap = kind.startsWith("slidetap.");
    const sk = kind.slice(isTap ? 9 : 6);
    const s = sliderRefs[sk];
    if (s) {
      try {
        const pt = g.locationInView_(s.track);
        const ratio = clamp(pt[0] / (s.track.bounds()[2] || 1), 0, 1);
        updateSlider(sk, ratio);
        if (sk === "bri") setBrightness(ratio); else setVolume(ratio);
      } catch (e) {}
    }
    return;
  }
  if (kind.startsWith("music.")) {
    const mc = shared("SBMediaController");
    tick();
    if (kind === "music.play") send(mc, "togglePlayPauseForEventSource:", 0);
    else if (kind === "music.next") send(mc, "changeTrack:eventSource:", 1, 0);
    else if (kind === "music.prev") send(mc, "changeTrack:eventSource:", -1, 0);
    after(0.6, () => { if (isOpen) { buildCard(); ui.card.setFrame_(cardFinalFrame()); } });
    return;
  }
  if (kind === "peek") { hidePeek(); if (!isOpen) showCard(); return; }
  if (kind.startsWith("notif.")) {
    const bid = kind.slice(6);
    tick();
    hideCard();
    after(0.15, () => send(sb(), "launchApplicationWithIdentifier:suspended:", bid, false));
    return;
  }
  if (kind.startsWith("app.")) {
    const bid = kind.slice(4);
    tick();
    hideCard();
    after(0.15, () => send(sb(), "launchApplicationWithIdentifier:suspended:", bid, false));
    return;
  }
});


// ---------- drawn cat ----------
let cat = null; // part refs when petKind is 小猫
function petBox() { return petSize() * 1.55; }
function shape(parent, frame, bg, radius, rot) {
  const v = make("UIView").initWithFrame_(frame);
  v.setBackgroundColor_(bg);
  v.setUserInteractionEnabled_(false);
  if (radius) { v.setClipsToBounds_(true); v.layer().setCornerRadius_(radius); }
  if (rot) v.setTransform_([Math.cos(rot), Math.sin(rot), -Math.sin(rot), Math.cos(rot), 0, 0]);
  parent.addSubview_(v);
  return v;
}
function rebuildPet() {
  if (!ui || !ui.pet) return;
  clearSubviews(ui.pet);
  cat = null;
  const kind = String(pref("petKind") || "小猫");
  const B = petBox(), u = B / 60; // design box 60x60
  if (kind !== "小猫") {
    const lbl = makeLabel(PETS[kind] || "🐱", petSize(), 0.25, color("labelColor"), [0, 0, B, B]);
    lbl.setUserInteractionEnabled_(false);
    ui.pet.addSubview_(lbl);
    return;
  }
  const orange = cls("UIColor").call("colorWithRed:green:blue:alpha:", 0.96, 0.62, 0.28, 1);
  const deep = cls("UIColor").call("colorWithRed:green:blue:alpha:", 0.88, 0.47, 0.18, 1);
  const cream = cls("UIColor").call("colorWithRed:green:blue:alpha:", 1, 0.93, 0.82, 1);
  const pink = cls("UIColor").call("colorWithRed:green:blue:alpha:", 1, 0.62, 0.68, 1);
  const dark = cls("UIColor").call("colorWithRed:green:blue:alpha:", 0.16, 0.12, 0.1, 1);
  const F = (x, y, w, h) => [x * u, y * u, w * u, h * u];

  const tail = shape(ui.pet, F(42, 34, 16, 7), orange, 3.5 * u, -0.7);
  shape(tail, F(11, 0, 5, 7), deep, 2.5 * u);
  const body = shape(ui.pet, F(14, 30, 32, 26), orange, 13 * u);
  shape(body, F(8, 8, 16, 16), cream, 8 * u); // belly
  const legL = shape(ui.pet, F(17, 52, 9, 7), orange, 3.5 * u);
  const legR = shape(ui.pet, F(34, 52, 9, 7), orange, 3.5 * u);
  const head = shape(ui.pet, F(11, 6, 38, 32), orange, 16 * u);
  const earL = shape(head, F(2, -4, 12, 12), orange, 3 * u, 0.5);
  shape(earL, F(3.5, 3.5, 5, 5), pink, 2 * u);
  const earR = shape(head, F(24, -4, 12, 12), orange, 3 * u, -0.5);
  shape(earR, F(3.5, 3.5, 5, 5), pink, 2 * u);
  // forehead stripes
  shape(head, F(15, 2, 2.4, 6), deep, 1.2 * u);
  shape(head, F(19.5, 1.5, 2.4, 6.5), deep, 1.2 * u);
  shape(head, F(24, 2, 2.4, 6), deep, 1.2 * u);
  const eyeL = shape(head, F(9, 14, 4.6, 6), dark, 2.3 * u);
  shape(eyeL, F(0.8, 0.8, 1.6, 1.6), color("whiteColor"), 0.8 * u);
  const eyeR = shape(head, F(24.4, 14, 4.6, 6), dark, 2.3 * u);
  shape(eyeR, F(0.8, 0.8, 1.6, 1.6), color("whiteColor"), 0.8 * u);
  shape(head, F(17.4, 21, 3.2, 2.4), pink, 1.2 * u); // nose
  const mouth = makeLabel("ω", 9 * u, 0.5, dark, F(14, 22.5, 10, 8));
  mouth.setUserInteractionEnabled_(false);
  head.addSubview_(mouth);
  const blushL = shape(head, F(3, 20, 7, 4), pink.call("colorWithAlphaComponent:", 0.55), 2 * u);
  const blushR = shape(head, F(28, 20, 7, 4), pink.call("colorWithAlphaComponent:", 0.55), 2 * u);
  // whiskers
  const whisk = cls("UIColor").call("colorWithRed:green:blue:alpha:", 0.45, 0.35, 0.3, 0.7);
  shape(head, F(-3, 19, 9, 0.9), whisk, 0.45 * u, 0.18);
  shape(head, F(-3, 22.5, 9, 0.9), whisk, 0.45 * u, -0.12);
  shape(head, F(32, 19, 9, 0.9), whisk, 0.45 * u, -0.18);
  shape(head, F(32, 22.5, 9, 0.9), whisk, 0.45 * u, 0.12);
  const pawL = shape(ui.pet, F(20, 44, 8, 9), cream, 4 * u);
  const pawR = shape(ui.pet, F(32, 44, 8, 9), cream, 4 * u);
  cat = { tail, body, head, earL, earR, eyeL, eyeR, legL, legR, pawL, pawR, blushL, blushR, u };
}
function catAnimate() {
  if (!cat || !ui || ui.pet.isHidden()) return;
  const t = petTick;
  const sleeping = isDNDOn() || new Date().getHours() >= 23 || new Date().getHours() < 6;
  const mc = shared("SBMediaController");
  const playing = !!(mc && send(mc, "isPlaying"));
  // breathing
  const br = 1 + (t % 2 === 0 ? 0.025 : 0);
  cat.body.setTransform_([br, 0, 0, 1 + (br - 1) * 0.6, 0, 0]);
  // tail wag
  const wag = Math.sin(t * 1.4) * 0.35 - 0.7;
  cat.tail.setTransform_([Math.cos(wag), Math.sin(wag), -Math.sin(wag), Math.cos(wag), 0, 0]);
  // eyes: sleep closed, else blink every ~4s
  const eyeSY = sleeping ? 0.12 : (t % 4 === 0 ? 0.12 : 1);
  cat.eyeL.setTransform_([1, 0, 0, eyeSY, 0, 0]);
  cat.eyeR.setTransform_([1, 0, 0, eyeSY, 0, 0]);
  // ear twitch occasionally
  const tw = (t % 11 === 0) ? 0.25 : 0;
  cat.earL.setTransform_([Math.cos(0.5 + tw), Math.sin(0.5 + tw), -Math.sin(0.5 + tw), Math.cos(0.5 + tw), 0, 0]);
  // head bob to music / sleepy tilt
  const tilt = sleeping ? 0.14 : playing ? Math.sin(t * 2.2) * 0.1 : Math.sin(t * 0.7) * 0.03;
  const bobY = playing && !sleeping ? Math.abs(Math.sin(t * 2.2)) * -2 * cat.u : 0;
  cat.head.setTransform_([Math.cos(tilt), Math.sin(tilt), -Math.sin(tilt), Math.cos(tilt), 0, bobY]);
  // walk cycle legs
  if (petWalking) {
    const sw = Math.sin(Date.now() / 130) * 0.55;
    cat.legL.setTransform_([Math.cos(sw), Math.sin(sw), -Math.sin(sw), Math.cos(sw), 0, 0]);
    cat.legR.setTransform_([Math.cos(-sw), Math.sin(-sw), -Math.sin(-sw), Math.cos(-sw), 0, 0]);
  } else {
    cat.legL.setTransform_([1, 0, 0, 1, 0, 0]);
    cat.legR.setTransform_([1, 0, 0, 1, 0, 0]);
  }
}
function catJump() {
  if (!cat || !ui) return;
  const u = cat.u;
  animate(0.16, () => ui.pet.setTransform_([1.12, 0, 0, 0.86, 0, 2 * u])); // squash
  after(0.17, () => animate(0.22, () => ui.pet.setTransform_([0.94, 0, 0, 1.08, 0, -13 * u]))); // jump
  after(0.4, () => animate(0.18, () => ui.pet.setTransform_([1.06, 0, 0, 0.94, 0, 0]))); // land
  after(0.6, () => animate(0.16, () => ui.pet.setTransform_([1, 0, 0, 1, 0, 0])));
  // wave right paw
  const wave = -2.4;
  animate(0.2, () => cat.pawR.setTransform_([Math.cos(wave), Math.sin(wave), -Math.sin(wave), Math.cos(wave), 4 * u, -8 * u]));
  after(0.75, () => animate(0.25, () => cat.pawR.setTransform_([1, 0, 0, 1, 0, 0])));
}

// ---------- live notifications ----------
let notifList = [];
let unreadNotifs = 0;
let peekGen = 0;
function timeAgo(ts) {
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return L("刚刚", "now");
  if (sec < 3600) return Math.floor(sec / 60) + L("分钟前", "m");
  if (sec < 86400) return Math.floor(sec / 3600) + L("小时前", "h");
  return Math.floor(sec / 86400) + L("天前", "d");
}
function safeStr(v) { try { return v ? String(v) : ""; } catch (e) { return ""; } }
function captureNotif(req) {
  try {
    let bundleId = safeStr(send(req, "sectionIdentifier"));
    const content = send(req, "content");
    if (!bundleId) {
      const bulletin = send(req, "bulletin");
      if (bulletin) bundleId = safeStr(send(bulletin, "sectionID"));
    }
    const n = {
      bundleId,
      appName: content ? safeStr(send(content, "header")) : "",
      title: content ? safeStr(send(content, "title")) : "",
      subtitle: content ? safeStr(send(content, "subtitle")) : "",
      message: content ? safeStr(send(content, "message")) : "",
      ts: Date.now(),
    };
    if (!n.title && !n.message && !n.appName) return;
    notifList = notifList.filter(x => !(x.bundleId === n.bundleId && x.title === n.title && x.message === n.message));
    notifList.unshift(n);
    if (notifList.length > 20) notifList.length = 20;
    if (!isOpen) {
      unreadNotifs++;
      updateBadge();
      if (pref("notifPeek") !== false && !locked && !landscape && islandKind === "idle") showPeek(n);
    }
    log(TAG, "通知聚合 +1", n.appName || n.bundleId, n.title);
  } catch (e) { log(TAG, "通知捕获失败", String(e)); }
}
function updateBadge() {
  if (!ui || !ui.badge) return;
  if (unreadNotifs <= 0 || locked || landscape || isOpen) { ui.badge.setHidden_(true); return; }
  const r = islandRect || [W / 2 - 62, 11, 125, 37];
  ui.badge.setText_(unreadNotifs > 9 ? "9+" : String(unreadNotifs));
  ui.badge.setFrame_([r[0] - 12, r[1] + r[3] - 14, 22, 22]);
  ui.badge.setHidden_(false);
}
function showPeek(n) {
  if (!ui || !ui.peek) return;
  const gen = ++peekGen;
  clearSubviews(ui.peek.contentView());
  const fg = color("labelColor"), sub = color("secondaryLabelColor");
  const pw = Math.min(W * 0.92, 380), ph = 52;
  const r = islandRect || [W / 2 - 62, 11, 125, 37];
  const img = n.bundleId ? appIconFor(n.bundleId) : null;
  if (img) {
    const iv = make("UIImageView").initWithImage_(img);
    iv.setFrame_([10, 10, 32, 32]);
    iv.setContentMode_(1);
    iv.setClipsToBounds_(true);
    iv.layer().setCornerRadius_(9);
    ui.peek.contentView().addSubview_(iv);
  } else {
    ui.peek.contentView().addSubview_(makeIcon("bell.fill", 20, sub, [16, 16, 20, 20]));
  }
  const head = [n.appName, n.title].filter(Boolean).join(" · ") || L("新通知", "Notification");
  const hLbl = makeLabel(head, 13, 0.6, fg, [52, 7, pw - 64, 17]);
  hLbl.setTextAlignment_(0);
  ui.peek.contentView().addSubview_(hLbl);
  const mLbl = makeLabel(n.message || n.subtitle || "", 12, 0.2, sub, [52, 26, pw - 64, 16]);
  mLbl.setTextAlignment_(0);
  ui.peek.contentView().addSubview_(mLbl);
  ui.peek.setFrame_([(W - pw) / 2, r[1] + r[3] + 8, pw, ph]);
  ui.peek.setAlpha_(0);
  ui.peek.setHidden_(false);
  animate(0.3, () => ui.peek.setAlpha_(1));
  petSay("👀", 2);
  after(3.6, () => { if (gen === peekGen) hidePeek(); });
}
function hidePeek() {
  if (!ui || !ui.peek || ui.peek.isHidden()) return;
  peekGen++;
  animate(0.25, () => ui.peek.setAlpha_(0));
  after(0.27, () => ui.peek.setHidden_(true));
}
try {
  hook("NCNotificationMasterList", "insertNotificationRequest:", (self, orig, req) => {
    const r = orig();
    captureNotif(req);
    return r;
  });
} catch (e) { log(TAG, "通知 hook 失败", String(e)); }

// lock/unlock double insurance (same as EdgeQuickPanel)
try {
  hook("SBCoverSheetPresentationManager", "setCoverSheetPresented:animated:withCompletion:",
    (self, orig, pres, anim, comp) => {
      const r = orig();
      after(0.3, () => {
        locked = readRealLocked();
        if (locked && isOpen) hideCard();
        syncVisibility();
      });
      return r;
    });
} catch (e) { log(TAG, "CoverSheet hook 失败", String(e)); }

try {
  onSwitch(enabled => {
    if (!ui) return;
    if (!enabled && isOpen) hideCard();
    ui.window.setHidden_(!enabled || locked || landscape);
    log(TAG, enabled ? "已启用" : "已隐藏");
  });
  onPrefs(() => {
    if (!ui) return;
    rebuildPet();
    petX = null;
    syncVisibility();
    if (isOpen) { buildCard(); ui.card.setFrame_(cardFinalFrame()); }
  });
} catch (e) {}
after(1.0, () => {
  try { build(); } catch (e) { log(TAG, "build 失败", String(e && e.stack || e)); }
});
