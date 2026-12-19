namespace LampControl.Domain;

public enum EffectKind
{
    /// <summary>Built-in animation (mode).</summary>
    Mode,
    /// <summary>Preset scene.</summary>
    Scene,
}

public enum LampColor
{
    Multicolor,
    Red,
    Green,
    Blue,
    Yellow,
    Cyan,
    Purple,
    White,
}

/// <summary>The colour part of an effect name, kept structured so each language can order the words itself.</summary>
public abstract record EffectColors
{
    public sealed record List(IReadOnlyList<LampColor> Colors) : EffectColors;
    public sealed record SixColorsTo(LampColor Target) : EffectColors;
    public sealed record DotOn(LampColor Dot, LampColor Background) : EffectColors;
    public sealed record Both(LampColor First, LampColor Second) : EffectColors;
    public sealed record OnBackground(LampColor Foreground, LampColor Background) : EffectColors;
}

/// <param name="Family">Stable language-neutral key of the effect type, e.g. "running_reverse". Names come from resources.</param>
public sealed record Effect(EffectKind Kind, int Id, string Family, EffectColors? Colors = null, bool IsAlternate = false)
{
    public override string ToString() => $"{Kind} {Id} ({Family})";
}

public enum EffectGroupKey
{
    Special,
    JumpAndStrobe,
    FadeAndTransition,
    Marquee,
    RaceAndWave,
    FlushAndCurtain,
    Water,
    Flow,
    Tail,
    Running,
    RunningReverse,
    Scenes,
}

public sealed record EffectGroup(EffectGroupKey Key, IReadOnlyList<Effect> Effects);
