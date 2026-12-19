using LampControl.Domain;

namespace LampControl.Ambilight;

/// <summary>
/// Turns the smoothed OKLab colour into what the lamp should be sent. The lamp shows wrong colours (yellow) when its
/// peak output is low, so the peak is never below <see cref="AmbilightSettings.Minimum"/>. Colours are brought up to
/// that level by scaling, which keeps hue and saturation; white is never mixed in.
/// </summary>
internal static class LampOutputModel
{
    public static Rgb Map(Lab lab, AmbilightSettings s)
    {
        if (s.ColorBoost > 0) lab = lab with { A = lab.A * (1 + 0.8 * s.ColorBoost), B = lab.B * (1 + 0.8 * s.ColorBoost) };

        var linear = ColorMath.ToGamut(lab);
        var (r, g, b) = Encode(linear.R * s.GainRed, linear.G * s.GainGreen, linear.B * s.GainBlue);
        double peak = Math.Max(r, Math.Max(g, b));

        if (peak < 1e-4)
        {
            // Pure black has no hue: use the lamp's own white (white-balanced) at the floor.
            (r, g, b) = Encode(s.GainRed, s.GainGreen, s.GainBlue);
            peak = Math.Max(r, Math.Max(g, b));
            if (peak <= 0) return new Rgb(0, 0, 0);
        }

        double minimum = Math.Min(s.Minimum, s.Maximum);
        double level = s.DynamicBrightness ? minimum + (s.Maximum - minimum) * Math.Clamp(lab.L, 0, 1) : s.Maximum;
        double scale = level / peak * 255;
        return Rgb.From(r * scale, g * scale, b * scale);
    }

    static (double R, double G, double B) Encode(double r, double g, double b) =>
        (ColorMath.ToSrgb(r), ColorMath.ToSrgb(g), ColorMath.ToSrgb(b));
}
