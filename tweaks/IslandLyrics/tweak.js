// IslandLyrics v1.0.0 for jinsb (iOS 27)
// Compact Dynamic-Island-style black pill showing live synced lyrics from
// QQ Music / NetEase / Kugou, tap to expand prev/play/next mini controls.

const TAG = "[IslandLyrics]";
const TARGET = "SBFloatingDockController";
const ACTION = "handlePresentFloatingDockHoverGesture:";
const PREFIX = "ilyr.";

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
const clock = () => Date.now() / 1000 - 978307200;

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

function decodeBase64UTF8(b64) {
  try {
    if (!b64 || typeof b64 !== "string") return "";
    const d = cls("NSData").alloc().initWithBase64EncodedString_options_(b64, 0);
    if (!d) return "";
    const s = cls("NSString").alloc().initWithData_encoding_(d, 4);
    return typeof s === "string" ? s : String(s || "");
  } catch (e) { return ""; }
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function parseLyrics(source) {
  const byTime = new Map();
  let shift = 0;
  for (const raw of decodeHtml(source).split(/\r\n|\r|\n/)) {
    const off = /^\s*\[offset:\s*([+-]?\d+)\s*\]/i.exec(raw);
    if (off) { shift = Number(off[1]) / 1000; continue; }
    const times = [];
    let rest = raw.trim(), tag;
    while ((tag = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]\s*/.exec(rest))) {
      times.push(Number(tag[1]) * 60 + Number(tag[2]) + (tag[3] ? Number(tag[3]) / 10 ** tag[3].length : 0));
      rest = rest.slice(tag[0].length);
    }
    const text = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, "").replace(/\s+/g, " ").trim().slice(0, 140);
    for (const at of times) if (!byTime.get(at)) byTime.set(at, text);
  }
  const lines = [...byTime].map(([at, text]) => ({ at: Math.max(0, at - shift), text })).sort((a, b) => a.at - b.at);
  return lines.some(l => l.text) ? lines.slice(0, 2000) : [];
}

function lineAt(lines, sec) {
  let lo = 0, hi = lines.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (lines[mid].at <= sec) lo = mid + 1; else hi = mid; }
  return lo - 1;
}

const cleanArtist = a => String(a || "").replace(/(\S)\s+•\s.*$/s, "$1").replace(/\s*[/、,&]\s*.*$/, "").trim();
const cleanTitle = t => String(t || "").replace(/\([^()]*\)|\[[^\[\]]*\]|【[^【】]*】|（[^（）]*）/g, " ").replace(/\s+/g, " ").trim();
const looksLikeLyricLine = s => {
  const t = String(s || "").trim();
  return !t || /[，。！？；：、…~～「」『』]/.test(t) || t.length > 22 || (/[\u4e00-\u9fff]/.test(t) && t.length > 10 && /\s/.test(t));
};
const effArtist = song => { const r = cleanArtist(song && song.artist); return looksLikeLyricLine(r) ? "" : r; };
const songKeyOf = song => (cleanTitle(song && song.title) || (song && song.title) || "") + "\n" + Math.round((song && song.length) || 0);
const norm = s => String(s || "").toLowerCase().replace(/[\s\-_.,'"`()（）\[\]【】!！?？·•/]/g, "");

const activeStops = new Set();
function fetchJSON(urlStr, headers, done) {
  try {
    const cfg = cls("NSURLSessionConfiguration").ephemeralSessionConfiguration();
    const cache = cls("NSURLCache").alloc().initWithMemoryCapacity_diskCapacity_directoryURL_(4 << 20, 0, null);
    cfg.setHTTPAdditionalHeaders_(Object.assign({ "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15" }, headers || {}));
    cfg.setTimeoutIntervalForResource_(9);
    cfg.setURLCache_(cache);
    const session = cls("NSURLSession").sessionWithConfiguration_(cfg);
    const req = cls("NSURLRequest").requestWithURL_(cls("NSURL").URLWithString_(urlStr));
    const task = session.dataTaskWithRequest_(req);
    let looks = 0, finished = false, t = null;
    const stop = () => {
      if (finished) return;
      finished = true; activeStops.delete(stop);
      if (t) { t(); t = null; }
      try { session.invalidateAndCancel(); } catch (e) {}
    };
    activeStops.add(stop);
    task.resume();
    t = every(0.22, () => {
      try {
        if (task.state() !== 3) return;
        const err = task.valueForKeyPath_("error.code");
        const st = err ? 0 : (Number(task.valueForKeyPath_("response.statusCode")) || 0);
        const kept = st === 200 ? cache.cachedResponseForRequest_(req) : null;
        if (st === 200 && !kept && ++looks < 5) return;
        let body = null;
        if (kept) { const d = kept.data(); if (d && d.length() <= 512 * 1024) body = cls("NSJSONSerialization").JSONObjectWithData_options_error_(d, 0, 0); }
        stop(); done(st, body);
      } catch (e) { stop(); done(0, null); }
    });
  } catch (e) { done(0, null); }
}

function cancelAll() { for (const f of [...activeStops]) try { f(); } catch (e) {} }

function fetchQQ(song, key, cb) {
  const title = cleanTitle(song.title) || song.title, artist = effArtist(song);
  const kw = encodeURIComponent((title + (artist ? " " + artist : "")).trim());
  const hdr = { "Referer": "https://y.qq.com/" };
  fetchJSON(`https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=${kw}&inCharset=utf-8&outCharset=utf-8`, hdr, (st, body) => {
    if (key !== curKey) return;
    const items = body && body.data && body.data.song && Array.isArray(body.data.song.itemlist) ? body.data.song.itemlist : [];
    if (st !== 200 || !items.length) { cb([], ""); return; }
    const best = items.find(it => norm(it.name) === norm(title)) || items[0];
    if (!best || !best.mid) { cb([], ""); return; }
    fetchJSON(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(best.mid)}&g_tk=5381&loginUin=0&hostUin=0&format=json&nobase64=1&inCharset=utf8&outCharset=utf-8&platform=yqq`, hdr, (st2, b2) => {
      if (key !== curKey) return;
      const lines = (st2 === 200 && b2 && b2.lyric) ? parseLyrics(b2.lyric) : [];
      cb(lines, lines.length ? "QQ" : "");
    });
  });
}

function fetchNE(song, key, cb) {
  const title = cleanTitle(song.title) || song.title, artist = effArtist(song);
  const kw = encodeURIComponent((title + (artist ? " " + artist : "")).trim());
  const hdr = { "Referer": "https://music.163.com/" };
  fetchJSON(`https://music.163.com/api/search/get?s=${kw}&type=1&offset=0&limit=5`, hdr, (st, body) => {
    if (key !== curKey) return;
    const songs = body && body.result && Array.isArray(body.result.songs) ? body.result.songs : [];
    if (st !== 200 || !songs.length) { cb([], ""); return; }
    const best = songs.find(s => norm(s.name) === norm(title)) || songs[0];
    if (!best || !best.id) { cb([], ""); return; }
    fetchJSON(`https://music.163.com/api/song/lyric?os=pc&id=${encodeURIComponent(String(best.id))}&lv=-1&kv=-1&tv=-1`, hdr, (st2, b2) => {
      if (key !== curKey) return;
      const raw = b2 && b2.lrc && b2.lrc.lyric;
      const lines = (st2 === 200 && raw && !b2.nolyric && !b2.uncollected) ? parseLyrics(raw) : [];
      cb(lines, lines.length ? "网" : "");
    });
  });
}

function fetchKG(song, key, cb) {
  const title = cleanTitle(song.title) || song.title, artist = effArtist(song);
  const kw = encodeURIComponent((title + (artist ? " " + artist : "")).trim());
  const durMs = song.length > 0 ? Math.round(song.length * 1000) : "";
  fetchJSON(`https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${kw}&duration=${durMs}&hash=`, {}, (st, body) => {
    if (key !== curKey) return;
    const cands = body && Array.isArray(body.candidates) ? body.candidates : [];
    if (st !== 200 || !cands.length) { cb([], ""); return; }
    const c = cands[0];
    fetchJSON(`https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(c.id)}&accesskey=${encodeURIComponent(c.accesskey)}&fmt=lrc&charset=utf8`, {}, (st2, b2) => {
      if (key !== curKey) return;
      const raw = (st2 === 200 && b2 && b2.content) ? decodeBase64UTF8(b2.content) : "";
      const lines = raw ? parseLyrics(raw) : [];
      cb(lines, lines.length ? "狗" : "");
    });
  });
}

const cacheMap = new Map();
function loadLyrics(song, key, cb) {
  cancelAll();
  if (cacheMap.has(key)) { const h = cacheMap.get(key); cb(h.lines, h.src); return; }
  const p = String(pref("lyricSource") || "QQ优先");
  const chain = p === "网易云优先" ? [fetchNE, fetchQQ, fetchKG] : p === "酷狗优先" ? [fetchKG, fetchQQ, fetchNE] : [fetchQQ, fetchNE, fetchKG];
  function step(i) {
    if (key !== curKey) return;
    if (i >= chain.length) { cacheMap.set(key, { lines: [], src: "" }); cb([], ""); return; }
    chain[i](song, key, (lines, src) => {
      if (key !== curKey) return;
      if (lines.length) { cacheMap.set(key, { lines, src }); if (cacheMap.size > 30) cacheMap.delete(cacheMap.keys().next().value); cb(lines, src); }
      else step(i + 1);
    });
  }
  step(0);
}

let mrSource = null;
function ensureMR() {
  if (mrSource) return mrSource;
  try { const k = cls("MRNowPlayingController"); if (k && has(k, "localRouteController")) { mrSource = send(k, "localRouteController"); send(mrSource, "beginLoadingUpdates"); } } catch (e) {}
  return mrSource;
}

function readNP() {
  const mc = shared("SBMediaController");
  const mcPlaying = !!(mc && send(mc, "isPlaying"));
  try {
    const src = ensureMR();
    const item = src && send(send(send(src, "response"), "playbackQueue"), "contentItemWithOffset:", 0);
    const data = item && send(item, "metadata");
    if (data) {
      const str = k => { const v = send(data, "valueForKey:", k); return typeof v === "string" ? v : ""; };
      const title = str("title");
      if (title) {
        const length = Number(send(data, "valueForKey:", "duration")) || 0;
        const elapsed = Number(send(data, "valueForKey:", "elapsedTime"));
        const rawRate = send(data, "valueForKey:", "playbackRate");
        const rate = rawRate !== null && rawRate !== undefined ? Math.max(0, Number(rawRate)) : (mcPlaying ? 1 : 0);
        const since = Number(send(data, "valueForKey:", "elapsedTimeTimestamp")) || 0;
        return { title, artist: str("trackArtistName") || str("artistName"), length, elapsed: Number.isFinite(elapsed) ? elapsed : -1, rate, since, playing: rate > 0 || mcPlaying };
      }
    }
  } catch (e) {}
  return null;
}

let on = true, locked = false, expanded = false, W = 0, H = 0;
let ui = null, curKey = "", curLines = [], curSrc = "";
let localElap = 0, lastSync = -1, lastTick = Date.now(), collapseId = 0;

function layoutPill() {
  if (!ui) return;
  const top = clamp(Number(pref("topOffset")) || 54, 8, 120);
  const pw = clamp(Number(pref("pillWidth")) || 260, 180, Math.min(340, W - 20));
  const ph = expanded ? 72 : 32;
  const x = Math.round((W - pw) / 2);
  ui.pill.setFrame_([x, top, pw, ph]);
  ui.pill.layer().setCornerRadius_(expanded ? 22 : 16);
  ui.pill.setAlpha_(clamp(Number(pref("opacity")) || 0.92, 0.5, 1));

  ui.noteImg.setFrame_([11, 8, 16, 16]);
  const showB = !!pref("showBadge") && !!curSrc;
  const badgeW = showB ? 22 : 0;
  ui.badge.setHidden_(!showB);
  ui.badge.setFrame_([pw - badgeW - 10, 9, 20, 14]);
  ui.lyricLbl.setFrame_([32, 6, pw - 42 - badgeW, 20]);
  ui.lyricLbl.setFont_(cls("UIFont").call("systemFontOfSize:weight:", clamp(Number(pref("fontSize")) || 12.5, 11, 16), 0.55));

  ui.ctrlRow.setHidden_(!expanded);
  ui.ctrlRow.setFrame_([0, 32, pw, 36]);
  const mid = pw / 2;
  ui.prevBtn.setFrame_([mid - 74, 4, 34, 28]);
  ui.playBtn.setFrame_([mid - 18, 4, 36, 28]);
  ui.nextBtn.setFrame_([mid + 40, 4, 34, 28]);
}

function tick() {
  if (pref("haptics") && ui && ui.haptic) try { ui.haptic.impactOccurred(); } catch (e) {}
}

function setExpanded(exp) {
  if (!ui || expanded === exp) return;
  expanded = exp;
  tick();
  animate(0.22, layoutPill);
  if (expanded) {
    const id = ++collapseId;
    after(5, () => { if (id === collapseId && expanded) setExpanded(false); });
  }
}

function poll() {
  if (!ui || !on || locked) return;
  const song = readNP();
  if (!song) {
    ui.window.setHidden_(!!pref("autoHide"));
    if (!pref("autoHide")) { ui.lyricLbl.setText_("♪  等待播放"); ui.badge.setText_(""); }
    return;
  }
  ui.window.setHidden_(false);
  const key = songKeyOf(song);
  if (key !== curKey) {
    curKey = key; curLines = []; curSrc = "";
    localElap = song.elapsed >= 0 ? song.elapsed : 0; lastSync = localElap; lastTick = Date.now();
    ui.lyricLbl.setText_(song.title);
    ui.badge.setText_("");
    loadLyrics(song, key, (lines, src) => {
      if (key !== curKey) return;
      curLines = lines; curSrc = src;
      if (ui) { ui.badge.setText_(src); layoutPill(); }
    });
  }
  const now = Date.now(), dt = Math.min(1.5, Math.max(0, (now - lastTick) / 1000)); lastTick = now;
  if (song.elapsed >= 0 && song.since > 0) { localElap = song.elapsed + Math.max(0, clock() - song.since) * (song.rate || 1); lastSync = song.elapsed; }
  else if (song.elapsed >= 0 && Math.abs(song.elapsed - lastSync) > 0.8) { localElap = song.elapsed; lastSync = song.elapsed; }
  else if (song.playing) { localElap += dt * (song.rate > 0 ? song.rate : 1); }

  if (curLines.length) {
    const idx = lineAt(curLines, localElap + 0.18);
    ui.lyricLbl.setText_(idx >= 0 ? (curLines[idx].text || song.title) : song.title);
  }
  ui.playBtn.setImage_(cls("UIImage").call("systemImageNamed:", song.playing ? "pause.fill" : "play.fill"));
}

function build() {
  const scene = send(sb(), "windowSceneManager") && send(sb().windowSceneManager(), "embeddedDisplayWindowScene");
  if (!scene) { after(1.5, () => { if (!ui) build(); }); return; }
  const sz = scene.screen().bounds();
  W = Math.min(sz[2], sz[3]); H = Math.max(sz[2], sz[3]);
  const window = make("SBFTouchPassThroughWindow").call("initWithWindowScene:role:debugName:", scene, null, "IslandLyrics");
  window.setFrame_([0, 0, W, H]);
  window.setWindowLevel_(1600);
  window.setBackgroundColor_(color("clearColor"));
  whenGone(window, "setHidden:", 1);

  ui = { window, target: make(TARGET) };
  ui.pill = make("UIView").initWithFrame_([0, 0, 260, 32]);
  ui.pill.setBackgroundColor_(color("blackColor"));
  ui.pill.setClipsToBounds_(true);
  ui.pill.layer().setCornerRadius_(16);
  window.addSubview_(ui.pill);

  ui.noteImg = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", "music.note"));
  ui.noteImg.setTintColor_(color("systemGreenColor"));
  ui.noteImg.setContentMode_(1);
  ui.pill.addSubview_(ui.noteImg);

  ui.lyricLbl = make("UILabel").initWithFrame_([32, 6, 200, 20]);
  ui.lyricLbl.setTextColor_(color("whiteColor"));
  ui.lyricLbl.setTextAlignment_(1);
  ui.lyricLbl.setText_("♪  等待播放");
  ui.pill.addSubview_(ui.lyricLbl);

  ui.badge = make("UILabel").initWithFrame_([230, 9, 20, 14]);
  ui.badge.setFont_(cls("UIFont").call("systemFontOfSize:weight:", 9, 0.5));
  ui.badge.setTextColor_(color("lightGrayColor"));
  ui.badge.setTextAlignment_(2);
  ui.pill.addSubview_(ui.badge);

  ui.ctrlRow = make("UIView").initWithFrame_([0, 32, 260, 36]);
  ui.ctrlRow.setHidden_(true);
  function addIconBtn(name, icon) {
    const im = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", icon));
    im.setTintColor_(color("whiteColor"));
    im.setContentMode_(1);
    im.setUserInteractionEnabled_(true);
    const g = make("UITapGestureRecognizer").call("initWithTarget:action:", ui.target, ACTION);
    g.setName_(PREFIX + name);
    im.addGestureRecognizer_(g);
    ui.ctrlRow.addSubview_(im);
    return im;
  }
  ui.prevBtn = addIconBtn("prev", "backward.fill");
  ui.playBtn = addIconBtn("play", "play.fill");
  ui.nextBtn = addIconBtn("next", "forward.fill");
  ui.pill.addSubview_(ui.ctrlRow);

  const tapG = make("UITapGestureRecognizer").call("initWithTarget:action:", ui.target, ACTION);
  tapG.setName_(PREFIX + "tap");
  ui.pill.addGestureRecognizer_(tapG);

  ui.haptic = make("UIImpactFeedbackGenerator").initWithStyle_(1);
  layoutPill();
  after(0.8, () => { try { ensureMR(); } catch (e) {} });
  every(0.5, poll);
  log(TAG, "v1.0.0 已就绪");
}

hook(TARGET, ACTION, (self, orig, g) => {
  const name = g && has(g, "name") ? String(g.name() || "") : "";
  if (!name.startsWith(PREFIX)) return orig();
  const k = name.slice(PREFIX.length);
  if (k === "tap") { setExpanded(!expanded); return; }
  if (k === "prev") { tick(); send(shared("SBMediaController"), "changeTrack:eventSource:", -1, 0); collapseId++; after(0.35, poll); return; }
  if (k === "play") { tick(); send(shared("SBMediaController"), "togglePlayPauseForEventSource:", 0); collapseId++; after(0.2, poll); return; }
  if (k === "next") { tick(); send(shared("SBMediaController"), "changeTrack:eventSource:", 1, 0); collapseId++; after(0.35, poll); return; }
});

if (cls("SBLockScreenManager")) {
  hook("SBLockScreenManager", "lockUIFromSource:withOptions:", (s, o) => { locked = true; if (ui) ui.window.setHidden_(true); return o(); });
  hook("SBLockScreenManager", "_finishUIUnlockFromSource:withOptions:", (s, o) => { const r = o(); locked = false; poll(); return r; });
}

onSwitch(en => { on = !!en; if (ui) ui.window.setHidden_(!on || locked); });
onPrefs(() => { layoutPill(); poll(); });
after(0.4, build);
