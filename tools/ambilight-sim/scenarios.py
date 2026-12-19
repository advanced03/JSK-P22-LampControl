import numpy as np
from pipeline import *

rng = np.random.default_rng(7)
H, W, DT = 36, 64, 0.05
def solid(rgb, noise=0.0):
    f = np.ones((H, W, 3)) * np.array(rgb) / 255.0
    return np.clip(f + rng.normal(0, noise / 255.0, f.shape), 0, 1) if noise else f
def chroma_ratio(rgb): return (rgb.max() - rgb.min()) / max(rgb.max(), 1)
def run(engine, frames): return [engine.step(f, DT) for f in frames]
passed = 0
def check(name, cond, info=""):
    global passed
    print(("PASS " if cond else "FAIL ") + name, info)
    assert cond, name; passed += 1

# 1. black screen never turns the lamp off and never turns it yellow
out = run(Engine(), [solid((0, 0, 0))] * 20)[-1]
check("black: peak at the 15% floor", abs(out.max() - round(0.15 * 255)) <= 1, out)
check("black: neutral, not yellow", chroma_ratio(out) < 0.05, out)

# 2. near-black screen with a small white panel (the old yellow-lamp bug)
f = solid((4, 4, 4)); f[5:11, 8:20] = 240 / 255.0
for smooth in (0.0, 0.5, 1.0):
    out = run(Engine(smoothness=smooth), [f] * 40)[-1]
    check(f"dark + white panel, smooth={smooth}: neutral", chroma_ratio(out) < 0.12, out)
    check(f"dark + white panel, smooth={smooth}: >= floor", out.max() >= 0.15 * 255 - 1, out)

# 3. a dim coloured scene keeps its colour (no mixing towards white)
out = run(Engine(), [solid((0, 0, 60))] * 40)[-1]
check("dim blue stays blue", out[2] > 3 * max(out[0], out[1], 1), out)
out = run(Engine(minimum=0.6), [solid((60, 0, 0))] * 40)[-1]
check("high minimum keeps saturation", out[0] > 4 * max(out[1], out[2], 1) and out.max() >= 0.6 * 255 - 1, out)

# 4. flicker: scene brightness jitters from frame to frame; smoothing must calm it without losing the average
jit = np.random.default_rng(3)
frames = [solid(tuple(np.clip(np.array((70, 90, 140)) * jit.lognormal(0, 0.18), 0, 255))) for _ in range(200)]
raw = np.array(run(Engine(smoothness=0.0), frames))[40:]
sm = np.array(run(Engine(smoothness=0.5), frames))[40:]
check("flicker: smoothing cuts variation by > 3x", raw.std(axis=0).mean() > 3 * sm.std(axis=0).mean(), (raw.std(axis=0).mean(), sm.std(axis=0).mean()))
check("flicker: average level preserved", np.abs(raw.mean(axis=0) - sm.mean(axis=0)).max() < 12, (raw.mean(axis=0), sm.mean(axis=0)))

# 5. scene cut must be followed quickly even with strong smoothing
e = Engine(smoothness=0.8)
run(e, [solid((10, 20, 120))] * 60)
target = Engine(smoothness=0.0).step(solid((230, 20, 20)), DT)
seq = [e.step(solid((230, 20, 20)), DT) for _ in range(40)]
reach = next((i for i, o in enumerate(seq) if np.abs(o - target).max() <= 25), None)
check("scene cut reached within 0.8 s at smoothness 0.8", reach is not None and (reach + 1) * DT <= 0.8, reach)

# 6. a single glitch frame must not move the lamp
e = Engine(smoothness=0.5)
run(e, [solid((40, 120, 60))] * 60)
before = e.step(solid((40, 120, 60)), DT)
glitch = e.step(solid((250, 250, 250)), DT)
after = e.step(solid((40, 120, 60)), DT)
check("one-frame glitch ignored", np.abs(glitch - before).max() <= 3 and np.abs(after - before).max() <= 3, (before, glitch, after))

# 7. dynamic brightness: monotonic, bounded by [min, max]
peaks = [Engine(minimum=0.15, maximum=0.9, smoothness=0.0).step(solid((g, g, g)), DT).max() for g in range(0, 256, 15)]
check("brightness monotonic", all(b >= a for a, b in zip(peaks, peaks[1:])), peaks)
check("brightness within [min,max]", min(peaks) >= 0.15 * 255 - 1 and max(peaks) <= 0.9 * 255 + 1, (min(peaks), max(peaks)))

# 8. letterbox: bars ignored only when stable
f = solid((200, 40, 40)); f[:5] = 0; f[-5:] = 0
e_on, e_off = Engine(smoothness=0.0, bars=True, dynamic=False), Engine(smoothness=0.0, bars=False, dynamic=False)
a = run(e_on, [f] * 30)[-1]; b = run(e_off, [f] * 30)[-1]
check("letterbox: colour unaffected by black bars", np.abs(a - Engine(smoothness=0.0, dynamic=False).step(solid((200, 40, 40)), DT)).max() <= 3, (a, b))

# 9. calibration gains act as white balance (identity at 1.0)
out = Engine(smoothness=0.0, dynamic=False, gains=(1.0, 1.0, 0.7)).step(solid((200, 200, 200)), DT)
check("calibration lowers blue only", out[2] < out[0] and abs(int(out[0]) - int(out[1])) <= 1, out)

# 9b. colour boost adds saturation without changing brightness class
plain = Engine(smoothness=0.0, dynamic=False).step(solid((130, 100, 80)), DT)
boosted = Engine(smoothness=0.0, dynamic=False, boost=1.0).step(solid((130, 100, 80)), DT)
check("boost increases saturation, keeps hue order", chroma_ratio(boosted) > chroma_ratio(plain) + 0.05 and boosted[0] > boosted[1] > boosted[2], (plain, boosted))

# 10. gate
g = Gate()
check("gate: first send, duplicate suppressed, change passes",
      g.should_send(np.array([10, 10, 10]), 0) and not g.should_send(np.array([11, 10, 10]), 0.1) and g.should_send(np.array([20, 10, 10]), 0.2))
print(f"\n{passed} scenarios passed")
