using LampControl.Domain;

namespace LampControl.Application;

public sealed record LampSessionOptions
{
    public IReadOnlyList<TimeSpan> ReconnectDelays { get; init; } =
        new[] { TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10), TimeSpan.FromSeconds(30) };

    public TimeSpan ReadTimeout { get; init; } = TimeSpan.FromMilliseconds(600);
    public int TimerReadAttempts { get; init; } = 3;
}

/// <summary>
/// The app's view of one lamp: connection state with automatic recovery, a command queue, and reading the lamp's timers.
/// Contains no platform code; everything Bluetooth goes through <see cref="ILampTransport"/>.
/// </summary>
public sealed class LampSession : IAsyncDisposable
{
    readonly ILampTransport _transport;
    readonly CommandDispatcher _queue;
    readonly LampSessionOptions _options;
    readonly IClock _clock;
    readonly object _lock = new();
    string? _lastLampId;
    bool _wantConnected;
    CancellationTokenSource? _reconnect;
    ConnectionState _state;

    public LampSession(ILampTransport transport, IClock? clock = null, LampSessionOptions? options = null)
    {
        _transport = transport;
        _clock = clock ?? new SystemClock();
        _options = options ?? new LampSessionOptions();
        _queue = new CommandDispatcher((frame, ct) => _transport.WriteAsync(frame, ct));
        _transport.ConnectionChanged += OnTransportChanged;
    }

    public ConnectionState State
    {
        get { lock (_lock) return _state; }
    }

    public event Action<ConnectionState>? StateChanged;

    public string? DeviceName => _transport.DeviceName;

    public LampCapabilities Capabilities => LampCapabilities.FromName(DeviceName);

    public async Task<IReadOnlyList<DiscoveredLamp>> ScanAsync(TimeSpan duration, CancellationToken cancellationToken = default)
    {
        var found = await _transport.ScanAsync(duration, cancellationToken).ConfigureAwait(false);
        return found
            .OrderByDescending(l => l.Name.StartsWith("MELK", StringComparison.OrdinalIgnoreCase))
            .ThenByDescending(l => l.Signal)
            .ToList();
    }

    public async Task ConnectAsync(string lampId, CancellationToken cancellationToken = default)
    {
        CancelReconnect();
        _lastLampId = lampId;
        _wantConnected = true;
        SetState(ConnectionState.Connecting);
        try
        {
            await _transport.ConnectAsync(lampId, cancellationToken).ConfigureAwait(false);
            SetState(ConnectionState.Connected);
        }
        catch
        {
            _wantConnected = false;
            SetState(ConnectionState.Disconnected);
            throw;
        }
    }

    public async Task DisconnectAsync()
    {
        _wantConnected = false;
        CancelReconnect();
        _queue.Clear();
        await _transport.DisconnectAsync().ConfigureAwait(false);
        SetState(ConnectionState.Disconnected);
    }

    /// <summary>Queues a command. Returns false (and drops it) when there is no connection.</summary>
    public bool Send(LampCommand command)
    {
        if (State != ConnectionState.Connected) return false;
        _queue.Enqueue(command);
        return true;
    }

    public Task FlushAsync() => _queue.DrainAsync();

    /// <summary>Asks the lamp for both timers. A slot that does not answer after all attempts is missing from the result.</summary>
    public async Task<IReadOnlyDictionary<TimerSlot, LampTimer>> ReadTimersAsync(CancellationToken cancellationToken = default)
    {
        var result = new Dictionary<TimerSlot, LampTimer>();
        foreach (var slot in new[] { TimerSlot.TurnOn, TimerSlot.TurnOff })
        {
            for (int attempt = 0; attempt < _options.TimerReadAttempts; attempt++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (!Send(new QueryTimerCommand(slot))) return result;
                await _queue.DrainAsync().ConfigureAwait(false);

                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                timeout.CancelAfter(_options.ReadTimeout);
                try
                {
                    var bytes = await _transport.ReadAsync(timeout.Token).ConfigureAwait(false);
                    if (LampCodec.DecodeTimerReport(bytes, slot) is { } report)
                    {
                        result[slot] = report.Timer;
                        break;
                    }
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
                {
                    // no answer in time: try again
                }
            }
        }
        return result;
    }

    void OnTransportChanged(object? sender, bool connected)
    {
        if (connected) return;
        if (State is ConnectionState.Disconnected or ConnectionState.Connecting) return;
        _queue.Clear();
        if (_wantConnected)
        {
            SetState(ConnectionState.Reconnecting);
            StartReconnect();
        }
        else
        {
            SetState(ConnectionState.Disconnected);
        }
    }

    void StartReconnect()
    {
        var cts = new CancellationTokenSource();
        lock (_lock)
        {
            _reconnect?.Cancel();
            _reconnect = cts;
        }
        _ = Task.Run(() => ReconnectLoopAsync(cts.Token));
    }

    async Task ReconnectLoopAsync(CancellationToken ct)
    {
        for (int attempt = 0; !ct.IsCancellationRequested && _lastLampId is not null; attempt++)
        {
            var delays = _options.ReconnectDelays;
            var delay = delays.Count == 0 ? TimeSpan.FromSeconds(5) : delays[Math.Min(attempt, delays.Count - 1)];
            try
            {
                await _clock.Delay(delay, ct).ConfigureAwait(false);
                await _transport.ConnectAsync(_lastLampId, ct).ConfigureAwait(false);
                if (!ct.IsCancellationRequested) SetState(ConnectionState.Connected);
                return;
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch
            {
                // still unreachable: keep trying with the next, longer delay
            }
        }
    }

    void CancelReconnect()
    {
        CancellationTokenSource? cts;
        lock (_lock)
        {
            cts = _reconnect;
            _reconnect = null;
        }
        cts?.Cancel();
    }

    void SetState(ConnectionState state)
    {
        lock (_lock)
        {
            if (_state == state) return;
            _state = state;
        }
        StateChanged?.Invoke(state);
    }

    public async ValueTask DisposeAsync()
    {
        _wantConnected = false;
        CancelReconnect();
        _transport.ConnectionChanged -= OnTransportChanged;
        await _transport.DisposeAsync().ConfigureAwait(false);
    }
}
