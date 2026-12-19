namespace LampControl.Ambilight;

internal readonly record struct Bounds(int Top, int Bottom, int Left, int Right);

/// <summary>Finds black bars. A new result is only adopted after it has been seen for a while, so a dark scene
/// cannot make the picture area jump around.</summary>
internal sealed class Letterbox
{
    const byte BarLevel = 10;
    const int ConfirmFrames = 12;

    Bounds? _bounds;
    Bounds? _candidate;
    int _count;

    public Bounds? Update(Frame frame, bool enabled)
    {
        if (!enabled)
        {
            _bounds = _candidate = null;
            _count = 0;
            return null;
        }

        var found = Detect(frame);
        if (EqualityComparer<Bounds?>.Default.Equals(found, _candidate)) _count++;
        else { _candidate = found; _count = 1; }

        if (_count >= ConfirmFrames) _bounds = _candidate;
        return _bounds;
    }

    static Bounds? Detect(Frame frame)
    {
        int w = frame.Width, h = frame.Height;
        var rows = new int[h];
        var cols = new int[w];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
                if (Math.Max(frame.Red(x, y), Math.Max(frame.Green(x, y), frame.Blue(x, y))) > BarLevel)
                {
                    rows[y]++;
                    cols[x]++;
                }

        double rowMin = Math.Max(2, w * 0.04), colMin = Math.Max(2, h * 0.04);
        int top = -1, bottom = -1, left = -1, right = -1;
        for (int y = 0; y < h; y++)
            if (rows[y] > rowMin) { if (top < 0) top = y; bottom = y; }
        for (int x = 0; x < w; x++)
            if (cols[x] > colMin) { if (left < 0) left = x; right = x; }

        if (top < 0 || left < 0) return null;
        if (right - left + 1 < w * 0.5 || bottom - top + 1 < h * 0.5) return null;
        return new Bounds(top, bottom, left, right);
    }
}
