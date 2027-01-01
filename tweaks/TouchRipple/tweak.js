// TouchRipple v1.0.0 for jinsb (iOS 27)
// Lightweight passive tap-ripple ring pool on SpringBoard window.
// Zero touch interception, zero scroll-event overhead, reusable 6-ring pool.

const TAG = "[TouchRipple]";
const TARGET = "SBFloatingDockController";
const ACTION = "handlePresentFloatingDockHoverGesture:";
const PREFIX = "trpl.";
const POOL_SIZE = 6;

const make = name => cls(name).alloc();
const color = name => cls("UIColor").call(name);
const sb = () => cls("UIApplication").sharedApplication();
const has = (obj, sel) => { try { return !!obj && !!obj.call("respondsToSelector:", sel); } catch (e) { return false; } };
const send = (obj, sel, ...args) => { try { return has(obj, sel) ? obj.call(sel, ...args) : null; } catch (e) { return null; } };
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

function rippleColor() {
  const c = String(pref("color") || "青蓝");
  if (c === "白光") return color("whiteColor");
  if (c === "紫粉") return color("systemPinkColor");
  if (c === "翡翠绿") return color("systemGreenColor");
  if (c === "暖金") return color("systemYellowColor");
  return color("systemCyanColor") || color("systemBlueColor");
}

function animate(seconds, change) {
  const v = cls("UIView");
  v.call("beginAnimations:context:", null, null);
  try { v.setAnimationDuration_(seconds); v.setAnimationCurve_(2); v.setAnimationBeginsFromCurrentState_(true); change(); }
  finally { v.call("commitAnimations"); }
}

let on = true, locked = false, ui = null, ringIdx = 0, attached = false;

function spawnRipple(x, y) {
  if (!ui || !on || locked) return;
  const ring = ui.rings[ringIdx];
  ringIdx = (ringIdx + 1) % POOL_SIZE;
  const size = clamp(Number(pref("size")) || 66, 36, 120);
  const dur = clamp(Number(pref("duration")) || 0.45, 0.25, 0.9);
  const alpha = clamp(Number(pref("opacity")) || 0.65, 0.2, 0.9);
  const bw = clamp(Number(pref("borderWidth")) || 2.5, 1.5, 5.0);
  const tint = rippleColor();

  ring.setFrame_([x - size / 2, y - size / 2, size, size]);
  ring.layer().setCornerRadius_(size / 2);
  ring.layer().setBorderWidth_(bw);
  ring.layer().setBorderColor_(tint.CGColor());
  ring.setBackgroundColor_(tint.call("colorWithAlphaComponent:", 0.14));
  ring.setTransform_([0.25, 0, 0, 0.25, 0, 0]);
  ring.setAlpha_(alpha);
  ring.setHidden_(false);

  animate(dur, () => {
    ring.setTransform_([1.25, 0, 0, 1.25, 0, 0]);
    ring.setAlpha_(0);
  });
}

function attachPassiveTap(scene) {
  if (attached || !ui) return;
  try {
    const wins = send(scene, "windows") || [];
    for (const w of wins) {
      if (!w || w === ui.window) continue;
      if (send(w, "isHidden")) continue;
      const g = make("UITapGestureRecognizer").call("initWithTarget:action:", ui.target, ACTION);
      g.setName_(PREFIX + "tap");
      send(g, "setCancelsTouchesInView:", false);
      send(g, "setDelaysTouchesBegan:", false);
      send(g, "setDelaysTouchesEnded:", false);
      send(g, "setRequiresExclusiveTouchType:", false);
      w.addGestureRecognizer_(g);
      attached = true;
      break;
    }
  } catch (e) {}
}

function build() {
  const scene = send(sb(), "windowSceneManager") && send(sb().windowSceneManager(), "embeddedDisplayWindowScene");
  if (!scene) { after(1.5, () => { if (!ui) build(); }); return; }
  const sz = scene.screen().bounds();
  const W = Math.min(sz[2], sz[3]), H = Math.max(sz[2], sz[3]);

  const window = make("SBFTouchPassThroughWindow").call("initWithWindowScene:role:debugName:", scene, null, "TouchRipple");
  window.setFrame_([0, 0, W, H]);
  window.setWindowLevel_(2200);
  window.setBackgroundColor_(color("clearColor"));
  window.setUserInteractionEnabled_(false);
  whenGone(window, "setHidden:", 1);

  ui = { window, target: make(TARGET), rings: [] };
  for (let i = 0; i < POOL_SIZE; i++) {
    const r = make("UIView").initWithFrame_([0, 0, 66, 66]);
    r.setUserInteractionEnabled_(false);
    r.setHidden_(true);
    window.addSubview_(r);
    ui.rings.push(r);
  }
  attachPassiveTap(scene);
  after(1.5, () => attachPassiveTap(scene));
  log(TAG, "v1.0.0 已就绪");
}

hook(TARGET, ACTION, (self, orig, g) => {
  const name = g && has(g, "name") ? String(g.name() || "") : "";
  if (name === PREFIX + "tap") {
    try {
      const pt = g.locationInView_(ui.window);
      if (pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) spawnRipple(pt[0], pt[1]);
    } catch (e) {}
    return;
  }
  return orig();
});

if (cls("SBLockScreenManager")) {
  hook("SBLockScreenManager", "lockUIFromSource:withOptions:", (s, o) => { locked = true; if (ui) ui.window.setHidden_(true); return o(); });
  hook("SBLockScreenManager", "_finishUIUnlockFromSource:withOptions:", (s, o) => { const r = o(); locked = false; if (ui) ui.window.setHidden_(!on); return r; });
}

onSwitch(en => { on = !!en; if (ui) ui.window.setHidden_(!on || locked); });
onPrefs(() => { log(TAG, "设置已更新"); });
after(0.5, build);
