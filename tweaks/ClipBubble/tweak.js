// ClipBubble v1.0.0 for jinsb (iOS 27)
// Lightweight floating clipboard history drawer:
// polls UIPasteboard.changeCount() every 1.2s (reads string ONLY when changed),
// keeps up to 20 unique text clips, tap any row to copy back straight away.

const TAG = "[ClipBubble]";
const TARGET = "SBFloatingDockController";
const ACTION = "handlePresentFloatingDockHoverGesture:";
const PREFIX = "clip.";
const HANDLE_W = 50, HANDLE_H = 38, OFF_X = 20;
const VISIBLE_ROWS = 8;

const make = name => cls(name).alloc();
const color = name => cls("UIColor").call(name);
const sb = () => cls("UIApplication").sharedApplication();
const has = (obj, sel) => { try { return !!obj && !!obj.call("respondsToSelector:", sel); } catch (e) { return false; } };
const send = (obj, sel, ...args) => { try { return has(obj, sel) ? obj.call(sel, ...args) : null; } catch (e) { return null; } };
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const isRight = () => pref("side") !== "Left";

function animate(seconds, change) {
  const v = cls("UIView");
  v.call("beginAnimations:context:", null, null);
  try { v.setAnimationDuration_(seconds); v.setAnimationCurve_(2); v.setAnimationBeginsFromCurrentState_(true); change(); }
  finally { v.call("commitAnimations"); }
}

let on = true, locked = false, isOpen = false, W = 0, H = 0, handleY = 0, dragStartY = 0;
let ui = null, state = null, clips = [], lastCC = -1;

function maxItems() { return clamp(Math.round(Number(pref("maxItems")) || 15), 5, 20); }
function saveClips() {
  if (!state || !pref("persist")) return;
  try { state.call("setObject:forKey:", JSON.stringify(clips.slice(0, maxItems())), "clips"); } catch (e) {}
}
function loadClips() {
  if (!state || !pref("persist")) return;
  try {
    const raw = state.objectForKey_("clips");
    if (typeof raw === "string" && raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) clips = arr.filter(x => typeof x === "string" && x).slice(0, 20);
    }
  } catch (e) {}
}

function tick() {
  if (pref("haptics") && ui && ui.haptic) try { ui.haptic.impactOccurred(); } catch (e) {}
}

function checkPasteboard() {
  try {
    const pb = cls("UIPasteboard").generalPasteboard();
    const cc = Number(pb.changeCount());
    if (cc === lastCC) return;
    lastCC = cc;
    const s = send(pb, "string");
    if (typeof s !== "string") return;
    const trimmed = s.trim();
    if (!trimmed) return;
    const capped = trimmed.slice(0, 300);
    clips = [capped, ...clips.filter(x => x !== capped)].slice(0, maxItems());
    saveClips();
    if (isOpen) renderRows();
  } catch (e) {}
}

function renderRows() {
  if (!ui) return;
  ui.titleLbl.setText_(`剪贴板历史（${clips.length}/${maxItems()}）`);
  const showCount = Math.min(VISIBLE_ROWS, clips.length);
  for (let i = 0; i < VISIBLE_ROWS; i++) {
    const row = ui.rows[i];
    if (i >= showCount) { row.setHidden_(true); continue; }
    row.setHidden_(false);
    ui.rowLbls[i].setText_(clips[i].replace(/\s+/g, " "));
  }
  ui.emptyLbl.setHidden_(clips.length > 0);
}

function layoutCard() {
  if (!ui) return;
  const pw = clamp(280, 240, W - 28);
  const ph = 46 + VISIBLE_ROWS * 38 + 14;
  const px = isRight() ? (W - pw - 14) : 14;
  const py = clamp(handleY - ph / 2, 70, H - ph - 50);
  ui.card.setFrame_([px, py, pw, ph]);
  ui.titleLbl.setFrame_([14, 12, pw - 74, 22]);
  ui.clearBtn.setFrame_([pw - 56, 10, 44, 26]);
  ui.emptyLbl.setFrame_([14, ph / 2 - 12, pw - 28, 24]);
  for (let i = 0; i < VISIBLE_ROWS; i++) {
    ui.rows[i].setFrame_([10, 42 + i * 38, pw - 20, 33]);
    ui.rowLbls[i].setFrame_([10, 0, pw - 40, 33]);
  }
}

function placeHandle(y) {
  handleY = clamp(y, 80, H - 80 - HANDLE_H);
  ui.handle.setFrame_([isRight() ? W - HANDLE_W + OFF_X : -OFF_X, handleY, HANDLE_W, HANDLE_H]);
  ui.icon.setFrame_([isRight() ? 8 : HANDLE_W - 26, 10, 18, 18]);
  ui.handle.setAlpha_(pref("showHandle") ? clamp(Number(pref("opacity")) || 0.85, 0.25, 1) : 0.02);
}

function showPanel() {
  if (!ui || isOpen) return;
  isOpen = true; tick(); layoutCard(); renderRows();
  ui.card.setHidden_(false);
  ui.shade.setUserInteractionEnabled_(true);
  ui.card.setAlpha_(0);
  ui.card.setTransform_([0.92, 0, 0, 0.92, 0, 0]);
  animate(0.2, () => { ui.shade.setAlpha_(1); ui.card.setAlpha_(1); ui.card.setTransform_([1, 0, 0, 1, 0, 0]); ui.handle.setAlpha_(0); });
}

function hidePanel() {
  if (!ui || !isOpen) return;
  isOpen = false;
  ui.shade.setUserInteractionEnabled_(false);
  animate(0.18, () => { ui.shade.setAlpha_(0); ui.card.setAlpha_(0); ui.card.setTransform_([0.94, 0, 0, 0.94, 0, 0]); placeHandle(handleY); });
  after(0.2, () => { if (!isOpen && ui) ui.card.setHidden_(true); });
}

function addG(kind, name, view) {
  const g = make(kind).call("initWithTarget:action:", ui.target, ACTION);
  g.setName_(PREFIX + name);
  view.addGestureRecognizer_(g);
  return g;
}

function build() {
  const scene = send(sb(), "windowSceneManager") && send(sb().windowSceneManager(), "embeddedDisplayWindowScene");
  if (!scene) { after(1.5, () => { if (!ui) build(); }); return; }
  const sz = scene.screen().bounds();
  W = Math.min(sz[2], sz[3]); H = Math.max(sz[2], sz[3]);
  state = make("NSUserDefaults").initWithSuiteName_("com.leguan.clipbubble.jinsb");
  handleY = Number(state.objectForKey_("handleY")) || H * 0.68;
  loadClips();

  const window = make("SBFTouchPassThroughWindow").call("initWithWindowScene:role:debugName:", scene, null, "ClipBubble");
  window.setFrame_([0, 0, W, H]);
  window.setWindowLevel_(1490);
  window.setBackgroundColor_(color("clearColor"));
  whenGone(window, "setHidden:", 1);

  ui = { window, target: make(TARGET), rows: [], rowLbls: [] };

  ui.shade = make("UIView").initWithFrame_([0, 0, W, H]);
  ui.shade.setBackgroundColor_(color("blackColor").call("colorWithAlphaComponent:", 0.22));
  ui.shade.setAlpha_(0); ui.shade.setUserInteractionEnabled_(false);
  window.addSubview_(ui.shade);

  ui.card = make("UIVisualEffectView").initWithEffect_(cls("UIBlurEffect").call("effectWithStyle:", 8));
  ui.card.layer().setCornerRadius_(22);
  ui.card.setClipsToBounds_(true); ui.card.setHidden_(true);
  ui.content = ui.card.contentView();
  window.addSubview_(ui.card);

  ui.titleLbl = make("UILabel").initWithFrame_([14, 12, 200, 22]);
  ui.titleLbl.setFont_(cls("UIFont").call("systemFontOfSize:weight:", 14, 0.6));
  ui.titleLbl.setTextColor_(color("labelColor"));
  ui.content.addSubview_(ui.titleLbl);

  ui.clearBtn = make("UILabel").initWithFrame_([224, 10, 44, 26]);
  ui.clearBtn.setText_("清空");
  ui.clearBtn.setFont_(cls("UIFont").call("systemFontOfSize:weight:", 12, 0.5));
  ui.clearBtn.setTextColor_(color("systemRedColor"));
  ui.clearBtn.setTextAlignment_(1);
  ui.clearBtn.setUserInteractionEnabled_(true);
  addG("UITapGestureRecognizer", "clear", ui.clearBtn);
  ui.content.addSubview_(ui.clearBtn);

  ui.emptyLbl = make("UILabel").initWithFrame_([14, 160, 250, 24]);
  ui.emptyLbl.setText_("暂无复制记录");
  ui.emptyLbl.setFont_(cls("UIFont").call("systemFontOfSize:weight:", 13, 0.25));
  ui.emptyLbl.setTextColor_(color("secondaryLabelColor"));
  ui.emptyLbl.setTextAlignment_(1);
  ui.content.addSubview_(ui.emptyLbl);

  for (let i = 0; i < VISIBLE_ROWS; i++) {
    const row = make("UIView").initWithFrame_([10, 42 + i * 38, 260, 33]);
    row.setBackgroundColor_(color("tertiarySystemFillColor"));
    row.layer().setCornerRadius_(9);
    const lbl = make("UILabel").initWithFrame_([10, 0, 240, 33]);
    lbl.setFont_(cls("UIFont").call("systemFontOfSize:weight:", 12.5, 0.3));
    lbl.setTextColor_(color("labelColor"));
    row.addSubview_(lbl);
    addG("UITapGestureRecognizer", "row_" + i, row);
    ui.content.addSubview_(row);
    ui.rows.push(row); ui.rowLbls.push(lbl);
  }

  ui.handle = make("UIView").initWithFrame_([0, 0, HANDLE_W, HANDLE_H]);
  const blur = make("UIVisualEffectView").initWithEffect_(cls("UIBlurEffect").call("effectWithStyle:", 4));
  blur.setFrame_([0, 0, HANDLE_W, HANDLE_H]);
  blur.layer().setCornerRadius_(HANDLE_H / 2);
  blur.setClipsToBounds_(true); blur.setUserInteractionEnabled_(false);
  ui.handle.addSubview_(blur);
  ui.icon = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", "doc.on.clipboard"));
  ui.icon.setTintColor_(color("labelColor")); ui.icon.setContentMode_(1);
  ui.handle.addSubview_(ui.icon);
  window.addSubview_(ui.handle);

  ui.haptic = make("UIImpactFeedbackGenerator").initWithStyle_(1);
  addG("UITapGestureRecognizer", "tap", ui.handle);
  addG("UIPanGestureRecognizer", "pan", ui.handle);
  addG("UITapGestureRecognizer", "shade", ui.shade);

  placeHandle(handleY);
  ui.window.setHidden_(!on || locked);
  try { lastCC = Number(cls("UIPasteboard").generalPasteboard().changeCount()); } catch (e) {}
  every(1.2, () => { if (on) checkPasteboard(); });
  log(TAG, "v1.0.1 已就绪 · handleY:", handleY);
}

hook(TARGET, ACTION, (self, orig, g) => {
  const name = g && has(g, "name") ? String(g.name() || "") : "";
  if (!name.startsWith(PREFIX)) return orig();
  const k = name.slice(PREFIX.length);
  if (k === "tap") { if (isOpen) hidePanel(); else showPanel(); return; }
  if (k === "shade") { hidePanel(); return; }
  if (k === "pan") {
    const st = Number(g.state());
    if (st === 1) dragStartY = handleY;
    else if (st === 2) placeHandle(dragStartY + g.translationInView_(ui.window)[1]);
    else if (st === 3 || st === 4) { if (state) state.call("setDouble:forKey:", handleY, "handleY"); }
    return;
  }
  if (k === "clear") {
    tick(); clips = []; saveClips(); renderRows(); return;
  }
  if (k.startsWith("row_")) {
    const idx = Number(k.slice(4));
    const text = clips[idx];
    if (text) {
      tick();
      try {
        const pb = cls("UIPasteboard").generalPasteboard();
        pb.setString_(text);
        lastCC = Number(pb.changeCount());
      } catch (e) {}
      ui.titleLbl.setText_("已复制 ✓");
      after(0.45, hidePanel);
    }
    return;
  }
});

if (cls("SBLockScreenManager")) {
  hook("SBLockScreenManager", "lockUIFromSource:withOptions:", (s, o) => { locked = true; if (isOpen) hidePanel(); if (ui) ui.window.setHidden_(true); return o(); });
  hook("SBLockScreenManager", "_finishUIUnlockFromSource:withOptions:", (s, o) => { const r = o(); locked = false; if (ui) ui.window.setHidden_(!on); return r; });
}

onSwitch(en => { on = !!en; if (!on && isOpen) hidePanel(); if (ui) ui.window.setHidden_(!on || locked); });
onPrefs(() => { placeHandle(handleY); if (isOpen) { layoutCard(); renderRows(); } });
after(0.45, build);
