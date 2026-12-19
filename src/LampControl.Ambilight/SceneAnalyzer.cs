namespace LampControl.Ambilight;

/// <summary>Reduces a frame to one OKLab colour: the light the room should get.</summary>
internal static class SceneAnalyzer
{
    const int ChromaSamples = 2048;
    const double ChromaticThreshold = 0.05;

    public static Lab Analyze(Frame frame, Bounds? bounds)
    {
        var area = bounds ?? new Bounds(0, frame.Height - 1, 0, frame.Width - 1);
        int count = (area.Bottom - area.Top + 1) * (area.Right - area.Left + 1);
        int step = Math.Max(1, count / ChromaSamples);

        double sumR = 0, sumG = 0, sumB = 0;
        double weightSum = 0, weightedA = 0, weightedB = 0;
        int sampled = 0, chromatic = 0, index = 0;

        for (int y = area.Top; y <= area.Bottom; y++)
            for (int x = area.Left; x <= area.Right; x++, index++)
            {
                double r = ColorMath.ToLinear(frame.Red(x, y));
                double g = ColorMath.ToLinear(frame.Green(x, y));
                double b = ColorMath.ToLinear(frame.Blue(x, y));
                sumR += r; sumG += g; sumB += b;

                if (index % step != 0) continue;
                var lab = ColorMath.ToOkLab(r, g, b);
                double chroma = lab.Chroma;
                double weight = chroma * chroma;
                weightSum += weight;
                weightedA += lab.A * weight;
                weightedB += lab.B * weight;
                if (chroma > ChromaticThreshold) chromatic++;
                sampled++;
            }

        var mean = ColorMath.ToOkLab(sumR / count, sumG / count, sumB / count);

        // Physically correct average for brightness; chroma-weighted average for "what colour is this scene".
        double domA = weightSum > 1e-9 ? weightedA / weightSum : mean.A;
        double domB = weightSum > 1e-9 ? weightedB / weightSum : mean.B;
        double coverage = sampled > 0 ? (double)chromatic / sampled : 0;
        double k = ColorMath.SmoothStep(coverage, 0.02, 0.12);
        double a = mean.A * (1 - k) + domA * k;
        double bb = mean.B * (1 - k) + domB * k;

        // Hue is unreliable in near-black scenes: fade chroma out instead of amplifying sensor noise.
        double reliable = ColorMath.SmoothStep(mean.L, 0.05, 0.20);
        return new Lab(mean.L, a * reliable, bb * reliable);
    }
}
