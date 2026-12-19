namespace LampControl.Ambilight;

/// <summary>All values are fractions 0..1, except flags. Use <see cref="Validated"/> before use.</summary>
public sealed record AmbilightSettings
{
    /// <summary>0 = follow the screen immediately, 1 = very calm.</summary>
    public double Smoothness { get; init; } = 0.5;

    /// <summary>Lowest peak output. The lamp turns yellow below about 15 %, so the default keeps clear of that.</summary>
    public double Minimum { get; init; } = 0.15;

    public double Maximum { get; init; } = 1.0;

    /// <summary>On: brightness follows the screen between Minimum and Maximum. Off: colour only, constant brightness.</summary>
    public bool DynamicBrightness { get; init; } = true;

    public double ColorBoost { get; init; }

    public bool IgnoreLetterbox { get; init; }

    /// <summary>White balance of the lamp, per channel 0..1 (1 = unchanged).</summary>
    public double GainRed { get; init; } = 1;
    public double GainGreen { get; init; } = 1;
    public double GainBlue { get; init; } = 1;

    public AmbilightSettings Validated() => this with
    {
        Smoothness = Unit(Smoothness),
        Minimum = Unit(Minimum),
        Maximum = Unit(Maximum),
        ColorBoost = Unit(ColorBoost),
        GainRed = Unit(GainRed),
        GainGreen = Unit(GainGreen),
        GainBlue = Unit(GainBlue),
    };

    static double Unit(double v) => double.IsNaN(v) ? 0 : Math.Clamp(v, 0, 1);
}
