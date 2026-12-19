using LampControl.Ambilight;
using LampControl.Domain;

namespace LampControl.Application;

/// <summary>Runs the screen-to-lamp loop: capture, engine, change gate, lamp. One instance can be started and stopped repeatedly.</summary>
public sealed class AmbilightService : IDisposable
{
    readonly LampSession _session;
    readonly Func<IFrameSource> _createSource;
    readonly IClock _clock;
    readonly object _lock = new();
    CancellationTokenSource? _cts;
    Task? _loop;
    AmbilightSettings _settings = new();
    int _updatesPerSecond = 20;

    public AmbilightService(LampSession session, Func<IFrameSource> createSource, IClock? clock = null)
    {
        _session = session;
        _createSource = createSource;
        _clock = clock ?? new SystemClock();
    }

    public bool IsRunning
    {
        get { lock (_lock) return _loop is { IsCompleted: false }; }
    }

    /// <summary>Takes effect on the next frame, also while running.</summary>
    public AmbilightSettings Settings
    {
        get { lock (_lock) return _settings; }
        set { lock (_lock) _settings = value.Validated(); }
    }

    public int UpdatesPerSecond
    {
        get { lock (_lock) return _updatesPerSecond; }
        set { lock (_lock) _updatesPerSecond = Math.Clamp(value, 1, 30); }
    }

    /// <summary>The colour last computed, for a live preview in the UI.</summary>
    public event Action<Rgb>? ColorChanged;

    /// <summary>Raised once when the loop ends, whether stopped or failed (exception set).</summary>
    public event Action<Exception?>? Stopped;

    public void Start()
    {
        lock (_lock)
        {
            if (_loop is { IsCompleted: false }) return;
            _cts?.Dispose();
            _cts = new CancellationTokenSource();
            var ct = _cts.Token;
            _loop = Task.Run(() => RunAsync(ct));
        }
    }

    public async Task StopAsync()
    {
        Task? loop;
        lock (_lock)
        {
            _cts?.Cancel();
            loop = _loop;
        }
        if (loop is not null) await loop.ConfigureAwait(false);
    }

    public void Dispose()
    {
        lock (_lock)
        {
            _cts?.Cancel();
            _cts?.Dispose();
            _cts = null;
        }
    }

    async Task RunAsync(CancellationToken ct)
    {
        Exception? failure = null;
        IFrameSource? source = null;
        try
        {
            source = _createSource();
            var engine = new AmbilightEngine();
            var gate = new ChangeGate();
            var last = _clock.Now;
            bool brightnessLocked = false;

            while (!ct.IsCancellationRequested)
            {
                var frameStart = _clock.Now;
                var settings = Settings;
                engine.Settings = settings;

                // With dynamic brightness the colour carries the brightness, so the lamp itself stays at full.
                if (settings.DynamicBrightness != brightnessLocked)
                {
                    if (settings.DynamicBrightness) _session.Send(new BrightnessCommand(new Level(100)));
                    brightnessLocked = settings.DynamicBrightness;
                }

                var frame = await source.CaptureAsync(ct).ConfigureAwait(false);
                if (frame is not null)
                {
                    var color = engine.Step(frame, frameStart - last);
                    last = frameStart;
                    ColorChanged?.Invoke(color);
                    if (gate.ShouldSend(color, frameStart)) _session.Send(new ColorCommand(color));
                }

                var budget = TimeSpan.FromSeconds(1.0 / UpdatesPerSecond) - (_clock.Now - frameStart);
                if (budget > TimeSpan.Zero) await _clock.Delay(budget, ct).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException)
        {
            // normal stop
        }
        catch (Exception ex)
        {
            failure = ex;
        }
        finally
        {
            if (source is not null) await source.DisposeAsync().ConfigureAwait(false);
            Stopped?.Invoke(failure);
        }
    }
}
