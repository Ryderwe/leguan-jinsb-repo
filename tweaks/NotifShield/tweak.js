// NotifShield v1.1.0 for jinsb (iOS 27)
// 1. App display-name & Bundle ID matching (no manual Bundle ID lookup required!)
// 2. Notification dedup / anti-spam window
// 3. Scheduled quiet hours (whitelist-only overnight)
// 4. Regex keyword option + Auto/中文/English i18n + strict lock-screen-only privacy shield
// Pure local Objective-C hooks, zero network, safe respondsToSelector guards.

const TAG = "[NotifShield]";
const VERSION = "1.1.0";
let on = true;
let hooked = 0;
let blockedCount = 0;
let maskedCount = 0;
let dedupCount = 0;

let appNameMap = null;
let appNameCount = -1;
const recentNotifs = new Map(); // sig -> timestamp ms

function has(obj, sel) {
  try { return !!obj && !!obj.call("respondsToSelector:", sel); } catch (e) { return false; }
}

function safeCall(obj, sel, ...args) {
  try {
    if (!has(obj, sel)) return null;
    return obj.call(sel, ...args);
  } catch (e) {
    return null;
  }
}

function safeStr(v) {
  if (v === null || v === undefined) return "";
  try { return String(v); } catch (e) { return ""; }
}

function isEn() {
  const opt = safeStr(pref("lang") || "Auto").trim();
  if (opt === "English") return true;
  if (opt === "中文") return false;
  try {
    const langs = cls("NSLocale").call("preferredLanguages");
    if (langs && has(langs, "firstObject")) {
      const first = safeStr(langs.firstObject()).toLowerCase();
      return first.startsWith("en");
    }
  } catch (e) {}
  return false;
}

function defaultMaskText() {
  const custom = safeStr(pref("privacyMaskText") || "").trim();
  if (custom) return custom;
  return isEn() ? "Hidden preview · Unlock to view" : "已隐藏敏感预览 · 解锁后查看";
}

function defaultMaskTitle() {
  return isEn() ? "Private Notification" : "隐私通知";
}

function parseList(key) {
  const raw = safeStr(pref(key) || "");
  return raw
    .split(/[,，\n;；]/)
    .map(s => s.trim())
    .filter(Boolean);
}

function getAppNameMap() {
  try {
    const sc = cls("SBApplicationController");
    if (!sc) return appNameMap || new Map();
    const ctrl = sc.sharedInstance();
    if (!ctrl) return appNameMap || new Map();
    const cnt = Number(safeCall(ctrl, "valueForKeyPath:", "allInstalledApplications.@count")) || 0;
    if (appNameMap && cnt === appNameCount) return appNameMap;
    const ids = safeCall(ctrl, "valueForKeyPath:", "allInstalledApplications.bundleIdentifier");
    const names = safeCall(ctrl, "valueForKeyPath:", "allInstalledApplications.displayName");
    if (!Array.isArray(ids) || !Array.isArray(names) || ids.length !== names.length) {
      return appNameMap || new Map();
    }
    const m = new Map();
    for (let i = 0; i < ids.length; i++) {
      const id = typeof ids[i] === "string" ? ids[i].toLowerCase() : "";
      const nm = typeof names[i] === "string" ? names[i].toLowerCase() : "";
      if (id && nm) m.set(id, nm);
    }
    appNameMap = m;
    appNameCount = cnt;
    return m;
  } catch (e) {
    return appNameMap || new Map();
  }
}

function appMatches(bundleId, appDisplayName, rules) {
  if (!rules.length) return null;
  const bid = safeStr(bundleId).toLowerCase();
  let dname = safeStr(appDisplayName).toLowerCase();
  if (!dname && bid) {
    const m = getAppNameMap();
    dname = m.get(bid) || "";
  }
  for (const r of rules) {
    const rl = r.toLowerCase();
    if (!rl) continue;
    if (bid && (bid === rl || bid.includes(rl))) return r;
    if (dname && (dname === rl || dname.includes(rl))) return r;
  }
  return null;
}

function keywordMatches(text, rules) {
  if (!rules.length || !text) return null;
  const useRe = pref("useRegex") === true;
  const lower = text.toLowerCase();
  for (const kw of rules) {
    if (!kw) continue;
    if (useRe) {
      try {
        const re = new RegExp(kw, "i");
        if (re.test(text)) return kw;
      } catch (e) {
        if (lower.includes(kw.toLowerCase())) return kw;
      }
    } else {
      if (lower.includes(kw.toLowerCase())) return kw;
    }
  }
  return null;
}

function isLocked() {
  try {
    const k = cls("SBLockScreenManager");
    if (!k) return false;
    const mgr = k.sharedInstance();
    if (!mgr) return false;
    if (has(mgr, "isUILocked")) return !!mgr.isUILocked();
    if (has(mgr, "isLockScreenActive")) return !!mgr.isLockScreenActive();
    return false;
  } catch (e) {
    return false;
  }
}

function isQuietHoursNow() {
  if (pref("enableQuietHours") !== true) return false;
  const start = Math.max(0, Math.min(23, Math.floor(Number(pref("quietStart")) || 23)));
  const end = Math.max(0, Math.min(23, Math.floor(Number(pref("quietEnd")) || 8)));
  if (start === end) return false;
  const h = new Date().getHours();
  if (start < end) return h >= start && h < end;
  return h >= start || h < end; // wraps midnight, e.g. 23 -> 8
}

function checkDedup(info) {
  if (pref("enableDedup") === false) return false;
  const winSec = Math.max(5, Math.min(60, Number(pref("dedupWindowSec")) || 15));
  const now = Date.now();
  // Opportunistic cleanup if map grows
  if (recentNotifs.size > 120) {
    for (const [k, ts] of recentNotifs) {
      if (now - ts > winSec * 1000) recentNotifs.delete(k);
    }
  }
  const sig = `${info.bundleId}|${info.title}|${info.message.slice(0, 60)}`;
  const prev = recentNotifs.get(sig);
  recentNotifs.set(sig, now);
  if (prev && (now - prev) < winSec * 1000) {
    return true;
  }
  return false;
}

function extractInfo(req) {
  if (!req) return { bundleId: "", appName: "", title: "", subtitle: "", message: "", content: null };
  let bundleId = safeStr(safeCall(req, "sectionIdentifier"));
  let content = safeCall(req, "content");
  if (!bundleId) {
    const bulletin = safeCall(req, "bulletin");
    if (bulletin) bundleId = safeStr(safeCall(bulletin, "sectionID"));
  }
  let appName = content ? safeStr(safeCall(content, "header")) : "";
  if (!appName && bundleId) {
    appName = getAppNameMap().get(bundleId.toLowerCase()) || "";
  }
  const title = content ? safeStr(safeCall(content, "title")) : "";
  const subtitle = content ? safeStr(safeCall(content, "subtitle")) : "";
  const message = content ? safeStr(safeCall(content, "message")) : "";
  return { bundleId, appName, title, subtitle, message, content };
}

function isWhitelisted(info) {
  const wl = parseList("whitelistApps");
  return !!appMatches(info.bundleId, info.appName, wl);
}

function shouldBlock(info) {
  if (isWhitelisted(info)) return null;

  if (isQuietHoursNow()) {
    return isEn() ? "QuietHours" : "夜间静音";
  }

  if (pref("enableFilter")) {
    const blockAppHit = appMatches(info.bundleId, info.appName, parseList("blockApps"));
    if (blockAppHit) {
      return isEn() ? `AppMute(${blockAppHit})` : `App静音(${blockAppHit})`;
    }
    const text = info.title + " " + info.subtitle + " " + info.message;
    const kwHit = keywordMatches(text, parseList("blockKeywords"));
    if (kwHit) {
      return isEn() ? `Keyword(${kwHit})` : `关键词「${kwHit}」`;
    }
  }

  if (checkDedup(info)) {
    dedupCount++;
    return isEn() ? "Dedup" : "防轰炸去重";
  }
  return null;
}

function shouldMask(info) {
  if (!pref("enablePrivacy")) return null;
  if (!isLocked()) return null;

  const pAppHit = appMatches(info.bundleId, info.appName, parseList("privacyApps"));
  if (pAppHit) {
    return isEn() ? `PrivacyApp(${pAppHit})` : `敏感App(${pAppHit})`;
  }

  const text = info.title + " " + info.subtitle + " " + info.message;
  const kwHit = keywordMatches(text, parseList("privacyKeywords"));
  if (kwHit) {
    return isEn() ? `PrivacyKW(${kwHit})` : `敏感词「${kwHit}」`;
  }
  return null;
}

function applyMask(info) {
  const maskText = defaultMaskText();
  const c = info.content;
  if (!c) return false;
  let changed = false;
  if (has(c, "setMessage:")) {
    safeCall(c, "setMessage:", maskText);
    changed = true;
  }
  if (pref("maskTitleToo") && has(c, "setTitle:")) {
    safeCall(c, "setTitle:", defaultMaskTitle());
    changed = true;
  }
  if (has(c, "setSubtitle:") && info.subtitle) {
    safeCall(c, "setSubtitle:", "");
  }
  return changed;
}

function handleRequest(req, orig, ...args) {
  if (!on || !req) return orig();
  let info;
  try {
    info = extractInfo(req);
  } catch (e) {
    return orig();
  }

  // 1. Quiet hours / promo spam / dedup filter
  const blockReason = shouldBlock(info);
  if (blockReason) {
    blockedCount++;
    if (pref("dryRun")) {
      log(TAG, `[DRY #${blockedCount}]`, blockReason, "|", info.appName || info.bundleId, "|", info.title, "-", info.message.slice(0, 40));
    } else {
      log(TAG, `[BLOCK #${blockedCount}]`, blockReason, "|", info.appName || info.bundleId, "|", info.title);
      return true;
    }
  }

  // 2. Lock-screen sensitive preview shield (strictly lock-screen only)
  const maskReason = shouldMask(info);
  if (maskReason) {
    maskedCount++;
    if (pref("dryRun")) {
      log(TAG, `[DRY-MASK #${maskedCount}]`, maskReason, "|", info.appName || info.bundleId);
    } else {
      const ok = applyMask(info);
      log(TAG, `[MASK #${maskedCount}]`, ok ? "ok" : "readonly", maskReason, "|", info.appName || info.bundleId);
    }
  }

  return orig();
}

function tryHook(className, sel) {
  const k = cls(className);
  if (!k) return false;
  const ok = hook(className, sel, (self, orig, req, ...rest) => handleRequest(req, orig, req, ...rest));
  if (ok) {
    hooked++;
    log(TAG, "hooked", className, sel);
  }
  return ok;
}

// Primary iOS 13–27 notification list hooks
const targets = [
  ["NCNotificationStructuredListViewController", "insertNotificationRequest:"],
  ["NCNotificationCombinedListViewController", "insertNotificationRequest:forCoalescedNotification:"],
  ["NCNotificationMasterList", "insertNotificationRequest:"],
];

for (const [c, s] of targets) {
  tryHook(c, s);
}

// Lock-screen preview fallback hooks
try {
  if (cls("NCNotificationShortLookView")) {
    const ok = hook("NCNotificationShortLookView", "setPrimaryText:", (self, orig, text) => {
      if (!on || !pref("enablePrivacy") || !isLocked()) return orig();
      if (pref("maskTitleToo")) {
        if (keywordMatches(safeStr(text), parseList("privacyKeywords"))) {
          if (!pref("dryRun")) return orig(defaultMaskTitle());
        }
      }
      return orig();
    });
    if (ok) { hooked++; log(TAG, "hooked NCNotificationShortLookView setPrimaryText:"); }
  }
} catch (e) {}

try {
  if (cls("NCNotificationShortLookView")) {
    const ok = hook("NCNotificationShortLookView", "setSecondaryText:", (self, orig, text) => {
      if (!on || !pref("enablePrivacy") || !isLocked()) return orig();
      if (keywordMatches(safeStr(text), parseList("privacyKeywords"))) {
        if (!pref("dryRun")) return orig(defaultMaskText());
      }
      return orig();
    });
    if (ok) { hooked++; log(TAG, "hooked NCNotificationShortLookView setSecondaryText:"); }
  }
} catch (e) {}

log(TAG, `v${VERSION} ready · ${hooked} hooks`);

onSwitch(enabled => {
  on = !!enabled;
  log(TAG, on ? "enabled" : "paused");
});

onPrefs(() => {
  log(TAG, "prefs updated · filter:", !!pref("enableFilter"), "dedup:", pref("enableDedup") !== false, "quiet:", !!pref("enableQuietHours"), "privacy:", !!pref("enablePrivacy"), "regex:", !!pref("useRegex"));
});
