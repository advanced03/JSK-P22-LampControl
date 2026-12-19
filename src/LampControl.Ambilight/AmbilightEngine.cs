using LampControl.Domain;

namespace LampControl.Ambilight;

/// <summary>
/// The whole screen-to-lamp pipeline, free of any platform code: letterbox detection, scene analysis, smoothing and the lamp
/// output model. A capture source feeds frames; the caller decides what to do with the colour (see <see cref="ChangeGate"/>).
/// </summary>
public sealed class AmbilightEngine
{
    readonly Letterbox _letterbox = new();
    readonly Smoother _smoother = new();

    public AmbilightSettings Settings { get; set; } = new();

    public Rgb Step(Frame frame, TimeSpan elapsed)
    {
        ArgumentNullException.ThrowIfNull(frame);
        var settings = Settings.Validated();
        var bounds = _letterbox.Update(frame, settings.IgnoreLetterbox);
        var target = SceneAnalyzer.Analyze(frame, bounds);
        var smoothed = _smoother.Step(target, elapsed.TotalSeconds, settings.Smoothness);
        return LampOutputModel.Map(smoothed, settings);
    }

    public void Reset() => _smoother.Reset();
}
