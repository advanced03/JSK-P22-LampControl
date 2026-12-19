using System.Text.Json;
using LampControl.Ambilight;

namespace LampControl.Application;

public sealed record AmbilightPreferences
{
    public AmbilightSettings Engine { get; init; } = new();
    public int UpdatesPerSecond { get; init; } = 20;
    public string? MonitorId { get; init; }
}

public sealed record AppSettings
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; init; } = CurrentSchemaVersion;

    /// <summary>BCP-47 tag such as "nl" or "pt-BR". Empty follows the system language.</summary>
    public string Language { get; init; } = "";

    public bool KeepRunningInTray { get; init; }
    public bool AutoConnect { get; init; } = true;
    public bool TurnOnWhenConnected { get; init; }
    public string? LastLampId { get; init; }

    public int Brightness { get; init; } = 100;
    public int EffectSpeed { get; init; } = 50;
    public byte ColorRed { get; init; } = 255;
    public byte ColorGreen { get; init; } = 255;
    public byte ColorBlue { get; init; } = 255;

    public AmbilightPreferences Ambilight { get; init; } = new();

    public AppSettings Validated() => this with
    {
        SchemaVersion = CurrentSchemaVersion,
        Language = Language ?? "",
        Brightness = Math.Clamp(Brightness, 0, 100),
        EffectSpeed = Math.Clamp(EffectSpeed, 0, 100),
        Ambilight = (Ambilight ?? new AmbilightPreferences()) with
        {
            Engine = (Ambilight?.Engine ?? new AmbilightSettings()).Validated(),
            UpdatesPerSecond = Math.Clamp(Ambilight?.UpdatesPerSecond ?? 20, 1, 30),
        },
    };
}

public interface ISettingsStore
{
    AppSettings Load();
    void Save(AppSettings settings);
}

/// <summary>Settings in one JSON file. Saves are atomic; an unreadable file is kept as ".corrupt" and defaults are used.</summary>
public sealed class JsonFileSettingsStore : ISettingsStore
{
    static readonly JsonSerializerOptions Options = new() { WriteIndented = true };
    readonly string _path;

    public JsonFileSettingsStore(string path) => _path = path;

    public AppSettings Load()
    {
        if (!File.Exists(_path)) return new AppSettings();
        try
        {
            var loaded = JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(_path), Options);
            return (loaded ?? new AppSettings()).Validated();
        }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException)
        {
            TryKeepCorruptCopy();
            return new AppSettings();
        }
    }

    public void Save(AppSettings settings)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(_path))!);
        var temp = _path + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(settings.Validated(), Options));
        File.Move(temp, _path, overwrite: true);
    }

    void TryKeepCorruptCopy()
    {
        try { File.Copy(_path, _path + ".corrupt", overwrite: true); }
        catch (IOException) { /* best effort */ }
    }
}
