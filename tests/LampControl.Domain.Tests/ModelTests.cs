using LampControl.Domain;
using Xunit;

namespace LampControl.Domain.Tests;

public class ModelTests
{
    [Fact]
    public void Level_Rejects_Out_Of_Range() => Assert.Throws<ArgumentOutOfRangeException>(() => new Level(101));

    [Fact]
    public void Level_Clamp_Handles_Garbage()
    {
        Assert.Equal(0, Level.Clamp(double.NaN).Value);
        Assert.Equal(100, Level.Clamp(1e9).Value);
        Assert.Equal(0, Level.Clamp(-5).Value);
    }

    [Fact]
    public void Rgb_From_Rounds_And_Clamps() =>
        Assert.Equal(new Rgb(0, 255, 13), Rgb.From(-4, 999, 12.6));

    [Fact]
    public void EffectCatalog_Has_The_Expected_Shape()
    {
        Assert.Equal(12, EffectCatalog.Groups.Count);
        Assert.Equal(241, EffectCatalog.All.Count());
        Assert.All(EffectCatalog.Groups.Last().Effects, e => Assert.Equal(EffectKind.Scene, e.Kind));
        Assert.All(EffectCatalog.Groups.Take(11).SelectMany(g => g.Effects), e => Assert.Equal(EffectKind.Mode, e.Kind));
        Assert.Equal(EffectCatalog.All.Count(), EffectCatalog.All.Select(e => (e.Kind, e.Id)).Distinct().Count());
        Assert.All(EffectCatalog.All, e => Assert.Matches("^[a-z0-9_]+$", e.Family));
    }

    [Fact]
    public void EffectCatalog_Find_Works() =>
        Assert.Equal("auto_play", EffectCatalog.Find(EffectKind.Mode, 0)!.Family);

    [Fact]
    public void ColorTemperature_Matches_Blackbody_Reference()
    {
        AssertClose(new Rgb(255, 173, 89), ColorTemperature.ToRgb(2700));
        AssertClose(new Rgb(255, 211, 165), ColorTemperature.ToRgb(4000));
        AssertClose(new Rgb(255, 249, 254), ColorTemperature.ToRgb(6500));
        AssertClose(new Rgb(205, 217, 255), ColorTemperature.ToRgb(10000));
        Assert.Equal(ColorTemperature.ToRgb(ColorTemperature.MinKelvin), ColorTemperature.ToRgb(100));
    }

    [Fact]
    public void Weekdays_Map_From_DayOfWeek()
    {
        Assert.Equal(Weekdays.Monday, DayOfWeek.Monday.ToWeekdays());
        Assert.Equal(Weekdays.Sunday, DayOfWeek.Sunday.ToWeekdays());
        Assert.Equal(Weekdays.All, Enum.GetValues<DayOfWeek>().Select(d => d.ToWeekdays()).Aggregate((a, b) => a | b));
    }

    static void AssertClose(Rgb expected, Rgb actual)
    {
        Assert.InRange(actual.R, expected.R - 1, expected.R + 1);
        Assert.InRange(actual.G, expected.G - 1, expected.G + 1);
        Assert.InRange(actual.B, expected.B - 1, expected.B + 1);
    }
}
