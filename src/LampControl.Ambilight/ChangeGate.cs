using LampControl.Domain;

namespace LampControl.Ambilight;

/// <summary>Decides whether a new colour is worth a Bluetooth write: only real changes, plus a periodic refresh.</summary>
public sealed class ChangeGate
{
    readonly int _threshold;
    readonly TimeSpan _heartbeat;
    Rgb? _last;
    TimeSpan _lastSent;

    public ChangeGate(int threshold = 2, TimeSpan? heartbeat = null)
    {
        _threshold = threshold;
        _heartbeat = heartbeat ?? TimeSpan.FromSeconds(1);
    }

    public bool ShouldSend(Rgb color, TimeSpan now)
    {
        if (_last is Rgb last)
        {
            int diff = Math.Max(Math.Abs(color.R - last.R), Math.Max(Math.Abs(color.G - last.G), Math.Abs(color.B - last.B)));
            if (diff < _threshold && now - _lastSent < _heartbeat) return false;
        }
        _last = color;
        _lastSent = now;
        return true;
    }

    public void Reset() => _last = null;
}
