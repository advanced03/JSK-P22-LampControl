"""Reference model of the Ambilight pipeline (new design). The C# engine in src/LampControl.Ambilight mirrors this file;
scenarios.py checks the behaviour that matters (never black, no yellow tint in dark scenes, real smoothing, fast scene cuts)."""
import numpy as np

# ---------- colour science: sRGB <-> linear <-> OKLab ----------
def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)

def linear_to_srgb(c):
    c = np.clip(np.asarray(c, dtype=np.float64), 0.0, 1.0)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055)

_M1 = np.array([[0.4122214708, 0.5363325363, 0.0514459929],
                [0.2119034982, 0.6806995451, 0.1073969566],
                [0.0883024619, 0.2817188376, 0.6299787005]])
_M2 = np.array([[0.2104542553, 0.7936177850, -0.0040720468],
                [1.9779984951, -2.4285922050, 0.4505937099],
                [0.0259040371, 0.7827717662, -0.8086757660]])
_M2I = np.array([[1.0, 0.3963377774, 0.2158037573],
                 [1.0, -0.1055613458, -0.0638541728],
                 [1.0, -0.0894841775, -1.2914855480]])
_M1I = np.array([[4.0767416621, -3.3077115913, 0.2309699292],
                 [-1.2684380046, 2.6097574011, -0.3413193965],
                 [-0.0041960863, -0.7034186147, 1.7076147010]])

def linear_to_oklab(rgb):
    lms = _M1 @ np.asarray(rgb, dtype=np.float64)
    return _M2 @ np.cbrt(lms)

def oklab_to_linear(lab):
    lms = (_M2I @ np.asarray(lab, dtype=np.float64)) ** 3
    return _M1I @ lms

def smoothstep(x, a, b):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)

def to_gamut(lab):
    """Return linear RGB inside [0,1]; reduce chroma (not lightness/hue) when the colour is out of gamut."""
    lab = np.asarray(lab, dtype=np.float64)
    rgb = oklab_to_linear(lab)
    if rgb.min() >= -1e-6 and rgb.max() <= 1 + 1e-6:
        return np.clip(rgb, 0, 1)
    lo, hi = 0.0, 1.0
    for _ in range(18):
        mid = (lo + hi) / 2
        c = oklab_to_linear([lab[0], lab[1] * mid, lab[2] * mid])
        if c.min() >= -1e-6 and c.max() <= 1 + 1e-6: lo = mid
        else: hi = mid
    return np.clip(oklab_to_linear([lab[0], lab[1] * lo, lab[2] * lo]), 0, 1)

# ---------- stage 1: letterbox (stable) ----------
class Letterbox:
    LEVEL = 10 / 255.0
    CONFIRM_FRAMES = 12
    def __init__(self): self.bounds = None; self.cand = None; self.count = 0
    @staticmethod
    def _detect(frame):
        h, w, _ = frame.shape
        lit = frame.max(axis=2) > Letterbox.LEVEL
        rows = lit.sum(axis=1) > max(2, w * 0.04)
        cols = lit.sum(axis=0) > max(2, h * 0.04)
        if not rows.any() or not cols.any(): return None
        t, b = np.argmax(rows), h - 1 - np.argmax(rows[::-1])
        l, r = np.argmax(cols), w - 1 - np.argmax(cols[::-1])
        if (r - l + 1) < w * 0.5 or (b - t + 1) < h * 0.5: return None
        return (t, b, l, r)
    def update(self, frame, enabled):
        if not enabled: self.bounds = None; self.cand = None; self.count = 0; return None
        found = self._detect(frame)
        if found == self.cand: self.count += 1
        else: self.cand = found; self.count = 1
        if self.count >= self.CONFIRM_FRAMES: self.bounds = self.cand
        return self.bounds

# ---------- stage 2: scene analysis -> one OKLab colour ----------
def analyze(frame, bounds):
    """frame: HxWx3 float sRGB 0..1. Returns OKLab (L, a, b) representing what the room light should be."""
    if bounds is not None:
        t, b, l, r = bounds
        frame = frame[t:b + 1, l:r + 1]
    lin = srgb_to_linear(frame).reshape(-1, 3)
    mean_lin = lin.mean(axis=0)
    lab_mean = linear_to_oklab(mean_lin)
    # per-pixel chroma for dominant colour detection (subsample for speed)
    step = max(1, len(lin) // 2048)
    pix = lin[::step]
    labs = (_M2 @ np.cbrt(_M1 @ pix.T)).T
    chroma = np.hypot(labs[:, 1], labs[:, 2])
    w = chroma ** 2
    coverage = float((chroma > 0.05).mean())
    if w.sum() > 1e-9:
        ab_dom = (labs[:, 1:] * w[:, None]).sum(axis=0) / w.sum()
    else:
        ab_dom = lab_mean[1:]
    k = float(smoothstep(coverage, 0.02, 0.12))
    ab = lab_mean[1:] * (1 - k) + ab_dom * k
    # very dark scenes have no reliable hue: fade chroma out instead of amplifying sensor noise
    ab = ab * float(smoothstep(lab_mean[0], 0.05, 0.20))
    return np.array([lab_mean[0], ab[0], ab[1]])

# ---------- stage 3: temporal smoothing in OKLab ----------
class Smoother:
    """Two modes with hysteresis. CALM: strong smoothing, tiny changes ignored (sensor noise). FOLLOW: entered when the scene
    really changes (large jump confirmed by two frames), uses a short time constant until the lamp has caught up."""
    TAU_MAX = 3.0          # seconds at smoothness = 1 in CALM mode
    DEADBAND = 0.010       # perceptual change below this is ignored
    GLITCH = 0.20          # a jump this large must be confirmed by a second frame
    ENTER_FOLLOW = 0.20    # distance (OKLab) that starts FOLLOW
    LEAVE_FOLLOW = 0.03    # distance at which CALM resumes
    def __init__(self): self.state = None; self.prev_target = None; self.follow = False; self.pending = False
    @staticmethod
    def tau_follow(smoothness): return 0.06 + 0.20 * smoothness
    def step(self, target, dt, smoothness):
        target = np.asarray(target, dtype=np.float64)
        dt = float(np.clip(dt, 0.0, 0.25))
        if self.state is None or smoothness <= 0:
            self.state = target.copy(); self.prev_target = target.copy(); self.follow = False; self.pending = False
            return self.state
        jump = np.linalg.norm(target - self.prev_target)
        self.prev_target = target.copy()
        d = float(np.linalg.norm(target - self.state))
        if not self.follow:
            if d > self.ENTER_FOLLOW:
                if jump > self.GLITCH and not self.pending:
                    self.pending = True          # the jump happened in this very frame: hold once, confirm on the next
                    return self.state
                self.follow = True
            self.pending = False
        elif d < self.LEAVE_FOLLOW:
            self.follow = False
        if not self.follow and d < self.DEADBAND:
            return self.state
        tau = self.tau_follow(smoothness) if self.follow else self.TAU_MAX * smoothness ** 1.5
        alpha = 1.0 if tau < 1e-3 else 1 - np.exp(-dt / tau)
        self.state = self.state + (target - self.state) * alpha
        return self.state

# ---------- stage 4: lamp output model ----------
class Output:
    def __init__(self, minimum=0.15, maximum=1.0, dynamic=True, gains=(1, 1, 1), boost=0.0):
        self.minimum, self.maximum, self.dynamic, self.boost = minimum, maximum, dynamic, boost
        self.gains = np.asarray(gains, dtype=np.float64)
    def map(self, lab):
        """OKLab -> 8-bit RGB for the lamp. The lamp shifts to yellow below ~15 % peak, so the peak never goes under `minimum`;
        colours are brightened by scaling (hue and saturation kept), never by mixing in white."""
        lab = np.asarray(lab, dtype=np.float64).copy()
        lab[1:] *= 1.0 + 0.8 * self.boost            # colour boost: more chroma, same lightness and hue
        lin = to_gamut(lab) * self.gains
        enc = linear_to_srgb(lin)
        peak = float(enc.max())
        lo = min(self.minimum, self.maximum)
        if self.dynamic:
            level = lo + (self.maximum - lo) * float(np.clip(lab[0], 0, 1))
        else:
            level = self.maximum
        if peak < 1e-4:                     # pure black: neutral (white-balanced) at the floor
            enc = linear_to_srgb(self.gains); peak = float(enc.max())
        out = enc * (level / peak)
        return np.clip(np.rint(out * 255), 0, 255).astype(int)

# ---------- stage 5: change gate ----------
class Gate:
    def __init__(self, threshold=2, heartbeat=1.0): self.last = None; self.t = 0.0; self.threshold = threshold; self.heartbeat = heartbeat
    def should_send(self, rgb, now):
        if self.last is None or np.abs(rgb - self.last).max() >= self.threshold or now - self.t >= self.heartbeat:
            self.last = rgb.copy(); self.t = now; return True
        return False

class Engine:
    def __init__(self, smoothness=0.5, minimum=0.15, maximum=1.0, dynamic=True, gains=(1, 1, 1), bars=False, boost=0.0):
        self.lb, self.sm = Letterbox(), Smoother()
        self.out = Output(minimum, maximum, dynamic, gains, boost)
        self.smoothness, self.bars = smoothness, bars
    def step(self, frame, dt):
        lab = analyze(frame, self.lb.update(frame, self.bars))
        return self.out.map(self.sm.step(lab, dt, self.smoothness))
