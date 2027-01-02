// CodePop v1.1.1 for jinsb (iOS 27)
// Verification codes from notifications pop as a big liquid-glass pill:
// tap to copy, auto-hide, last-5 history. Pure local, no network.
// Clipboard is only written on tap, never read.

const TAG = "[CodePop]";
const VERSION = "1.1.1";
const TARGET = "SBFloatingDockController";
const ACTION = "handlePresentFloatingDockHoverGesture:";
const PREFIX = "cp.";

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
let history = []; // {code, app, bundleId, kind, ts, validMin}
const defaults = () => cls("NSUserDefaults").standardUserDefaults();
function saveHistory() {
  try {
    const d = defaults();
    send(d, "setObject:forKey:", JSON.stringify(history.slice(0, 10)), "cp.history");
    send(d, "synchronize");
  } catch (e) {}
}
function loadHistory() {
  try {
    const v = send(defaults(), "objectForKey:", "cp.history");
    if (v) history = JSON.parse(String(v)).filter(h => h && h.code);
  } catch (e) { history = []; }
}
function timeAgo(ts) {
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return L("刚刚", "now");
  if (sec < 3600) return Math.floor(sec / 60) + L("分钟前", "m ago");
  if (sec < 86400) return Math.floor(sec / 3600) + L("小时前", "h ago");
  return Math.floor(sec / 86400) + L("天前", "d ago");
}
let current = null, pillGen = 0, histOpen = false;
const iconCache = new Map();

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

// ---------- code extraction ----------
function extractMeta(text) {
  let kind = L("验证码", "Code");
  if (/取件码|提货码|快递柜|驿站/.test(text)) kind = L("取件码", "Pickup");
  else if (/动态码|确认码|安全码/.test(text)) kind = L("安全码", "Security");
  let validMin = 0;
  const vm = /(\d{1,3})\s*分钟(?:内)?(?:有效|过期)/.exec(text) || /valid for (\d{1,3})\s*min/i.exec(text);
  if (vm) validMin = Number(vm[1]) || 0;
  return { kind, validMin };
}
function extractCode(text) {
  if (!text) return null;
  text = text.replace(/(\d)[\s-](?=\d)/g, "$1").replace(/(\d)[\s-](?=\d)/g, "$1");
  const before = /(?<!\d)(\d{4,8})(?!\d)[^\d]{0,10}?(?:验证码|校验码|动态码|确认码|安全码|取件码|提货码)/.exec(text);
  if (before) return before[1];
  const kw = /(?:验证码|校验码|动态码|确认码|安全码|取件码|提货码|verification code|code|otp|pin)[^0-9A-Za-z]{0,16}?([0-9]{4,8}|[A-Za-z0-9]{5,8})/i.exec(text);
  if (kw && /\d/.test(kw[1])) return kw[1].toUpperCase();
  if (pref("keywordOnly")) return null;
  // standalone 6-digit first (most common), then 4/5/7/8; skip years & phone-ish runs
  const runs = text.match(/(?<!\d)\d{4,8}(?!\d)/g) || [];
  const ok = runs.filter(r => !/^(19|20)\d{2}$/.test(r));
  return ok.find(r => r.length === 6) || ok[0] || null;
}
function safeStr(v) { try { return v ? String(v) : ""; } catch (e) { return ""; } }
function capture(req) {
  try {
    let bundleId = safeStr(send(req, "sectionIdentifier"));
    const content = send(req, "content");
    if (!bundleId) {
      const bulletin = send(req, "bulletin");
      if (bulletin) bundleId = safeStr(send(bulletin, "sectionID"));
    }
    const bulletin = send(req, "bulletin");
    const app = (content ? safeStr(send(content, "header")) : "")
      || safeStr(send(bulletin, "title")) || bundleId;
    const text = [
      content ? safeStr(send(content, "title")) : "",
      content ? safeStr(send(content, "subtitle")) : "",
      content ? safeStr(send(content, "message")) : "",
      safeStr(send(bulletin, "message")),
      safeStr(send(bulletin, "subtitle")),
    ].filter(Boolean).join(" ");
    const code = extractCode(text);
    log(TAG, "通知到达", app || "?", "文本长", text.length, code ? "提取到码" : "无码");
    if (!code) return;
    if (history[0] && history[0].code === code && Date.now() - history[0].ts < 4000) return;
    const meta = extractMeta(text);
    const entry = { code, app: app || bundleId, bundleId, kind: meta.kind, validMin: meta.validMin, ts: Date.now() };
    history = history.filter(h => h.code !== code);
    history.unshift(entry);
    if (history.length > 10) history.length = 10;
    saveHistory();
    if (pref("autoCopy")) copyCode(code);
    log(TAG, "捕获验证码", app || bundleId, code.length + "位");
    if (locked && !pref("showOnLock")) return;
    if (landscape) return;
    showPill(entry);
  } catch (e) { log(TAG, "捕获失败", String(e)); }
}

// ---------- pill UI ----------
function pillY(h) {
  const pos = String(pref("position") || "顶部");
  if (pos === "中部") return (H - h) / 2;
  if (pos === "底部") return H - h - 110;
  return 58;
}
function showPill(entry) {
  if (!ui) return;
  current = entry;
  histOpen = false;
  const gen = ++pillGen;
  const fg = color("labelColor"), sub = color("secondaryLabelColor");
  const pw = Math.min(W * 0.86, 340), ph = 64;
  clearSubviews(ui.pill.contentView());
  const img = appIconFor(entry.bundleId);
  if (img) {
    const iv = make("UIImageView").initWithImage_(img);
    iv.setFrame_([12, 16, 32, 32]);
    iv.setContentMode_(1);
    iv.setClipsToBounds_(true);
    iv.layer().setCornerRadius_(9);
    ui.pill.contentView().addSubview_(iv);
  } else {
    ui.pill.contentView().addSubview_(makeIcon("key.fill", 22, color("systemOrangeColor"), [16, 21, 22, 22]));
  }
  const codeLbl = makeLabel(entry.code.split("").join(" "), 27, 0.7, fg, [52, 6, pw - 110, 34]);
  codeLbl.setTextAlignment_(0);
  ui.pill.contentView().addSubview_(codeLbl);
  ui.codeLbl = codeLbl;
  const subLbl = makeLabel("", 11.5, 0.25, sub, [54, 42, pw - 112, 16]);
  subLbl.setTextAlignment_(0);
  ui.pill.contentView().addSubview_(subLbl);
  ui.subLbl = subLbl;
  refreshPillSub();
  const barBg = make("UIView").initWithFrame_([14, ph - 5, pw - 28, 3]);
  barBg.setBackgroundColor_(color("systemBackgroundColor").call("colorWithAlphaComponent:", 0.35));
  barBg.layer().setCornerRadius_(1.5);
  const barFill = make("UIView").initWithFrame_([0, 0, pw - 28, 3]);
  barFill.setBackgroundColor_(color("systemOrangeColor"));
  barFill.layer().setCornerRadius_(1.5);
  barBg.addSubview_(barFill);
  ui.pill.contentView().addSubview_(barBg);
  ui.barFill = barFill; ui.barW = pw - 28; ui.pillShownAt = Date.now();
  const iconHit = make("UIView").initWithFrame_([0, 0, 50, ph]);
  addGesture("UITapGestureRecognizer", "openapp", iconHit);
  ui.pill.contentView().addSubview_(iconHit);
  const histBtn = make("UIView").initWithFrame_([pw - 52, 10, 44, 44]);
  histBtn.addSubview_(makeIcon("clock.arrow.circlepath", 20, sub, [12, 12, 20, 20]));
  addGesture("UITapGestureRecognizer", "history", histBtn);
  ui.pill.contentView().addSubview_(histBtn);

  ui.pill.setFrame_([(W - pw) / 2, pillY(ph) - 14, pw, ph]);
  ui.pill.setAlpha_(0);
  ui.pill.setHidden_(false);
  animate(0.32, () => {
    ui.pill.setFrame_([(W - pw) / 2, pillY(ph), pw, ph]);
    ui.pill.setAlpha_(1);
  });
  tick();
  const sec = clamp(Number(pref("autoHideSec")) || 12, 5, 30);
  after(sec, () => { if (gen === pillGen && !histOpen) hidePill(); });
}
function refreshPillSub() {
  if (!ui || !ui.subLbl || !current) return;
  let txt = (current.kind || L("验证码", "Code")) + (current.app ? " · " + current.app : "");
  if (current.validMin > 0) {
    const left = current.validMin * 60 - Math.floor((Date.now() - current.ts) / 1000);
    txt += left > 0
      ? " · " + L(`有效期剩 ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`, `expires ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`)
      : " · " + L("可能已过期", "may be expired");
  } else {
    txt += " · " + L("点按复制", "Tap to copy");
  }
  if (pref("autoCopy")) txt += " · " + L("已自动复制", "auto-copied");
  ui.subLbl.setText_(txt);
}
function demoEntry() {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  return { code, app: L("演示", "Demo"), bundleId: "", kind: L("验证码", "Code"), validMin: 5, ts: Date.now() };
}
function hidePill() {
  if (!ui || ui.pill.isHidden()) return;
  pillGen++;
  histOpen = false;
  const f = ui.pill.frame();
  animate(0.28, () => {
    ui.pill.setFrame_([f[0], f[1] - 14, f[2], f[3]]);
    ui.pill.setAlpha_(0);
  });
  after(0.3, () => ui.pill.setHidden_(true));
}
function showHistory() {
  if (!ui || !history.length) return;
  histOpen = true;
  const gen = ++pillGen;
  const fg = color("labelColor"), sub = color("secondaryLabelColor");
  const pw = Math.min(W * 0.86, 340);
  const rowH = 44, ph = 34 + Math.min(history.length, 6) * rowH + 8;
  clearSubviews(ui.pill.contentView());
  const head = makeLabel(L("最近验证码", "Recent Codes"), 13, 0.6, sub, [16, 8, pw - 90, 18]);
  head.setTextAlignment_(0);
  ui.pill.contentView().addSubview_(head);
  const clearBtn = make("UIView").initWithFrame_([pw - 76, 4, 62, 26]);
  clearBtn.setBackgroundColor_(color("systemBackgroundColor").call("colorWithAlphaComponent:", 0.44));
  clearBtn.layer().setCornerRadius_(13);
  clearBtn.addSubview_(makeLabel(L("清空", "Clear"), 12, 0.5, color("systemRedColor"), [0, 0, 62, 26]));
  addGesture("UITapGestureRecognizer", "clearhist", clearBtn);
  ui.pill.contentView().addSubview_(clearBtn);
  history.slice(0, 6).forEach((h, i) => {
    const row = make("UIView").initWithFrame_([8, 34 + i * rowH, pw - 16, rowH - 4]);
    row.setBackgroundColor_(color("systemBackgroundColor").call("colorWithAlphaComponent:", 0.4));
    row.layer().setCornerRadius_(12);
    const c = makeLabel(h.code.split("").join(" "), 19, 0.65, fg, [14, 0, 150, rowH - 4]);
    c.setTextAlignment_(0);
    row.addSubview_(c);
    const a = makeLabel((h.app || "") + " " + timeAgo(h.ts), 11.5, 0.25, sub, [pw - 168, 0, 140, rowH - 4]);
    a.setTextAlignment_(2);
    row.addSubview_(a);
    addGesture("UITapGestureRecognizer", "copy." + h.code, row);
    ui.pill.contentView().addSubview_(row);
  });
  animate(0.3, () => ui.pill.setFrame_([(W - pw) / 2, pillY(ph), pw, ph]));
  after(14, () => { if (gen === pillGen) hidePill(); });
}
function copyCode(code) {
  try {
    const pb = cls("UIPasteboard").generalPasteboard();
    send(pb, "setString:", code);
    tick();
    log(TAG, "已复制", code.length + "位");
    return true;
  } catch (e) { log(TAG, "复制失败", String(e)); return false; }
}

// ---------- build ----------
function build() {
  const scene = send(sb(), "windowSceneManager") && send(sb().windowSceneManager(), "embeddedDisplayWindowScene");
  if (!scene) { after(1.5, () => { if (!ui) build(); }); return; }
  const sz = scene.screen().bounds();
  W = Math.min(sz[2], sz[3]);
  H = Math.max(sz[2], sz[3]);

  const window = make("SBFTouchPassThroughWindow").call("initWithWindowScene:role:debugName:", scene, null, "CodePop");
  window.setFrame_([0, 0, W, H]);
  window.setWindowLevel_(1500);
  window.setBackgroundColor_(color("clearColor"));
  window.setHidden_(false);
  whenGone(window, "setHidden:", 1);

  ui = { window, target: make(TARGET) };
  ui.pill = make("UIVisualEffectView").initWithEffect_(makeGlassEffect());
  ui.pill.setClipsToBounds_(true);
  ui.pill.layer().setCornerRadius_(24);
  ui.pill.setHidden_(true);
  window.addSubview_(ui.pill);
  ui.haptic = make("UIImpactFeedbackGenerator").initWithStyle_(1);

  addGesture("UITapGestureRecognizer", "pill", ui.pill);
  const lp = addGesture("UILongPressGestureRecognizer", "dismiss", ui.pill);
  try { send(lp, "setMinimumPressDuration:", 0.45); } catch (e) {}

  landscape = Number(send(sb(), "activeInterfaceOrientation")) >= 3;
  locked = readRealLocked();
  loadHistory();
  if (pref("demoMode")) after(0.6, () => showPill(demoEntry()));
  every(1.0, () => {
    if (ui && !ui.pill.isHidden() && !histOpen) {
      refreshPillSub();
      if (ui.barFill) {
        const sec = clamp(Number(pref("autoHideSec")) || 12, 5, 30);
        const ratio = clamp(1 - (Date.now() - (ui.pillShownAt || Date.now())) / (sec * 1000), 0, 1);
        ui.barFill.setFrame_([0, 0, ui.barW * ratio, 3]);
      }
    }
    const rl = readRealLocked();
    if (rl !== locked) {
      locked = rl;
      if (locked && !pref("showOnLock")) hidePill();
    }
    landscape = Number(send(sb(), "activeInterfaceOrientation")) >= 3;
  });
  log(TAG, `v${VERSION} 已就绪`);
}

hook(TARGET, ACTION, (self, orig, g) => {
  const name = g && has(g, "name") ? String(g.name() || "") : "";
  if (!name.startsWith(PREFIX)) return orig();
  const kind = name.slice(PREFIX.length);
  if (kind === "pill") {
    if (histOpen) { hidePill(); return; }
    if (current && copyCode(current.code)) {
      if (ui.subLbl) ui.subLbl.setText_(L("已复制 ✓", "Copied ✓"));
      const gen = pillGen;
      after(0.9, () => { if (gen === pillGen) hidePill(); });
    }
    return;
  }
  if (kind === "history") { showHistory(); return; }
  if (kind === "openapp") {
    if (current && current.bundleId) {
      tick(); hidePill();
      const bid = current.bundleId;
      after(0.15, () => send(sb(), "launchApplicationWithIdentifier:suspended:", bid, false));
    }
    return;
  }
  if (kind === "clearhist") { history = []; saveHistory(); tick(); hidePill(); return; }
  if (kind.startsWith("copy.")) {
    if (copyCode(kind.slice(5))) after(0.5, hidePill);
    return;
  }
  if (kind === "dismiss") {
    if (Number(g.state()) === 1) hidePill();
    return;
  }
});

for (const [clsName, sel] of [
  ["NCNotificationStructuredListViewController", "insertNotificationRequest:"],
  ["NCNotificationCombinedListViewController", "insertNotificationRequest:forCoalescedNotification:"],
  ["NCNotificationMasterList", "insertNotificationRequest:"],
]) {
  try {
    if (!cls(clsName)) continue;
    const ok = hook(clsName, sel, (self, orig, req) => {
      const r = orig();
      capture(req);
      return r;
    });
    log(TAG, "hook", clsName, ok ? "ok" : "fail");
  } catch (e) { log(TAG, "通知 hook 失败", clsName, String(e)); }
}

try {
  onPrefs(() => { if (ui && pref("demoMode")) showPill(demoEntry()); });
  onSwitch(enabled => {
    if (!ui) return;
    if (!enabled) hidePill();
    ui.window.setHidden_(!enabled);
    log(TAG, enabled ? "已启用" : "已隐藏");
  });
} catch (e) {}
after(1.0, () => {
  try { build(); } catch (e) { log(TAG, "build 失败", String(e && e.stack || e)); }
});
