namespace LampControl.Domain;

/// <summary>An 8-bit sRGB colour as the lamp understands it.</summary>
public readonly record struct Rgb(byte R, byte G, byte B)
{
    public static Rgb From(double r, double g, double b) => new(ToByte(r), ToByte(g), ToByte(b));

    public static byte ToByte(double value) =>
        double.IsNaN(value) ? (byte)0 : (byte)Math.Clamp(Math.Round(value, MidpointRounding.AwayFromZero), 0, 255);

    public override string ToString() => $"#{R:X2}{G:X2}{B:X2}";
}

/// <summary>A percentage-like level, 0..100. Invalid values cannot be constructed.</summary>
public readonly record struct Level
{
    public int Value { get; }

    public Level(int value)
    {
        if (value is < 0 or > 100) throw new ArgumentOutOfRangeException(nameof(value), value, "Level must be 0..100.");
        Value = value;
    }

    public static Level Clamp(double value) => new((int)Math.Clamp(double.IsNaN(value) ? 0 : Math.Round(value), 0, 100));

    public static implicit operator int(Level level) => level.Value;
}

/// <summary>Days of the week as the lamp stores them: bit 0 = Monday ... bit 6 = Sunday.</summary>
[Flags]
public enum Weekdays : byte
{
    None = 0,
    Monday = 1,
    Tuesday = 2,
    Wednesday = 4,
    Thursday = 8,
    Friday = 16,
    Saturday = 32,
    Sunday = 64,
    All = 127,
}

public static class WeekdaysExtensions
{
    public static Weekdays ToWeekdays(this DayOfWeek day) => day switch
    {
        DayOfWeek.Monday => Weekdays.Monday,
        DayOfWeek.Tuesday => Weekdays.Tuesday,
        DayOfWeek.Wednesday => Weekdays.Wednesday,
        DayOfWeek.Thursday => Weekdays.Thursday,
        DayOfWeek.Friday => Weekdays.Friday,
        DayOfWeek.Saturday => Weekdays.Saturday,
        _ => Weekdays.Sunday,
    };
}

/// <summary>The lamp has two independent timers.</summary>
public enum TimerSlot : byte
{
    TurnOn = 0,
    TurnOff = 1,
}

/// <summary>One timer. A timer without days is "not set"; the lamp cannot hold an enabled timer without days.</summary>
public readonly record struct LampTimer(bool Enabled, TimeOnly Time, Weekdays Days)
{
    public bool IsSet => Days != Weekdays.None;

    public static LampTimer NotSet { get; } = new(false, new TimeOnly(0, 0), Weekdays.None);

    /// <summary>Returns a consistent timer: no days means disabled.</summary>
    public LampTimer Normalized() => IsSet ? this : NotSet;
}

public enum MicProfile : byte
{
    Energetic = 0,
    Rhythm = 1,
    Spectrum = 2,
    Rolling = 3,
    EnergeticAlt = 4,
    RhythmAlt = 5,
    SpectrumAlt = 6,
    RollingAlt = 7,
}

/// <summary>How the lamp numbers weekdays in its clock. Not verified on hardware; Sunday = 0 is the default.</summary>
public enum WeekdayNumbering
{
    SundayIsZero,
    MondayIsOne,
}
