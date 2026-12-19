using LampControl.Ambilight;

namespace LampControl.Application;

public enum ConnectionState
{
    Disconnected,
    Connecting,
    Connected,
    /// <summary>The link was lost and the session keeps trying to restore it.</summary>
    Reconnecting,
}

public sealed record DiscoveredLamp(string Id, string Name, int Signal);

/// <summary>The Bluetooth link to one lamp. Implemented per platform (Windows: WinRT GATT; Android: BluetoothGatt).</summary>
public interface ILampTransport : IAsyncDisposable
{
    bool IsConnected { get; }
    string? DeviceName { get; }

    /// <summary>Raised when the link goes up (true) or is lost (false), including losses the app did not ask for.</summary>
    event EventHandler<bool>? ConnectionChanged;

    Task<IReadOnlyList<DiscoveredLamp>> ScanAsync(TimeSpan duration, CancellationToken cancellationToken);
    Task ConnectAsync(string id, CancellationToken cancellationToken);
    Task DisconnectAsync();
    Task WriteAsync(ReadOnlyMemory<byte> frame, CancellationToken cancellationToken);
    Task<byte[]> ReadAsync(CancellationToken cancellationToken);
}

/// <summary>Delivers small screen images. Null means "no new image yet". Implemented on the platform (Windows: GPU capture).</summary>
public interface IFrameSource : IAsyncDisposable
{
    Task<Frame?> CaptureAsync(CancellationToken cancellationToken);
}

/// <summary>Time and delays behind an interface so scheduling logic can be tested without waiting.</summary>
public interface IClock
{
    TimeSpan Now { get; }
    Task Delay(TimeSpan duration, CancellationToken cancellationToken);
}

public sealed class SystemClock : IClock
{
    readonly long _start = System.Diagnostics.Stopwatch.GetTimestamp();

    public TimeSpan Now => System.Diagnostics.Stopwatch.GetElapsedTime(_start);

    public Task Delay(TimeSpan duration, CancellationToken cancellationToken) => Task.Delay(duration, cancellationToken);
}
