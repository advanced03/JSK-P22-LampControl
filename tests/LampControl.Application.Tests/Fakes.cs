using LampControl.Ambilight;
using LampControl.Application;

namespace LampControl.Application.Tests;

sealed class FakeTransport : ILampTransport
{
    readonly object _lock = new();
    readonly Queue<byte[]> _replies = new();

    public List<byte[]> Written { get; } = new();
    public int ConnectCalls { get; private set; }
    public int FailNextConnects { get; set; }
    public bool BlockReads { get; set; }
    public IReadOnlyList<DiscoveredLamp> ScanResult { get; set; } = Array.Empty<DiscoveredLamp>();
    public Func<byte[], Task>? OnWrite { get; set; }

    public bool IsConnected { get; private set; }
    public string? DeviceName { get; set; } = "MELK-TEST";
    public event EventHandler<bool>? ConnectionChanged;

    public void QueueReply(byte[] reply) { lock (_lock) _replies.Enqueue(reply); }

    public void SimulateLoss()
    {
        IsConnected = false;
        ConnectionChanged?.Invoke(this, false);
    }

    public Task<IReadOnlyList<DiscoveredLamp>> ScanAsync(TimeSpan duration, CancellationToken ct) => Task.FromResult(ScanResult);

    public Task ConnectAsync(string id, CancellationToken ct)
    {
        ConnectCalls++;
        if (FailNextConnects > 0) { FailNextConnects--; throw new IOException("unreachable"); }
        IsConnected = true;
        ConnectionChanged?.Invoke(this, true);
        return Task.CompletedTask;
    }

    public Task DisconnectAsync()
    {
        if (IsConnected) { IsConnected = false; ConnectionChanged?.Invoke(this, false); }
        return Task.CompletedTask;
    }

    public async Task WriteAsync(ReadOnlyMemory<byte> frame, CancellationToken ct)
    {
        var copy = frame.ToArray();
        if (OnWrite is not null) await OnWrite(copy);
        lock (_lock) Written.Add(copy);
    }

    public async Task<byte[]> ReadAsync(CancellationToken ct)
    {
        if (BlockReads) await Task.Delay(Timeout.Infinite, ct);
        lock (_lock) return _replies.Count > 0 ? _replies.Dequeue() : Array.Empty<byte>();
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    public int Count(Func<byte[], bool> predicate) { lock (_lock) return Written.Count(predicate); }
}

/// <summary>Virtual time: delays finish immediately and advance the clock.</summary>
sealed class ManualClock : IClock
{
    long _ticks;
    public TimeSpan Now => TimeSpan.FromTicks(Interlocked.Read(ref _ticks));

    public async Task Delay(TimeSpan duration, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        Interlocked.Add(ref _ticks, duration.Ticks);
        await Task.Yield();
    }
}

sealed class ScriptedFrameSource : IFrameSource
{
    readonly Func<int, Frame> _frame;
    readonly int _limit;
    int _served;

    public ScriptedFrameSource(Func<int, Frame> frame, int limit) { _frame = frame; _limit = limit; }

    public TaskCompletionSource Exhausted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    public bool Disposed { get; private set; }
    public Exception? FailWith { get; set; }

    public async Task<Frame?> CaptureAsync(CancellationToken ct)
    {
        if (FailWith is not null) throw FailWith;
        if (_served >= _limit)
        {
            Exhausted.TrySetResult();
            await Task.Delay(Timeout.Infinite, ct);
        }
        return _frame(_served++);
    }

    public ValueTask DisposeAsync() { Disposed = true; return ValueTask.CompletedTask; }
}

static class Wait
{
    public static async Task Until(Func<bool> condition, int milliseconds = 3000)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(milliseconds);
        while (!condition())
        {
            if (DateTime.UtcNow > deadline) throw new TimeoutException("Condition not reached in time.");
            await Task.Delay(5);
        }
    }
}
