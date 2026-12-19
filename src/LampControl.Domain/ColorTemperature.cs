namespace LampControl.Domain;

/// <summary>Colour of a black-body radiator, for the "white mode" slider. Uses the Kim et al. fit of the Planckian locus.</summary>
public static class ColorTemperature
{
    public const int MinKelvin = 1667;
    public const int MaxKelvin = 25000;

    public static Rgb ToRgb(double kelvin)
    {
        double t = Math.Clamp(double.IsFinite(kelvin) ? kelvin : 6500, MinKelvin, MaxKelvin);

        double x = t <= 4000
            ? -0.2661239e9 / (t * t * t) - 0.2343589e6 / (t * t) + 0.8776956e3 / t + 0.179910
            : -3.0258469e9 / (t * t * t) + 2.1070379e6 / (t * t) + 0.2226347e3 / t + 0.240390;

        double y = t <= 2222 ? -1.1063814 * x * x * x - 1.34811020 * x * x + 2.18555832 * x - 0.20219683
            : t <= 4000 ? -0.9549476 * x * x * x - 1.37418593 * x * x + 2.09137015 * x - 0.16748867
            : 3.0817580 * x * x * x - 5.87338670 * x * x + 3.75112997 * x - 0.37001483;

        double bigX = x / y, bigZ = (1 - x - y) / y; // Y = 1
        double r = Math.Max(0, 3.2406 * bigX - 1.5372 - 0.4986 * bigZ);
        double g = Math.Max(0, -0.9689 * bigX + 1.8758 + 0.0415 * bigZ);
        double b = Math.Max(0, 0.0557 * bigX - 0.2040 + 1.0570 * bigZ);

        double peak = Math.Max(r, Math.Max(g, b));
        return Rgb.From(Encode(r / peak) * 255, Encode(g / peak) * 255, Encode(b / peak) * 255);
    }

    static double Encode(double linear) =>
        linear <= 0.0031308 ? 12.92 * linear : 1.055 * Math.Pow(linear, 1 / 2.4) - 0.055;
}
