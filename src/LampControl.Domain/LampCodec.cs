namespace LampControl.Domain;

public readonly record struct TimerReport(TimerSlot Slot, LampTimer Timer);

/// <summary>
/// Wire format of the lamp: every message is 9 bytes, 0x7E, length, opcode, five payload bytes, 0xEF.
/// Written to GATT characteristic 0000fff3 without response.
/// </summary>
public static class LampCodec
{
    public const int FrameLength = 9;
    public const byte Start = 0x7E;
    public const byte End = 0xEF;
    const byte Unused = 0xFF;

    public static readonly Guid ServiceUuid = new("0000fff0-0000-1000-8000-00805f9b34fb");
    public static readonly Guid CharacteristicUuid = new("0000fff3-0000-1000-8000-00805f9b34fb");

    public static byte[] Encode(LampCommand command) => command switch
    {
        PowerCommand c => Frame(0x04, 0x04, Flag(c.On), 0x00, Flag(c.On), Unused, 0x00),
        ColorCommand c => Frame(0x07, 0x05, 0x03, c.Color.R, c.Color.G, c.Color.B, 0x10),
        BrightnessCommand c => Frame(0x04, 0x01, (byte)c.Level.Value, Unused, Unused, Unused, 0x00),
        EffectCommand { Effect.Kind: EffectKind.Mode } c => Frame(0x05, 0x03, Id(c.Effect), 0x06, Unused, Unused, 0x00),
        EffectCommand c => Frame(0x05, 0x31, Id(c.Effect), 0x07, Unused, Unused, 0x01),
        SpeedCommand c => Frame(0x04, 0x02, (byte)c.Speed.Value, Unused, Unused, Unused, 0x00),
        MicrophoneCommand c => Frame(0x04, 0x07, Flag(c.On), Unused, Unused, Unused, 0x00),
        MicProfileCommand c => Frame(0x07, 0x03, (byte)(128 + (byte)c.Profile), 0x04, Unused, Unused, 0x00),
        MicSensitivityCommand c => Frame(0x04, 0x06, (byte)c.Sensitivity.Value, Unused, Unused, Unused, 0x00),
        ClockCommand c => Frame(0x07, 0x83, (byte)c.Now.Hour, (byte)c.Now.Minute, (byte)c.Now.Second, WeekdayByte(c), Unused),
        WriteTimerCommand c => EncodeTimer(c),
        QueryTimerCommand c => Frame(0x08, 0x82, Unused, Unused, Unused, (byte)c.Slot, 0x00),
        _ => throw new ArgumentException($"Unsupported command {command.GetType().Name}.", nameof(command)),
    };

    /// <summary>Reads the reply to a <see cref="QueryTimerCommand"/>; null if the bytes are not a valid timer report for that slot.</summary>
    public static TimerReport? DecodeTimerReport(ReadOnlySpan<byte> bytes, TimerSlot expected)
    {
        if (bytes.Length < FrameLength || bytes[0] != Start || bytes[1] != 0x08 || bytes[2] != 0x82 || bytes[8] != End) return null;
        if (bytes[6] != (byte)expected || bytes[3] > 23 || bytes[4] > 59) return null;

        var days = (Weekdays)(bytes[7] & 0x7F);
        bool enabled = (bytes[7] & 0x80) != 0;
        var timer = new LampTimer(enabled, new TimeOnly(bytes[3], bytes[4]), days).Normalized();
        return new TimerReport(expected, timer);
    }

    static byte[] EncodeTimer(WriteTimerCommand c)
    {
        var timer = c.Timer.Normalized();
        byte weeks = (byte)((byte)timer.Days | (timer.Enabled ? 0x80 : 0));
        return Frame(0x08, 0x82, (byte)timer.Time.Hour, (byte)timer.Time.Minute, 0x00, (byte)c.Slot, weeks);
    }

    static byte WeekdayByte(ClockCommand c)
    {
        int sundayZero = (int)c.Now.DayOfWeek;
        return c.Numbering == WeekdayNumbering.SundayIsZero ? (byte)sundayZero : (byte)(sundayZero == 0 ? 7 : sundayZero);
    }

    static byte Flag(bool on) => on ? (byte)1 : (byte)0;

    static byte Id(Effect effect) => checked((byte)effect.Id);

    static byte[] Frame(byte length, byte opcode, byte b3, byte b4, byte b5, byte b6, byte b7) =>
        new[] { Start, length, opcode, b3, b4, b5, b6, b7, End };
}
