namespace LampControl.Ambilight;

public enum PixelFormat
{
    Rgba8,
    Bgra8,
}

/// <summary>A small screen image (a few thousand pixels are enough) handed to the engine by a capture source.</summary>
public sealed class Frame
{
    readonly int _redOffset;
    readonly int _blueOffset;

    public Frame(int width, int height, PixelFormat format, byte[] data)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(width);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(height);
        ArgumentNullException.ThrowIfNull(data);
        if (data.Length < width * height * 4) throw new ArgumentException("Pixel buffer is too small.", nameof(data));

        Width = width;
        Height = height;
        Data = data;
        (_redOffset, _blueOffset) = format == PixelFormat.Rgba8 ? (0, 2) : (2, 0);
    }

    public int Width { get; }
    public int Height { get; }
    public byte[] Data { get; }

    internal byte Red(int x, int y) => Data[(y * Width + x) * 4 + _redOffset];
    internal byte Green(int x, int y) => Data[(y * Width + x) * 4 + 1];
    internal byte Blue(int x, int y) => Data[(y * Width + x) * 4 + _blueOffset];
}
