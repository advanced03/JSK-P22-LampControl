namespace LampControl.Ambilight;

internal readonly record struct Lab(double L, double A, double B)
{
    public double DistanceTo(Lab other)
    {
        double dl = L - other.L, da = A - other.A, db = B - other.B;
        return Math.Sqrt(dl * dl + da * da + db * db);
    }

    public double Chroma => Math.Sqrt(A * A + B * B);
}

internal readonly record struct LinearRgb(double R, double G, double B)
{
    public double Max => Math.Max(R, Math.Max(G, B));
    public double Min => Math.Min(R, Math.Min(G, B));
}

/// <summary>sRGB, linear light and OKLab (Ottosson). All smoothing and averaging happens in OKLab so that
/// "equal change" means "equally visible change".</summary>
internal static class ColorMath
{
    static readonly double[] Lut = BuildLut();

    static double[] BuildLut()
    {
        var table = new double[256];
        for (int i = 0; i < table.Length; i++)
        {
            double c = i / 255.0;
            table[i] = c <= 0.04045 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
        }
        return table;
    }

    public static double ToLinear(byte value) => Lut[value];

    public static double ToSrgb(double linear)
    {
        double c = Math.Clamp(linear, 0, 1);
        return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.Pow(c, 1 / 2.4) - 0.055;
    }

    public static Lab ToOkLab(double r, double g, double b)
    {
        double l = Math.Cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
        double m = Math.Cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
        double s = Math.Cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
        return new Lab(
            0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s);
    }

    public static LinearRgb FromOkLab(Lab lab)
    {
        double l = Cube(lab.L + 0.3963377774 * lab.A + 0.2158037573 * lab.B);
        double m = Cube(lab.L - 0.1055613458 * lab.A - 0.0638541728 * lab.B);
        double s = Cube(lab.L - 0.0894841775 * lab.A - 1.2914855480 * lab.B);
        return new LinearRgb(
            4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
    }

    /// <summary>Linear RGB inside [0,1]. If the colour is outside the gamut, chroma is reduced (lightness and hue are kept).</summary>
    public static LinearRgb ToGamut(Lab lab)
    {
        var rgb = FromOkLab(lab);
        if (InGamut(rgb)) return Clip(rgb);

        double lo = 0, hi = 1;
        for (int i = 0; i < 18; i++)
        {
            double mid = (lo + hi) / 2;
            if (InGamut(FromOkLab(lab with { A = lab.A * mid, B = lab.B * mid }))) lo = mid; else hi = mid;
        }
        return Clip(FromOkLab(lab with { A = lab.A * lo, B = lab.B * lo }));
    }

    public static double SmoothStep(double x, double edge0, double edge1)
    {
        double t = Math.Clamp((x - edge0) / (edge1 - edge0), 0, 1);
        return t * t * (3 - 2 * t);
    }

    static double Cube(double v) => v * v * v;

    static bool InGamut(LinearRgb c) => c.Min >= -1e-6 && c.Max <= 1 + 1e-6;

    static LinearRgb Clip(LinearRgb c) => new(Math.Clamp(c.R, 0, 1), Math.Clamp(c.G, 0, 1), Math.Clamp(c.B, 0, 1));
}
