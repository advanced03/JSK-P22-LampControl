using LampControl.Domain;

namespace LampControl.Application;

/// <summary>
/// Sends commands one at a time, in order. While a write is in progress, a newer command on the same channel replaces an
/// unsent older one, so fast colour changes never pile up behind a slow Bluetooth link.
/// </summary>
public sealed class CommandDispatcher
{
    readonly Func<byte[], CancellationToken, Task> _write;
    readonly object _lock = new();
    readonly List<LampCommand> _pending = new();
    Task _pump = Task.CompletedTask;
    bool _running;

    public CommandDispatcher(Func<byte[], CancellationToken, Task> write) => _write = write;

    public event Action<LampCommand, Exception>? WriteFailed;

    public void Enqueue(LampCommand command)
    {
        lock (_lock)
        {
            int index = _pending.FindIndex(c => c.Channel == command.Channel);
            if (index >= 0) _pending[index] = command; else _pending.Add(command);
            if (_running) return;
            _running = true;
            _pump = Task.Run(PumpAsync);
        }
    }

    /// <summary>Drops everything that has not been sent yet.</summary>
    public void Clear()
    {
        lock (_lock) _pending.Clear();
    }

    /// <summary>Completes when the queue has been emptied.</summary>
    public Task DrainAsync()
    {
        lock (_lock) return _pump;
    }

    async Task PumpAsync()
    {
        while (true)
        {
            LampCommand next;
            lock (_lock)
            {
                if (_pending.Count == 0) { _running = false; return; }
                next = _pending[0];
                _pending.RemoveAt(0);
            }

            try
            {
                await _write(LampCodec.Encode(next), CancellationToken.None).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                WriteFailed?.Invoke(next, ex);
            }
        }
    }
}
