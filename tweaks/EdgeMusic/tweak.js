// EdgeMusic v1.0.0 for jinsb (iOS 27)
// Sleek frosted-glass sidebar music player:
// - Album cover (tap to jump straight into the playing music app)
// - Live song title, artist, progress bar, elapsed / total duration
// - Previous / Play-Pause / Next controls via SBMediaController
// - Optional real-time synced lyrics from lrclib.net (zero blocks: NSURLSession + ephemeral NSURLCache polling)
// Defaults to Left edge so it sits peacefully alongside EdgeQuickPanel on the Right.

const TAG = "[EdgeMusic]";
const VERSION = "1.0.0";
const TARGET = "SBFloatingDockController";
const ACTION = "handlePresentFloatingDockHoverGesture:";
const PREFIX = "emusic.";
const HANDLE_W = 54, HANDLE_H = 38, OFF_X = 22, NUB_X = 16;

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
const isRight = () => pref("side") === "Right";
const clock = () => Date.now() / 1000 - 978307200; // seconds since 2001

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

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ":" + (r < 10 ? "0" : "") + r;
}

// ---- Synced LRC lyrics parser & LRCLIB async fetcher (no ObjC blocks!) ----
function parseLyrics(source) {
  const byTime = new Map();
  let shift = 0;
  for (const raw of String(source || "").split(/\r\n|\r|\n/)) {
    const off = /^\s*\[offset:\s*([+-]?\d+)\s*\]/i.exec(raw);
    if (off) { shift = Number(off[1]) / 1000; continue; }
    const times = [];
    let rest = raw.trim(), tag;
    while ((tag = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]\s*/.exec(rest))) {
      times.push(Number(tag[1]) * 60 + Number(tag[2]) + (tag[3] ? Number(tag[3]) / 10 ** tag[3].length : 0));
      rest = rest.slice(tag[0].length);
    }
    const text = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
    for (const at of times) if (!byTime.get(at)) byTime.set(at, text);
  }
  const lines = [...byTime].map(([at, text]) => ({ at: Math.max(0, at - shift), text })).sort((a, b) => a.at - b.at);
  return lines.some(l => l.text) ? lines.slice(0, 2000) : [];
}

function lineAt(lines, sec) {
  let lo = 0, hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].at <= sec) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

const cleanArtist = a => String(a || "").replace(/(\S)\s+•\s.*$/s, "$1").replace(/\s+-\s+topic$/i, "").replace(/\s*vevo$/i, "").trim();
const cleanTitle = t => String(t || "").replace(/\([^()]*\)|\[[^\[\]]*\]|【[^【】]*】/g, " ").replace(/\s+/g, " ").trim();

let activeFetchStop = null;
const lyricsCache = new Map(); // songKey -> lines[]

function fetchJSON(urlStr, done) {
  try {
    const cfg = cls("NSURLSessionConfiguration").ephemeralSessionConfiguration();
    const cache = cls("NSURLCache").alloc().initWithMemoryCapacity_diskCapacity_directoryURL_(4 << 20, 0, null);
    cfg.setHTTPAdditionalHeaders_({ "User-Agent": "EdgeMusic/1.0.0 (jinsb tweak)" });
    cfg.setTimeoutIntervalForResource_(12);
    cfg.setURLCache_(cache);
    const session = cls("NSURLSession").sessionWithConfiguration_(cfg);
    const req = cls("NSURLRequest").requestWithURL_(cls("NSURL").URLWithString_(urlStr));
    const task = session.dataTaskWithRequest_(req);
    let looks = 0;
    task.resume();
    const stop = () => { stopTimer(); try { session.invalidateAndCancel(); } catch (e) {} };
    const stopTimer = every(0.25, () => {
      try {
        if (task.state() !== 3) return;
        const err = task.valueForKeyPath_("error.code");
        const status = err ? 0 : (Number(task.valueForKeyPath_("response.statusCode")) || 0);
        const kept = status === 200 ? cache.cachedResponseForRequest_(req) : null;
        if (status === 200 && !kept && ++looks < 4) return;
        let body = null;
        if (kept) {
          const data = kept.data();
          if (data && data.length() <= 256 * 1024) {
            body = cls("NSJSONSerialization").JSONObjectWithData_options_error_(data, 0, 0);
          }
        }
        stop();
        done(status, body);
      } catch (e) {
        stop();
        done(0, null);
      }
    });
    return stop;
  } catch (e) {
    done(0, null);
    return () => {};
  }
}

function requestLyricsFor(song, onReady) {
  if (activeFetchStop) { activeFetchStop(); activeFetchStop = null; }
  if (!pref("enableLyrics") || !song || !song.title) { onReady([]); return; }
  const key = [song.title, cleanArtist(song.artist), Math.round(song.length || 0)].join("\n");
  if (lyricsCache.has(key)) { onReady(lyricsCache.get(key)); return; }

  const title = encodeURIComponent(cleanTitle(song.title) || song.title);
  const artist = encodeURIComponent(cleanArtist(song.artist));
  const dur = Math.round(song.length || 0);
  const urls = [];
  if (artist && dur > 0) urls.push(`https://lrclib.net/api/get?track_name=${title}&artist_name=${artist}&duration=${dur}`);
  if (artist) urls.push(`https://lrclib.net/api/get?track_name=${title}&artist_name=${artist}`);
  urls.push(`https://lrclib.net/api/search?q=${encodeURIComponent((cleanTitle(song.title) + " " + cleanArtist(song.artist)).trim())}`);

  function tryNext(idx) {
    if (idx >= urls.length) {
      lyricsCache.set(key, []);
      onReady([]);
      return;
    }
    activeFetchStop = fetchJSON(urls[idx], (status, body) => {
      activeFetchStop = null;
      if (key !== currentSongKey) return;
      if (status === 200 && body) {
        const rec = Array.isArray(body) ? body.find(r => r && r.syncedLyrics) || body[0] : body;
        if (rec && rec.syncedLyrics) {
          const parsed = parseLyrics(rec.syncedLyrics);
          if (parsed.length) {
            lyricsCache.set(key, parsed);
            if (lyricsCache.size > 30) lyricsCache.delete(lyricsCache.keys().next().value);
            onReady(parsed);
            return;
          }
        }
      }
      after(0.2, () => { if (key === currentSongKey) tryNext(idx + 1); });
    });
  }
  tryNext(0);
}

// ---- Now playing reader (MRNowPlayingController with SBMediaController fallback) ----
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

function readNowPlaying() {
  // 1. Preferred iOS 27 path: MRNowPlayingController
  try {
    const src = ensureMRSource();
    const resp = src && send(src, "response");
    const q = resp && send(resp, "playbackQueue");
    const item = q && send(q, "contentItemWithOffset:", 0);
    const data = item && send(item, "metadata");
    if (data) {
      const str = k => { const v = send(data, "valueForKey:", k); return typeof v === "string" ? v : ""; };
      const num = k => { const v = Number(send(data, "valueForKey:", k)); return Number.isFinite(v) ? v : 0; };
      const title = str("title");
      if (title) {
        let artworkData = null;
        try {
          const art = send(item, "artwork");
          artworkData = art ? send(art, "imageData") : null;
        } catch (e) {}
        return {
          title,
          artist: str("trackArtistName"),
          album: str("albumName"),
          length: num("duration"),
          elapsed: num("elapsedTime"),
          rate: Math.max(0, num("playbackRate")),
          since: num("elapsedTimeTimestamp"),
          artworkData,
        };
      }
    }
  } catch (e) {}

  // 2. Fallback: SBMediaController._nowPlayingInfo
  try {
    const mc = shared("SBMediaController");
    const info = mc && send(mc, "_nowPlayingInfo");
    if (info) {
      const get = k => send(info, "objectForKey:", k);
      const title = String(get("kMRMediaRemoteNowPlayingInfoTitle") || "");
      if (title) {
        const rate = get("kMRMediaRemoteNowPlayingInfoPlaybackRate");
        return {
          title,
          artist: String(get("kMRMediaRemoteNowPlayingInfoArtist") || ""),
          album: String(get("kMRMediaRemoteNowPlayingInfoAlbum") || ""),
          length: Number(get("kMRMediaRemoteNowPlayingInfoDuration")) || 0,
          elapsed: Number(get("kMRMediaRemoteNowPlayingInfoElapsedTime")) || 0,
          rate: rate !== null && rate !== undefined ? Number(rate) : (send(mc, "isPlaying") ? 1 : 0),
          since: clock(),
          artworkData: get("kMRMediaRemoteNowPlayingInfoArtworkData"),
        };
      }
    }
  } catch (e) {}

  return null;
}

function currentElapsed(song) {
  if (!song) return 0;
  const e = song.elapsed + (song.since > 0 ? Math.max(0, clock() - song.since) * song.rate : 0);
  return Math.max(0, song.length > 0 ? Math.min(song.length, e) : e);
}

// ---- UI state ----
let on = true, locked = false, landscape = false, isOpen = false, nubbed = false;
let W = 0, H = 0, handleY = 0, idleId = 0, dragStartY = 0;
let panelW = 286, panelH = 268;
let ui = null, state = null, pollStop = null;
let currentSongKey = "", currentSong = null, currentLyrics = [];

function tick() {
  if (pref("haptics") && ui && ui.haptic) {
    try { ui.haptic.impactOccurred(); } catch (e) {}
  }
}

function makeLabel(text, size, weight, tint, frame, align) {
  const l = make("UILabel").initWithFrame_(frame);
  l.setText_(text);
  l.setFont_(cls("UIFont").call("systemFontOfSize:weight:", size, weight));
  l.setTextColor_(tint);
  l.setTextAlignment_(align === undefined ? 0 : align);
  return l;
}

function addGesture(kind, name, view) {
  const g = make(kind).call("initWithTarget:action:", ui.target, ACTION);
  g.setName_(PREFIX + name);
  view.addGestureRecognizer_(g);
  return g;
}

function updateUI() {
  if (!ui || !isOpen) return;
  const song = readNowPlaying();
  if (!song) {
    ui.titleLbl.setText_("当前无播放内容");
    ui.artistLbl.setText_("打开音乐 / 网易云 / Spotify 即可同步");
    ui.lyricCur.setText_("♪  等待播放中");
    ui.lyricNext.setText_("");
    ui.timeLeft.setText_("0:00");
    ui.timeRight.setText_("0:00");
    ui.progFill.setFrame_([0, 0, 0, 3]);
    ui.playImg.setImage_(cls("UIImage").call("systemImageNamed:", "play.fill"));
    return;
  }

  currentSong = song;
  const key = [song.title, cleanArtist(song.artist), Math.round(song.length || 0)].join("\n");
  if (key !== currentSongKey) {
    currentSongKey = key;
    currentLyrics = [];
    ui.titleLbl.setText_(song.title);
    ui.artistLbl.setText_(cleanArtist(song.artist) || song.album || "未知歌手");

    // Artwork
    let img = null;
    if (song.artworkData) {
      try { img = cls("UIImage").call("imageWithData:", song.artworkData); } catch (e) {}
    }
    if (img) {
      ui.coverImg.setImage_(img);
      ui.coverImg.setContentMode_(2); // scaleAspectFill
    } else {
      ui.coverImg.setImage_(cls("UIImage").call("systemImageNamed:", "music.note"));
      ui.coverImg.setContentMode_(1);
    }

    if (pref("enableLyrics")) {
      ui.lyricCur.setText_("正在匹配歌词…");
      ui.lyricNext.setText_("");
      requestLyricsFor(song, lines => {
        if (key !== currentSongKey) return;
        currentLyrics = lines;
        if (!lines.length && isOpen && ui) {
          ui.lyricCur.setText_("暂无同步歌词");
          ui.lyricNext.setText_("");
        }
      });
    } else {
      ui.lyricCur.setText_("歌词联网已关闭");
      ui.lyricNext.setText_("");
    }
  }

  // Progress & play state
  const elapsed = currentElapsed(song);
  const ratio = song.length > 0 ? clamp(elapsed / song.length, 0, 1) : 0;
  ui.timeLeft.setText_(fmtTime(elapsed));
  ui.timeRight.setText_(fmtTime(song.length));
  ui.progFill.setFrame_([0, 0, Math.round(ui.progTrackW * ratio), 3]);

  const mc = shared("SBMediaController");
  const playing = song.rate > 0 || !!(mc && send(mc, "isPlaying"));
  ui.playImg.setImage_(cls("UIImage").call("systemImageNamed:", playing ? "pause.fill" : "play.fill"));

  // Synced lyrics line
  if (currentLyrics.length) {
    const idx = lineAt(currentLyrics, elapsed + 0.15);
    const curText = idx >= 0 ? (currentLyrics[idx].text || "· · ·") : "· · ·";
    const nextText = (idx + 1 < currentLyrics.length) ? currentLyrics[idx + 1].text : "";
    ui.lyricCur.setText_(curText);
    ui.lyricNext.setText_(nextText);
  }
}

function layoutCard() {
  panelW = clamp(Number(pref("panelWidth")) || 286, 240, Math.min(340, W - 28));
  const radius = clamp(Number(pref("cornerRadius")) || 24, 16, 32);
  panelH = 264;
  ui.card.layer().setCornerRadius_(radius);

  const px = isRight() ? (W - panelW - 14) : 14;
  const py = clamp(handleY - panelH / 2 + HANDLE_H / 2, 60, H - panelH - 50);
  ui.card.setFrame_([px, py, panelW, panelH]);

  const pad = 16;
  // Cover + Song title/artist
  ui.coverWrap.setFrame_([pad, pad, 62, 62]);
  ui.coverImg.setFrame_([0, 0, 62, 62]);
  const textX = pad + 62 + 12;
  const textW = panelW - textX - pad;
  ui.titleLbl.setFrame_([textX, pad + 10, textW, 22]);
  ui.artistLbl.setFrame_([textX, pad + 34, textW, 18]);

  // Lyrics box
  ui.lyricBox.setFrame_([pad, pad + 76, panelW - pad * 2, 58]);
  ui.lyricCur.setFrame_([10, 8, panelW - pad * 2 - 20, 22]);
  ui.lyricNext.setFrame_([10, 32, panelW - pad * 2 - 20, 18]);

  // Progress bar
  ui.progTrackW = panelW - pad * 2;
  ui.progBg.setFrame_([pad, pad + 150, ui.progTrackW, 3]);
  ui.timeLeft.setFrame_([pad, pad + 158, 60, 14]);
  ui.timeRight.setFrame_([panelW - pad - 60, pad + 158, 60, 14]);

  // Transport controls (Prev / Play-Pause / Next)
  const cy = pad + 186;
  const midX = panelW / 2;
  ui.prevBtn.setFrame_([midX - 88, cy + 4, 48, 48]);
  ui.prevImg.setFrame_([12, 12, 24, 24]);
  ui.playBtn.setFrame_([midX - 28, cy, 56, 56]);
  ui.playImg.setFrame_([15, 15, 26, 26]);
  ui.nextBtn.setFrame_([midX + 40, cy + 4, 48, 48]);
  ui.nextImg.setFrame_([12, 12, 24, 24]);
}

function placeHandle(y) {
  handleY = clamp(y, 70, H - 70 - HANDLE_H);
  const out = OFF_X + (nubbed ? NUB_X : 0);
  ui.handle.setFrame_([isRight() ? W - HANDLE_W + out : -out, handleY, HANDLE_W, HANDLE_H]);
  ui.icon.setFrame_([isRight() ? 8 : HANDLE_W - 28, 9, 20, 20]);
  ui.blur.layer().setCornerRadius_(nubbed ? 7 : HANDLE_H / 2);
}

function applyAlpha() {
  if (!ui) return;
  const base = Number(pref("opacity"));
  ui.handle.setAlpha_(pref("showHandle") ? clamp(isNaN(base) ? 0.88 : base, 0.25, 1) : 0.02);
}

function setNubbed(nub) {
  if (nubbed === nub || !ui) return;
  nubbed = nub;
  animate(0.28, () => placeHandle(handleY));
}

function startIdle() {
  const id = ++idleId;
  if (pref("shrink")) after(5, () => { if (id === idleId && on && !isOpen) setNubbed(true); });
}

function showPanel() {
  if (!ui || isOpen) return;
  isOpen = true;
  idleId++;
  nubbed = false;
  tick();
  layoutCard();
  placeHandle(handleY);
  ui.card.setHidden_(false);
  ui.shade.setUserInteractionEnabled_(true);
  ui.card.setAlpha_(0);
  ui.card.setTransform_([0.92, 0, 0, 0.92, 0, 0]);
  animate(0.22, () => {
    ui.shade.setAlpha_(1);
    ui.card.setAlpha_(1);
    ui.card.setTransform_([1, 0, 0, 1, 0, 0]);
    ui.handle.setAlpha_(0);
  });
  updateUI();
  if (!pollStop) pollStop = every(0.4, () => { if (isOpen) updateUI(); });
}

function hidePanel() {
  if (!ui || !isOpen) return;
  isOpen = false;
  if (pollStop) { pollStop(); pollStop = null; }
  ui.shade.setUserInteractionEnabled_(false);
  animate(0.2, () => {
    ui.shade.setAlpha_(0);
    ui.card.setAlpha_(0);
    ui.card.setTransform_([0.94, 0, 0, 0.94, 0, 0]);
    applyAlpha();
  });
  after(0.22, () => { if (!isOpen && ui) ui.card.setHidden_(true); });
  startIdle();
}

function updateVisibility() {
  if (!ui) return;
  ui.window.setHidden_(!on || locked || landscape);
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
  state = make("NSUserDefaults").initWithSuiteName_("com.leguan.edgemusic.jinsb");
  handleY = Number(state.objectForKey_("handleY")) || H * 0.50;

  const window = make("SBFTouchPassThroughWindow").call("initWithWindowScene:role:debugName:", scene, null, "EdgeMusic");
  window.setFrame_([0, 0, W, H]);
  window.setWindowLevel_(1500);
  window.setBackgroundColor_(color("clearColor"));
  whenGone(window, "setHidden:", 1);

  ui = { window, target: make(TARGET), progTrackW: 254 };

  ui.shade = make("UIView").initWithFrame_([0, 0, W, H]);
  ui.shade.setBackgroundColor_(color("blackColor").call("colorWithAlphaComponent:", 0.25));
  ui.shade.setAlpha_(0);
  ui.shade.setUserInteractionEnabled_(false);
  window.addSubview_(ui.shade);

  ui.card = make("UIVisualEffectView").initWithEffect_(cls("UIBlurEffect").call("effectWithStyle:", 8));
  ui.card.setClipsToBounds_(true);
  ui.card.setHidden_(true);
  ui.content = ui.card.contentView();
  window.addSubview_(ui.card);

  // Album cover
  ui.coverWrap = make("UIView").initWithFrame_([16, 16, 62, 62]);
  ui.coverWrap.setBackgroundColor_(color("tertiarySystemFillColor"));
  ui.coverWrap.layer().setCornerRadius_(12);
  ui.coverWrap.setClipsToBounds_(true);
  ui.coverImg = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", "music.note"));
  ui.coverImg.setTintColor_(color("secondaryLabelColor"));
  ui.coverImg.setContentMode_(1);
  ui.coverWrap.addSubview_(ui.coverImg);
  ui.content.addSubview_(ui.coverWrap);
  addGesture("UITapGestureRecognizer", "cover", ui.coverWrap);

  ui.titleLbl = makeLabel("当前无播放内容", 16, 0.6, color("labelColor"), [90, 26, 180, 22], 0);
  ui.artistLbl = makeLabel("等待播放…", 13, 0.2, color("secondaryLabelColor"), [90, 50, 180, 18], 0);
  ui.content.addSubview_(ui.titleLbl);
  ui.content.addSubview_(ui.artistLbl);

  // Synced lyrics box
  ui.lyricBox = make("UIView").initWithFrame_([16, 92, 254, 58]);
  ui.lyricBox.setBackgroundColor_(color("tertiarySystemFillColor"));
  ui.lyricBox.layer().setCornerRadius_(14);
  ui.lyricCur = makeLabel("♪  等待播放中", 13.5, 0.5, color("labelColor"), [10, 8, 234, 22], 1);
  ui.lyricNext = makeLabel("", 11.5, 0.2, color("secondaryLabelColor"), [10, 32, 234, 18], 1);
  ui.lyricBox.addSubview_(ui.lyricCur);
  ui.lyricBox.addSubview_(ui.lyricNext);
  ui.content.addSubview_(ui.lyricBox);

  // Progress bar
  ui.progBg = make("UIView").initWithFrame_([16, 166, 254, 3]);
  ui.progBg.setBackgroundColor_(color("tertiarySystemFillColor"));
  ui.progBg.layer().setCornerRadius_(1.5);
  ui.progFill = make("UIView").initWithFrame_([0, 0, 0, 3]);
  ui.progFill.setBackgroundColor_(color("labelColor"));
  ui.progFill.layer().setCornerRadius_(1.5);
  ui.progBg.addSubview_(ui.progFill);
  ui.content.addSubview_(ui.progBg);

  ui.timeLeft = makeLabel("0:00", 10, 0.2, color("secondaryLabelColor"), [16, 174, 60, 14], 0);
  ui.timeRight = makeLabel("0:00", 10, 0.2, color("secondaryLabelColor"), [210, 174, 60, 14], 2);
  ui.content.addSubview_(ui.timeLeft);
  ui.content.addSubview_(ui.timeRight);

  // Buttons
  function makeCircleBtn(name, iconName, bgName, fgName) {
    const btn = make("UIView").initWithFrame_([0, 0, 48, 48]);
    btn.setBackgroundColor_(color(bgName));
    btn.layer().setCornerRadius_(24);
    const img = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", iconName));
    img.setTintColor_(color(fgName));
    img.setContentMode_(1);
    btn.addSubview_(img);
    ui.content.addSubview_(btn);
    addGesture("UITapGestureRecognizer", name, btn);
    return { btn, img };
  }
  const prev = makeCircleBtn("prev", "backward.fill", "tertiarySystemFillColor", "labelColor");
  ui.prevBtn = prev.btn; ui.prevImg = prev.img;
  const play = makeCircleBtn("play", "play.fill", "systemBlueColor", "whiteColor");
  ui.playBtn = play.btn; ui.playImg = play.img; ui.playBtn.layer().setCornerRadius_(28);
  const next = makeCircleBtn("next", "forward.fill", "tertiarySystemFillColor", "labelColor");
  ui.nextBtn = next.btn; ui.nextImg = next.img;

  // Handle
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

  ui.icon = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", "music.note"));
  ui.icon.setTintColor_(color("labelColor"));
  ui.icon.setContentMode_(1);
  ui.handle.addSubview_(ui.icon);
  window.addSubview_(ui.handle);

  ui.haptic = make("UIImpactFeedbackGenerator").initWithStyle_(1);

  addGesture("UITapGestureRecognizer", "tap", ui.handle);
  addGesture("UIPanGestureRecognizer", "pan", ui.handle);
  addGesture("UITapGestureRecognizer", "shade", ui.shade);

  landscape = Number(send(sb(), "activeInterfaceOrientation")) >= 3;
  try {
    const lsm = shared("SBLockScreenManager");
    locked = !!(lsm && has(lsm, "isUILocked") && lsm.isUILocked());
  } catch (e) {}

  placeHandle(handleY);
  applyAlpha();
  updateVisibility();
  startIdle();
  after(0.8, () => { try { ensureMRSource(); } catch (e) {} });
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
  if (kind === "shade") { hidePanel(); return; }
  if (kind === "pan") {
    const st = Number(g.state());
    if (st === 1) { idleId++; if (nubbed) setNubbed(false); dragStartY = handleY; }
    else if (st === 2) { const tr = g.translationInView_(ui.window); placeHandle(dragStartY + tr[1]); }
    else if (st === 3 || st === 4) { if (state) state.call("setDouble:forKey:", handleY, "handleY"); startIdle(); }
    return;
  }
  if (kind === "prev") {
    tick();
    send(shared("SBMediaController"), "changeTrack:eventSource:", -1, 0);
    after(0.35, updateUI);
    return;
  }
  if (kind === "play") {
    tick();
    send(shared("SBMediaController"), "togglePlayPauseForEventSource:", 0);
    after(0.2, updateUI);
    return;
  }
  if (kind === "next") {
    tick();
    send(shared("SBMediaController"), "changeTrack:eventSource:", 1, 0);
    after(0.35, updateUI);
    return;
  }
  if (kind === "cover") {
    tick();
    const mc = shared("SBMediaController");
    const playingApp = mc && send(mc, "nowPlayingApplication");
    const bid = playingApp && send(playingApp, "bundleIdentifier");
    hidePanel();
    if (bid) after(0.08, () => send(sb(), "launchApplicationWithIdentifier:suspended:", bid, false));
    return;
  }
});

if (cls("SBLockScreenManager")) {
  hook("SBLockScreenManager", "lockUIFromSource:withOptions:", (self, orig, src, opts) => {
    locked = true;
    if (isOpen) hidePanel();
    updateVisibility();
    return orig();
  });
  hook("SBLockScreenManager", "_finishUIUnlockFromSource:withOptions:", (self, orig, src, opts) => {
    const r = orig();
    locked = false;
    updateVisibility();
    return r;
  });
}

onSwitch(enabled => {
  on = !!enabled;
  if (!on && isOpen) hidePanel();
  updateVisibility();
  log(TAG, on ? "已启用" : "已隐藏");
});

onPrefs(() => {
  if (!ui) return;
  placeHandle(handleY);
  applyAlpha();
  if (isOpen) { layoutCard(); currentSongKey = ""; updateUI(); }
  if (!pref("shrink") && nubbed) setNubbed(false);
  else startIdle();
  log(TAG, "设置已更新");
});

after(0.3, build);
