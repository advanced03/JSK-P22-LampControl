using LampControl.Ambilight;
using LampControl.Application;
using LampControl.Domain;
using Xunit;

namespace LampControl.Application.Tests;

public class CommandDispatcherTests
{
    static LampCommand Color(byte r) => new ColorCommand(new Rgb(r, 0, 0));

    [Fact]
    public async Task Newer_Command_On_The_Same_Channel_Replaces_An_Unsent_One()
    {
        var written = new List<byte[]>();
        var started = new TaskCompletionSource();
        var release = new TaskCompletionSource();
        var dispatcher = new CommandDispatcher(async (frame, _) =>
        {
            written.Add(frame);
            started.TrySetResult();
            await release.Task;
        });

        dispatcher.Enqueue(Color(1));
        await started.Task;                     // first colour is in flight
        dispatcher.Enqueue(Color(2));
        dispatcher.Enqueue(Color(3));           // replaces 2
        dispatcher.Enqueue(new PowerCommand(true));
        release.SetResult();
        await dispatcher.DrainAsync();

        Assert.Equal(3, written.Count);
        Assert.Equal(1, written[0][4]);
        Assert.Equal(3, written[1][4]);
        Assert.Equal(0x04, written[2][2]);      // power frame kept its own slot
    }

    [Fact]
    public async Task A_Failed_Write_Does_Not_Stop_The_Queue()
    {
        var written = new List<byte[]>();
        int calls = 0;
        var failures = new List<LampCommand>();
        var dispatcher = new CommandDispatcher((frame, _) =>
        {
            if (calls++ == 0) throw new IOException("link dropped");
            written.Add(frame);
            return Task.CompletedTask;
        });
        dispatcher.WriteFailed += (c, _) => failures.Add(c);

        dispatcher.Enqueue(new PowerCommand(true));
        dispatcher.Enqueue(new BrightnessCommand(new Level(50)));
        await dispatcher.DrainAsync();

        Assert.Equal(1, failures.Count);
        Assert.Equal(1, written.Count);
    }

    [Fact]
    public async Task Commands_On_Different_Channels_Keep_Their_Order()
    {
        var written = new List<byte[]>();
        var dispatcher = new CommandDispatcher((frame, _) => { written.Add(frame); return Task.CompletedTask; });
        dispatcher.Enqueue(new PowerCommand(true));
        dispatcher.Enqueue(new BrightnessCommand(new Level(10)));
        dispatcher.Enqueue(new SpeedCommand(new Level(20)));
        await dispatcher.DrainAsync();
        Assert.Equal(new byte[] { 0x04, 0x01, 0x02 }, written.Select(w => w[2]).ToArray());
    }
}

public class LampSessionTests
{
    static LampSessionOptions Fast => new() { ReadTimeout = TimeSpan.FromMilliseconds(20), TimerReadAttempts = 3, ReconnectDelays = new[] { TimeSpan.FromMilliseconds(1) } };

    static byte[] TimerReport(TimerSlot slot, LampTimer timer) => LampCodec.Encode(new WriteTimerCommand(slot, timer));

    [Fact]
    public async Task Connect_Reports_States_And_Allows_Sending()
    {
        var transport = new FakeTransport();
        await using var session = new LampSession(transport, new ManualClock(), Fast);
        var states = new List<ConnectionState>();
        session.StateChanged += states.Add;

        Assert.False(session.Send(new PowerCommand(true)));
        await session.ConnectAsync("lamp-1");
        Assert.True(session.Send(new PowerCommand(true)));
        await session.FlushAsync();

        Assert.Equal(new[] { ConnectionState.Connecting, ConnectionState.Connected }, states.ToArray());
        Assert.Equal(1, transport.Written.Count);
    }

    [Fact]
    public async Task Failed_Connect_Throws_And_Returns_To_Disconnected()
    {
        var transport = new FakeTransport { FailNextConnects = 1 };
        await using var session = new LampSession(transport, new ManualClock(), Fast);
        await Assert.ThrowsAsync<IOException>(() => session.ConnectAsync("lamp-1"));
        Assert.Equal(ConnectionState.Disconnected, session.State);
    }

    [Fact]
    public async Task Unexpected_Loss_Is_Recovered_Automatically()
    {
        var transport = new FakeTransport();
        await using var session = new LampSession(transport, new ManualClock(), Fast);
        await session.ConnectAsync("lamp-1");
        var states = new List<ConnectionState>();
        session.StateChanged += s => { lock (states) states.Add(s); };

        transport.FailNextConnects = 2;
        transport.SimulateLoss();
        await Wait.Until(() => session.State == ConnectionState.Connected);

        Assert.Equal(4, transport.ConnectCalls);   // initial + 2 failures + success
        lock (states) Assert.Equal(new[] { ConnectionState.Reconnecting, ConnectionState.Connected }, states.ToArray());
    }

    [Fact]
    public async Task A_Manual_Disconnect_Does_Not_Reconnect()
    {
        var transport = new FakeTransport();
        await using var session = new LampSession(transport, new ManualClock(), Fast);
        await session.ConnectAsync("lamp-1");
        await session.DisconnectAsync();
        await Task.Delay(50);
        Assert.Equal(ConnectionState.Disconnected, session.State);
        Assert.Equal(1, transport.ConnectCalls);
    }

    [Fact]
    public async Task Timers_Are_Read_With_Retries()
    {
        var transport = new FakeTransport();
        var on = new LampTimer(true, new TimeOnly(7, 30), Weekdays.Monday | Weekdays.Tuesday);
        var off = new LampTimer(true, new TimeOnly(23, 0), Weekdays.All);
        transport.QueueReply(TimerReport(TimerSlot.TurnOn, on));
        transport.QueueReply(new byte[] { 1, 2, 3 });                 // garbage: retry
        transport.QueueReply(TimerReport(TimerSlot.TurnOff, off));
        await using var session = new LampSession(transport, new ManualClock(), Fast);
        await session.ConnectAsync("lamp-1");

        var result = await session.ReadTimersAsync();

        Assert.Equal(on, result[TimerSlot.TurnOn]);
        Assert.Equal(off, result[TimerSlot.TurnOff]);
        Assert.Equal(3, transport.Count(w => w[2] == 0x82 && w[3] == 0xFF));   // three queries
    }

    [Fact]
    public async Task Silent_Lamp_Gives_An_Empty_Result_Without_Hanging()
    {
        var transport = new FakeTransport { BlockReads = true };
        await using var session = new LampSession(transport, new ManualClock(), Fast);
        await session.ConnectAsync("lamp-1");
        var result = await session.ReadTimersAsync();
        Assert.Equal(0, result.Count);
        Assert.Equal(6, transport.Count(w => w[2] == 0x82));                   // 2 slots x 3 attempts
    }

    [Fact]
    public async Task Scan_Lists_MELK_Lamps_First_Then_By_Signal()
    {
        var transport = new FakeTransport
        {
            ScanResult = new[]
            {
                new DiscoveredLamp("1", "Headphones", -30),
                new DiscoveredLamp("2", "MELK-OA01", -80),
                new DiscoveredLamp("3", "MELK-OB02", -50),
            },
        };
        await using var session = new LampSession(transport, new ManualClock(), Fast);
        var found = await session.ScanAsync(TimeSpan.FromSeconds(1));
        Assert.Equal(new[] { "3", "2", "1" }, found.Select(f => f.Id).ToArray());
    }

    [Fact]
    public void Capabilities_Follow_The_Model_Name()
    {
        Assert.False(LampCapabilities.FromName("MELK-OE12").HasMicrophone);
        Assert.False(LampCapabilities.FromName("melk-tx9").HasMicrophone);
        Assert.True(LampCapabilities.FromName("MELK-OA01").HasMicrophone);
        Assert.True(LampCapabilities.FromName(null).HasMicrophone);
    }
}

public class AmbilightServiceTests
{
    static Frame Solid(byte r, byte g, byte b)
    {
        var data = new byte[64 * 36 * 4];
        for (int i = 0; i < 64 * 36; i++) { data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = 255; }
        return new Frame(64, 36, PixelFormat.Rgba8, data);
    }

    static bool IsColor(byte[] f) => f[2] == 0x05 && f[3] == 0x03;
    static bool IsBrightness(byte[] f) => f[2] == 0x01;

    [Fact]
    public async Task Sends_Colours_Gated_And_Sets_Brightness_For_Dynamic_Mode()
    {
        var transport = new FakeTransport();
        var clock = new ManualClock();
        await using var session = new LampSession(transport, clock);
        await session.ConnectAsync("lamp-1");
        var source = new ScriptedFrameSource(_ => Solid(220, 20, 20), 40);
        using var service = new AmbilightService(session, () => source, clock) { UpdatesPerSecond = 20 };
        Rgb? preview = null;
        service.ColorChanged += c => preview = c;

        service.Start();
        await source.Exhausted.Task;
        await service.StopAsync();
        await session.FlushAsync();

        var colors = transport.Written.Where(IsColor).ToList();
        Assert.True(colors.Count >= 1 && colors.Count <= 12, $"colour writes: {colors.Count}");
        Assert.True(colors[0][4] > 150 && colors[0][5] < 80, "first colour should be red");
        Assert.Equal(1, transport.Count(IsBrightness));
        Assert.True(preview is { R: > 150 });
        Assert.True(source.Disposed);
        Assert.False(service.IsRunning);
    }

    [Fact]
    public async Task Fixed_Brightness_Mode_Leaves_The_Lamp_Brightness_Alone()
    {
        var transport = new FakeTransport();
        var clock = new ManualClock();
        await using var session = new LampSession(transport, clock);
        await session.ConnectAsync("lamp-1");
        var source = new ScriptedFrameSource(_ => Solid(20, 200, 20), 10);
        using var service = new AmbilightService(session, () => source, clock) { Settings = new AmbilightSettings { DynamicBrightness = false } };

        service.Start();
        await source.Exhausted.Task;
        await service.StopAsync();
        await session.FlushAsync();

        Assert.Equal(0, transport.Count(IsBrightness));
    }

    [Fact]
    public async Task A_Failing_Source_Ends_The_Loop_And_Reports_The_Error()
    {
        var transport = new FakeTransport();
        await using var session = new LampSession(transport, new ManualClock());
        await session.ConnectAsync("lamp-1");
        var source = new ScriptedFrameSource(_ => Solid(0, 0, 0), 10) { FailWith = new InvalidOperationException("capture lost") };
        using var service = new AmbilightService(session, () => source, new ManualClock());
        var done = new TaskCompletionSource<Exception?>();
        service.Stopped += done.SetResult;

        service.Start();
        var error = await done.Task;

        Assert.Equal("capture lost", error!.Message);
        Assert.True(source.Disposed);
    }

    [Fact]
    public async Task Can_Be_Restarted_After_Stopping()
    {
        var transport = new FakeTransport();
        var clock = new ManualClock();
        await using var session = new LampSession(transport, clock);
        await session.ConnectAsync("lamp-1");
        int created = 0;
        using var service = new AmbilightService(session, () => { created++; return new ScriptedFrameSource(_ => Solid(10, 10, 200), 5); }, clock);

        service.Start();
        await Wait.Until(() => created == 1);
        await service.StopAsync();
        service.Start();
        await Wait.Until(() => created == 2);
        await service.StopAsync();

        Assert.Equal(2, created);
    }
}

public class SettingsStoreTests
{
    static string TempFile() => Path.Combine(Path.GetTempPath(), "lampcontrol-tests-" + Guid.NewGuid().ToString("N"), "settings.json");

    [Fact]
    public void Missing_File_Gives_Defaults() =>
        Assert.Equal(new AppSettings(), new JsonFileSettingsStore(TempFile()).Load());

    [Fact]
    public void Settings_Round_Trip()
    {
        var path = TempFile();
        var store = new JsonFileSettingsStore(path);
        var settings = new AppSettings
        {
            Language = "nl", KeepRunningInTray = true, LastLampId = "abc", Brightness = 42, ColorRed = 10,
            Ambilight = new AmbilightPreferences { UpdatesPerSecond = 12, MonitorId = "DISPLAY2", Engine = new AmbilightSettings { Smoothness = 0.7, Minimum = 0.2, IgnoreLetterbox = true } },
        };
        store.Save(settings);
        var loaded = store.Load();
        Assert.Equal("nl", loaded.Language);
        Assert.Equal(42, loaded.Brightness);
        Assert.Equal(12, loaded.Ambilight.UpdatesPerSecond);
        Assert.Equal("DISPLAY2", loaded.Ambilight.MonitorId);
        Assert.Equal(0.7, loaded.Ambilight.Engine.Smoothness);
        Assert.True(loaded.Ambilight.Engine.IgnoreLetterbox);
    }

    [Fact]
    public void Corrupt_File_Is_Kept_And_Defaults_Are_Used()
    {
        var path = TempFile();
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, "{ this is not json");
        var loaded = new JsonFileSettingsStore(path).Load();
        Assert.Equal(new AppSettings(), loaded);
        Assert.True(File.Exists(path + ".corrupt"));
    }

    [Fact]
    public void Out_Of_Range_Values_Are_Clamped_On_Load()
    {
        var path = TempFile();
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, """{ "Brightness": 999, "EffectSpeed": -5, "Ambilight": { "UpdatesPerSecond": 500, "Engine": { "Smoothness": 7 } } }""");
        var loaded = new JsonFileSettingsStore(path).Load();
        Assert.Equal(100, loaded.Brightness);
        Assert.Equal(0, loaded.EffectSpeed);
        Assert.Equal(30, loaded.Ambilight.UpdatesPerSecond);
        Assert.Equal(1.0, loaded.Ambilight.Engine.Smoothness);
    }
}
