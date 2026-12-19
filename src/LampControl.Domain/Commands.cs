namespace LampControl.Domain;

/// <summary>
/// Commands that supersede each other share a channel: when a newer command arrives while an older one on the same
/// channel is still unsent, the older one is dropped. This keeps the Bluetooth link from queueing stale colours.
/// </summary>
public enum CommandChannel
{
    Power,
    Appearance,
    Brightness,
    Speed,
    Microphone,
    MicProfile,
    MicSensitivity,
    Clock,
    TimerTurnOn,
    TimerTurnOff,
    QueryTurnOn,
    QueryTurnOff,
}

public abstract record LampCommand
{
    public abstract CommandChannel Channel { get; }
}

public sealed record PowerCommand(bool On) : LampCommand
{
    public override CommandChannel Channel => CommandChannel.Power;
}

public sealed record ColorCommand(Rgb Color) : LampCommand
{
    public override CommandChannel Channel => CommandChannel.Appearance;
}

public sealed record EffectCommand(Effect Effect) : LampCommand
{
    public override CommandChannel Channel => CommandChannel.Appearance;
}

public sealed record BrightnessCommand(Level Level) : LampCommand
{
    public override CommandChannel Channel => CommandChannel.Brightness;
}

public sealed record SpeedCommand(Level Speed) : LampCommand
{
    public override CommandChannel Channel => CommandChannel.Speed;
}

public sealed record MicrophoneCommand(bool On) : LampCommand
{
    public override CommandChannel Channel => CommandChannel.Microphone;
}

public sealed record MicProfileCommand(MicProfile Profile) : LampCommand
{
    public override CommandChannel Channel => CommandChannel.MicProfile;
}

public sealed record MicSensitivityCommand(Level Sensitivity) : LampCommand
{
    public override CommandChannel Channel => CommandChannel.MicSensitivity;
}

public sealed record ClockCommand(DateTimeOffset Now, WeekdayNumbering Numbering = WeekdayNumbering.SundayIsZero) : LampCommand
{
    public override CommandChannel Channel => CommandChannel.Clock;
}

public sealed record WriteTimerCommand(TimerSlot Slot, LampTimer Timer) : LampCommand
{
    public override CommandChannel Channel => Slot == TimerSlot.TurnOn ? CommandChannel.TimerTurnOn : CommandChannel.TimerTurnOff;
}

public sealed record QueryTimerCommand(TimerSlot Slot) : LampCommand
{
    public override CommandChannel Channel => Slot == TimerSlot.TurnOn ? CommandChannel.QueryTurnOn : CommandChannel.QueryTurnOff;
}
