using System.Text.RegularExpressions;

namespace LampControl.Domain;

/// <summary>What a particular lamp model can do. Some models have no built-in microphone.</summary>
public sealed partial record LampCapabilities(bool HasMicrophone)
{
    [GeneratedRegex("^MELK-(OE|OB|TX)", RegexOptions.IgnoreCase)]
    private static partial Regex NoMicrophoneModels();

    public static LampCapabilities FromName(string? deviceName) =>
        new(HasMicrophone: deviceName is null || !NoMicrophoneModels().IsMatch(deviceName));
}
