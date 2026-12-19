using LampControl.Ambilight;
using LampControl.Domain;
using Xunit;

namespace LampControl.Ambilight.Tests;

/// <summary>Behavioural scenarios. They mirror tools/ambilight-sim/scenarios.py, the reference model used to design the engine.</summary>
public class EngineScenarioTests
{
    const int W = 64, H = 36;
    static readonly TimeSpan Dt = TimeSpan.FromMilliseconds(50);

    static Frame Solid(double r, double g, double b)
    {
        var data = new byte[W * H * 4];
        for (int i = 0; i < W * H; i++)
        {
            data[i * 4] = Rgb.ToByte(r); data[i * 4 + 1] = Rgb.ToByte(g); data[i * 4 + 2] = Rgb.ToByte(b); data[i * 4 + 3] = 255;
        }
        return new Frame(W, H, PixelFormat.Rgba8, data);
    }

    static void Fill(Frame f, int x0, int y0, int x1, int y1, byte r, byte g, byte b)
    {
        for (int y = y0; y < y1; y++)
            for (int x = x0; x < x1; x++)
            {
                int i = (y * W + x) * 4;
                f.Data[i] = r; f.Data[i + 1] = g; f.Data[i + 2] = b;
            }
    }

    static AmbilightEngine Engine(double smoothness = 0.5, double min = 0.15, double max = 1, bool dynamic = true,
        double boost = 0, bool bars = false, double gb = 1) =>
        new() { Settings = new AmbilightSettings { Smoothness = smoothness, Minimum = min, Maximum = max, DynamicBrightness = dynamic,
            ColorBoost = boost, IgnoreLetterbox = bars, GainBlue = gb } };

    static Rgb Run(AmbilightEngine e, Frame f, int frames)
    {
        Rgb last = default;
        for (int i = 0; i < frames; i++) last = e.Step(f, Dt);
        return last;
    }

    static double ChromaRatio(Rgb c)
    {
        int max = Math.Max(c.R, Math.Max(c.G, c.B)), min = Math.Min(c.R, Math.Min(c.G, c.B));
        return (double)(max - min) / Math.Max(max, 1);
    }

    static int Peak(Rgb c) => Math.Max(c.R, Math.Max(c.G, c.B));

    [Fact]
    public void Black_Screen_Stays_At_The_Floor_And_Neutral()
    {
        var o = Run(Engine(), Solid(0, 0, 0), 20);
        Assert.InRange(Peak(o), 37, 39);
        Assert.True(ChromaRatio(o) < 0.05, o.ToString());
    }

    [Theory]
    [InlineData(0.0)]
    [InlineData(0.5)]
    [InlineData(1.0)]
    public void Dark_Screen_With_Small_White_Panel_Is_Not_Yellow(double smoothness)
    {
        var f = Solid(4, 4, 4);
        Fill(f, 8, 5, 20, 11, 240, 240, 240);
        var o = Run(Engine(smoothness), f, 40);
        Assert.True(ChromaRatio(o) < 0.12, o.ToString());
        Assert.True(Peak(o) >= 37);
    }

    [Fact]
    public void Dim_Colours_Keep_Their_Hue()
    {
        var blue = Run(Engine(), Solid(0, 0, 60), 40);
        Assert.True(blue.B > 3 * Math.Max(Math.Max(blue.R, blue.G), (byte)1), blue.ToString());

        var red = Run(Engine(min: 0.6), Solid(60, 0, 0), 40);
        Assert.True(red.R > 4 * Math.Max(Math.Max(red.G, red.B), (byte)1) && Peak(red) >= 152, red.ToString());
    }

    [Fact]
    public void Smoothing_Calms_Flicker_But_Keeps_The_Average()
    {
        var rng = new Random(3);
        double Gauss() => Math.Sqrt(-2 * Math.Log(1 - rng.NextDouble())) * Math.Cos(2 * Math.PI * rng.NextDouble());
        var frames = Enumerable.Range(0, 200).Select(_ => { double g = Math.Exp(0.18 * Gauss()); return Solid(70 * g, 90 * g, 140 * g); }).ToArray();

        Rgb[] Series(double smoothness) { var e = Engine(smoothness); return frames.Select(f => e.Step(f, Dt)).Skip(40).ToArray(); }
        double Std(Rgb[] s, Func<Rgb, double> ch) { double m = s.Average(ch); return Math.Sqrt(s.Average(v => (ch(v) - m) * (ch(v) - m))); }

        var raw = Series(0);
        var smooth = Series(0.5);
        Assert.True(Std(raw, c => c.B) > 3 * Std(smooth, c => c.B));
        Assert.True(Math.Abs(raw.Average(c => c.B) - smooth.Average(c => c.B)) < 12);
    }

    [Fact]
    public void Scene_Cut_Is_Followed_Quickly_Even_With_Strong_Smoothing()
    {
        var e = Engine(0.8);
        Run(e, Solid(10, 20, 120), 60);
        var target = Engine(0).Step(Solid(230, 20, 20), Dt);
        int? reached = null;
        for (int i = 0; i < 40 && reached is null; i++)
        {
            var o = e.Step(Solid(230, 20, 20), Dt);
            if (Math.Max(Math.Abs(o.R - target.R), Math.Max(Math.Abs(o.G - target.G), Math.Abs(o.B - target.B))) <= 25) reached = i;
        }
        Assert.NotNull(reached);
        Assert.True((reached!.Value + 1) * Dt.TotalSeconds <= 0.8);
    }

    [Fact]
    public void A_Single_Glitch_Frame_Is_Ignored()
    {
        var e = Engine(0.5);
        var scene = Solid(40, 120, 60);
        Run(e, scene, 60);
        var before = e.Step(scene, Dt);
        var glitch = e.Step(Solid(250, 250, 250), Dt);
        var after = e.Step(scene, Dt);
        Assert.True(Math.Abs(glitch.G - before.G) <= 3 && Math.Abs(after.G - before.G) <= 3);
    }

    [Fact]
    public void Dynamic_Brightness_Is_Monotonic_And_Bounded()
    {
        var peaks = Enumerable.Range(0, 18).Select(i => Peak(Engine(0, 0.15, 0.9).Step(Solid(i * 15, i * 15, i * 15), Dt))).ToArray();
        for (int i = 1; i < peaks.Length; i++) Assert.True(peaks[i] >= peaks[i - 1], string.Join(",", peaks));
        Assert.True(peaks.Min() >= 37 && peaks.Max() <= 230);
    }

    [Fact]
    public void Black_Bars_Do_Not_Change_The_Colour_When_Detection_Is_On()
    {
        var f = Solid(200, 40, 40);
        Fill(f, 0, 0, W, 5, 0, 0, 0);
        Fill(f, 0, H - 5, W, H, 0, 0, 0);
        var withBars = Run(Engine(0, dynamic: false, bars: true), f, 30);
        var reference = Engine(0, dynamic: false).Step(Solid(200, 40, 40), Dt);
        Assert.True(Math.Abs(withBars.R - reference.R) <= 3 && Math.Abs(withBars.G - reference.G) <= 3 && Math.Abs(withBars.B - reference.B) <= 3);
    }

    [Fact]
    public void Calibration_Acts_As_White_Balance()
    {
        var o = Engine(0, dynamic: false, gb: 0.7).Step(Solid(200, 200, 200), Dt);
        Assert.True(o.B < o.R && Math.Abs(o.R - o.G) <= 1, o.ToString());
    }

    [Fact]
    public void Colour_Boost_Adds_Saturation()
    {
        var plain = Engine(0, dynamic: false).Step(Solid(130, 100, 80), Dt);
        var boosted = Engine(0, dynamic: false, boost: 1).Step(Solid(130, 100, 80), Dt);
        Assert.True(ChromaRatio(boosted) > ChromaRatio(plain) + 0.05 && boosted.R > boosted.G && boosted.G > boosted.B);
    }

    [Fact]
    public void Gate_Sends_Changes_And_Heartbeats_Only()
    {
        var gate = new ChangeGate();
        Assert.True(gate.ShouldSend(new Rgb(10, 10, 10), TimeSpan.Zero));
        Assert.False(gate.ShouldSend(new Rgb(11, 10, 10), TimeSpan.FromMilliseconds(100)));
        Assert.True(gate.ShouldSend(new Rgb(20, 10, 10), TimeSpan.FromMilliseconds(200)));
        Assert.True(gate.ShouldSend(new Rgb(20, 10, 10), TimeSpan.FromMilliseconds(1300)));
    }

    [Fact]
    public void Bgra_Frames_Are_Read_Correctly()
    {
        var data = new byte[W * H * 4];
        for (int i = 0; i < W * H; i++) { data[i * 4] = 0; data[i * 4 + 1] = 0; data[i * 4 + 2] = 200; data[i * 4 + 3] = 255; } // BGRA: red
        var o = Engine(0, dynamic: false).Step(new Frame(W, H, PixelFormat.Bgra8, data), Dt);
        Assert.True(o.R > 200 && o.G < 60 && o.B < 60, o.ToString());
    }
}
