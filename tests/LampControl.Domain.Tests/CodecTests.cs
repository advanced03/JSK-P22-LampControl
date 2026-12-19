using LampControl.Domain;
using Xunit;

namespace LampControl.Domain.Tests;

public class CodecTests
{
    [Fact]
    public void Power_Color_Brightness_UseDocumentedFrames()
    {
        Assert.Equal(new byte[] { 0x7E, 0x04, 0x04, 1, 0, 1, 0xFF, 0, 0xEF }, LampCodec.Encode(new PowerCommand(true)));
        Assert.Equal(new byte[] { 0x7E, 0x04, 0x04, 0, 0, 0, 0xFF, 0, 0xEF }, LampCodec.Encode(new PowerCommand(false)));
        Assert.Equal(new byte[] { 0x7E, 0x07, 0x05, 0x03, 255, 0, 128, 0x10, 0xEF }, LampCodec.Encode(new ColorCommand(new Rgb(255, 0, 128))));
        Assert.Equal(new byte[] { 0x7E, 0x04, 0x01, 80, 0xFF, 0xFF, 0xFF, 0, 0xEF }, LampCodec.Encode(new BrightnessCommand(new Level(80))));
    }

    [Fact]
    public void Effects_UseModeOrSceneFrames()
    {
        var mode = EffectCatalog.Find(EffectKind.Mode, 193)!;
        var scene = EffectCatalog.Find(EffectKind.Scene, 3)!;
        Assert.Equal(new byte[] { 0x7E, 0x05, 0x03, 193, 0x06, 0xFF, 0xFF, 0, 0xEF }, LampCodec.Encode(new EffectCommand(mode)));
        Assert.Equal(new byte[] { 0x7E, 0x05, 0x31, 3, 0x07, 0xFF, 0xFF, 1, 0xEF }, LampCodec.Encode(new EffectCommand(scene)));
    }

    [Fact]
    public void Microphone_Commands()
    {
        Assert.Equal(new byte[] { 0x7E, 0x04, 0x07, 1, 0xFF, 0xFF, 0xFF, 0, 0xEF }, LampCodec.Encode(new MicrophoneCommand(true)));
        Assert.Equal(new byte[] { 0x7E, 0x07, 0x03, 131, 0x04, 0xFF, 0xFF, 0, 0xEF }, LampCodec.Encode(new MicProfileCommand(MicProfile.Rolling)));
        Assert.Equal(new byte[] { 0x7E, 0x04, 0x06, 70, 0xFF, 0xFF, 0xFF, 0, 0xEF }, LampCodec.Encode(new MicSensitivityCommand(new Level(70))));
    }

    [Fact]
    public void Every_Command_Is_A_Framed_9_Bytes()
    {
        LampCommand[] all =
        {
            new PowerCommand(true), new ColorCommand(new Rgb(1, 2, 3)), new BrightnessCommand(new Level(5)),
            new SpeedCommand(new Level(5)), new MicrophoneCommand(false), new MicProfileCommand(MicProfile.Spectrum),
            new MicSensitivityCommand(new Level(1)), new ClockCommand(DateTimeOffset.Now),
            new WriteTimerCommand(TimerSlot.TurnOn, LampTimer.NotSet), new QueryTimerCommand(TimerSlot.TurnOff),
            new EffectCommand(EffectCatalog.All.First()),
        };
        foreach (var command in all)
        {
            var bytes = LampCodec.Encode(command);
            Assert.Equal(LampCodec.FrameLength, bytes.Length);
            Assert.Equal(LampCodec.Start, bytes[0]);
            Assert.Equal(LampCodec.End, bytes[8]);
        }
    }

    [Fact]
    public void Clock_Numbering_Is_Selectable()
    {
        var sunday = new DateTimeOffset(2026, 12, 20, 8, 30, 15, TimeSpan.Zero);
        Assert.Equal(DayOfWeek.Sunday, sunday.DayOfWeek);
        Assert.Equal(0, LampCodec.Encode(new ClockCommand(sunday, WeekdayNumbering.SundayIsZero))[6]);
        Assert.Equal(7, LampCodec.Encode(new ClockCommand(sunday, WeekdayNumbering.MondayIsOne))[6]);
        Assert.Equal(new byte[] { 8, 30, 15 }, LampCodec.Encode(new ClockCommand(sunday)).Skip(3).Take(3).ToArray());
    }

    [Fact]
    public void Timer_Write_Then_Decode_RoundTrips()
    {
        var timer = new LampTimer(true, new TimeOnly(7, 30), Weekdays.Monday | Weekdays.Friday);
        var bytes = LampCodec.Encode(new WriteTimerCommand(TimerSlot.TurnOff, timer));
        Assert.Equal(new byte[] { 0x7E, 0x08, 0x82, 7, 30, 0, 1, 0x80 | 17, 0xEF }, bytes);

        var report = LampCodec.DecodeTimerReport(bytes, TimerSlot.TurnOff);
        Assert.Equal(timer, report!.Value.Timer);
        Assert.Null(LampCodec.DecodeTimerReport(bytes, TimerSlot.TurnOn));
    }

    [Fact]
    public void Timer_Without_Days_Is_Written_As_Disabled()
    {
        var bytes = LampCodec.Encode(new WriteTimerCommand(TimerSlot.TurnOn, new LampTimer(true, new TimeOnly(6, 0), Weekdays.None)));
        Assert.Equal(0, bytes[7]);
    }

    [Theory]
    [InlineData(new byte[] { 1, 2, 3 })]
    [InlineData(new byte[] { 0x7E, 0x08, 0x82, 24, 0, 0, 0, 0x81, 0xEF })]
    [InlineData(new byte[] { 0x7E, 0x08, 0x82, 7, 60, 0, 0, 0x81, 0xEF })]
    public void Invalid_Timer_Reports_Are_Rejected(byte[] bytes) =>
        Assert.Null(LampCodec.DecodeTimerReport(bytes, TimerSlot.TurnOn));

    [Fact]
    public void Commands_On_The_Same_Channel_Supersede_Each_Other()
    {
        Assert.Equal(new ColorCommand(default).Channel, new EffectCommand(EffectCatalog.All.First()).Channel);
        Assert.NotEqual(new WriteTimerCommand(TimerSlot.TurnOn, default).Channel, new WriteTimerCommand(TimerSlot.TurnOff, default).Channel);
        Assert.NotEqual(new WriteTimerCommand(TimerSlot.TurnOn, default).Channel, new QueryTimerCommand(TimerSlot.TurnOn).Channel);
    }
}
