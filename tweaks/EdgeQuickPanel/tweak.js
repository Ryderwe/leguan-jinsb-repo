// EdgeQuickPanel for jinsb (iOS 27)
// Sleek frosted-glass edge handle & quick control panel in SpringBoard.
// Zero ObjC blocks (uses SBFloatingDockController target/action + UIView beginAnimations).

const TAG = "[EdgeQuickPanel]";
const TARGET = "SBFloatingDockController";
const ACTION = "handlePresentFloatingDockHoverGesture:";
const PREFIX = "eqp.";
const HANDLE_W = 54, HANDLE_H = 38, OFF_X = 22, NUB_X = 16;
const PANEL_W = 264, PANEL_H = 318;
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
let ui = null, state = null;
const kept = {};
const buttons = [];

function tick() {
  if (pref("haptics") && ui && ui.haptic) {
    try { ui.haptic.impactOccurred(); } catch (e) {}
  }
}

function openTarget(raw) {
  const target = String(raw || "").trim();
  if (!target) return;
  if (target.includes("://")) {
    const url = cls("NSURL").call("URLWithString:", target);
    if (url) send(sb(), "openURL:options:completionHandler:", url, {}, null);
  } else {
    send(sb(), "launchApplicationWithIdentifier:suspended:", target, false);
  }
}

function toggleDarkMode() {
  const c = cls("UISUserInterfaceStyleMode");
  if (!c) return;
  const mode = kept.style = kept.style || c.call("alloc").call("initWithDelegate:", null);
  const dark = cls("UIScreen").mainScreen().traitCollection().userInterfaceStyle() === 2;
  send(mode, "setModeValue:", dark ? 1 : 2);
}

function toggleLowPower() {
  const p = shared("_PMLowPowerMode");
  if (!p) return;
  send(p, "setPowerMode:fromSource:", p.getPowerMode() ? 0 : 1, "Settings");
}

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

function toggleRotationLock() {
  const lock = shared("SBOrientationLockManager");
  if (!lock) return;
  lock.isUserLocked() ? lock.unlock() : lock.call("lock");
}

function toggleDND() {
  const c = cls("DNDModeAssertionService"), details = cls("DNDModeAssertionDetails");
  if (!c || !details) return;
  const dnd = kept.dnd = kept.dnd || c.call("serviceForClientIdentifier:", "com.apple.donotdisturb.control-center.module");
  if (send(dnd, "activeModeAssertionWithError:", 0)) {
    send(dnd, "invalidateAllActiveModeAssertionsWithError:", 0);
    return;
  }
  const d = send(details, "userRequestedAssertionDetailsWithIdentifier:modeIdentifier:lifetime:",
    "com.apple.control-center.manual-toggle", "com.apple.donotdisturb.mode.default", null);
  send(dnd, "takeModeAssertionWithDetails:error:", d, 0);
}

function toggleAirplane() {
  const a = send(sb(), "airplaneModeController");
  if (a) send(a, "setInAirplaneMode:", !a.isInAirplaneMode());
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

const ITEMS = [
  // Row 1-2: 3x2 System toggles
  { title: "深色", icon: "moon.fill", fn: toggleDarkMode },
  { title: "低电量", icon: "battery.25percent", fn: toggleLowPower },
  { title: "手电筒", icon: "flashlight.on.fill", fn: toggleFlashlight },
  { title: "旋转锁", icon: "lock.rotation", fn: toggleRotationLock },
  { title: "勿扰", icon: "moon.zzz.fill", fn: toggleDND },
  { title: "飞行", icon: "airplane", fn: toggleAirplane },
  // Row 3: System actions (4 compact pills)
  { title: "清后台", icon: "xmark.square.fill", fn: closeBackgroundApps },
  { title: "截屏", icon: "camera.viewfinder", fn: () => after(0.25, () => send(sb(), "takeScreenshot")) },
  { title: "控制中心", icon: "switch.2", fn: openControlCenter },
  { title: "锁屏", icon: "lock.fill", fn: () => send(sb(), "_simulateLockButtonPress") },
  // Row 4: 3 custom shortcuts
  { titleKey: "quick1Label", fallback: "设置", icon: "gearshape.fill", targetKey: "quick1Target" },
  { titleKey: "quick2Label", fallback: "相机", icon: "camera.fill", targetKey: "quick2Target" },
  { titleKey: "quick3Label", fallback: "快捷指令", icon: "bolt.fill", targetKey: "quick3Target" },
];

function makeLabel(text, size, weight, tint, frame) {
  const l = make("UILabel").initWithFrame_(frame);
  l.setText_(text);
  l.setFont_(cls("UIFont").call("systemFontOfSize:weight:", size, weight));
  l.setTextColor_(tint);
  l.setTextAlignment_(1);
  return l;
}

function addGesture(kind, name, view) {
  const g = make(kind).call("initWithTarget:action:", ui.target, ACTION);
  g.setName_(PREFIX + name);
  view.addGestureRecognizer_(g);
  return g;
}

function buildPanelButtons() {
  buttons.forEach(b => b.view.removeFromSuperview());
  buttons.length = 0;

  const pad = 14, gap = 8;
  // Title
  if (ui.titleLabel) ui.titleLabel.removeFromSuperview();
  ui.titleLabel = makeLabel("效率面板", 13, 0.5, color("secondaryLabelColor"), [0, 12, PANEL_W, 18]);
  ui.content.addSubview_(ui.titleLabel);

  // 3x2 toggles
  const tw = (PANEL_W - pad * 2 - gap * 2) / 3, th = 62;
  for (let i = 0; i < 6; i++) {
    const row = Math.floor(i / 3), col = i % 3;
    const x = pad + col * (tw + gap), y = 38 + row * (th + gap);
    makeTile(i, [x, y, tw, th], ITEMS[i]);
  }

  // 4 actions row
  const aw = (PANEL_W - pad * 2 - gap * 3) / 4, ah = 54;
  for (let i = 0; i < 4; i++) {
    const x = pad + i * (aw + gap), y = 38 + 2 * (th + gap) + 4;
    makeTile(6 + i, [x, y, aw, ah], ITEMS[6 + i], true);
  }

  // 3 custom shortcuts row
  const sw = (PANEL_W - pad * 2 - gap * 2) / 3, sh = 56;
  for (let i = 0; i < 3; i++) {
    const x = pad + i * (sw + gap), y = 38 + 2 * (th + gap) + 4 + ah + gap + 6;
    const it = ITEMS[10 + i];
    const lbl = String(pref(it.titleKey) || it.fallback);
    makeTile(10 + i, [x, y, sw, sh], { title: lbl, icon: it.icon, targetKey: it.targetKey });
  }
}

function makeTile(idx, frame, item, compact) {
  const tile = make("UIView").initWithFrame_(frame);
  tile.setBackgroundColor_(color("tertiarySystemFillColor"));
  tile.layer().setCornerRadius_(14);
  tile.setTag_(TAG_BASE + idx);

  const iconSize = compact ? 18 : 20;
  const img = make("UIImageView").initWithImage_(cls("UIImage").call("systemImageNamed:", item.icon));
  img.setTintColor_(color("labelColor"));
  img.setContentMode_(1);
  img.setFrame_([(frame[2] - iconSize) / 2, compact ? 9 : 11, iconSize, iconSize]);
  tile.addSubview_(img);

  const lbl = makeLabel(item.title, compact ? 10 : 11, 0.25, color("labelColor"), [2, frame[3] - (compact ? 20 : 22), frame[2] - 4, 16]);
  tile.addSubview_(lbl);

  addGesture("UITapGestureRecognizer", "btn." + idx, tile);
  ui.content.addSubview_(tile);
  buttons.push({ idx, view: tile, item });
}

function placeHandle(y) {
  handleY = clamp(y, 70, H - 70 - HANDLE_H);
  const out = OFF_X + (nubbed ? NUB_X : 0);
  ui.handle.setFrame_([isRight() ? W - HANDLE_W + out : -out, handleY, HANDLE_W, HANDLE_H]);
  ui.icon.setFrame_([isRight() ? 8 : HANDLE_W - 28, 9, 20, 20]);
  ui.blur.layer().setCornerRadius_(nubbed ? 7 : HANDLE_H / 2);
}

function placePanel() {
  const px = isRight() ? (W - PANEL_W - 14) : 14;
  const py = clamp(handleY - PANEL_H / 2 + HANDLE_H / 2, 70, H - PANEL_H - 70);
  ui.card.setFrame_([px, py, PANEL_W, PANEL_H]);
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

function showPanel() {
  if (!ui || isOpen) return;
  isOpen = true;
  idleId++;
  nubbed = false;
  tick();
  buildPanelButtons();
  placeHandle(handleY);
  placePanel();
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
}

function hidePanel() {
  if (!ui || !isOpen) return;
  isOpen = false;
  ui.shade.setUserInteractionEnabled_(false);
  animate(0.2, () => {
    ui.shade.setAlpha_(0);
    ui.card.setAlpha_(0);
    ui.card.setTransform_([0.94, 0, 0, 0.94, 0, 0]);
    applyAlpha();
  });
  after(0.22, () => {
    if (!isOpen && ui) ui.card.setHidden_(true);
  });
  startIdle();
}

function updateVisibility() {
  if (!ui) return;
  ui.window.setHidden_(!on || locked || landscape);
}

function build() {
  const scene = send(sb(), "windowSceneManager") && send(sb().windowSceneManager(), "embeddedDisplayWindowScene");
  if (!scene) {
    log(TAG, "未获取到 window scene，稍后重试");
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
  log(TAG, "已就绪 · 侧边:", isRight() ? "右" : "左");
}

// Route all gestures through SBFloatingDockController hook (zero blocks)
hook(TARGET, ACTION, (self, orig, g) => {
  const name = g && has(g, "name") ? String(g.name() || "") : "";
  if (!name.startsWith(PREFIX)) return orig();

  const kind = name.slice(PREFIX.length);
  if (kind === "tap") {
    if (isOpen) hidePanel();
    else showPanel();
    return;
  }
  if (kind === "shade") {
    hidePanel();
    return;
  }
  if (kind === "pan") {
    const st = Number(g.state());
    if (st === 1) {
      idleId++;
      if (nubbed) setNubbed(false);
      dragStartY = handleY;
    } else if (st === 2) {
      const tr = g.translationInView_(ui.window);
      placeHandle(dragStartY + tr[1]);
    } else if (st === 3 || st === 4) {
      if (state) state.call("setDouble:forKey:", handleY, "handleY");
      startIdle();
    }
    return;
  }
  if (kind.startsWith("btn.")) {
    const idx = Number(kind.slice(4));
    const entry = buttons.find(b => b.idx === idx);
    if (entry) {
      tick();
      hidePanel();
      after(0.08, () => {
        if (entry.item.targetKey) openTarget(pref(entry.item.targetKey));
        else if (entry.item.fn) entry.item.fn();
      });
    }
    return;
  }
});

// Hide automatically when locked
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
  if (isOpen) buildPanelButtons();
  if (!pref("shrink") && nubbed) setNubbed(false);
  else startIdle();
  log(TAG, "设置已更新");
});

after(0.3, build);
