# LampControl

Native besturing voor JSK-P22 / MELK-lampen (Bluetooth LE) met Ambilight. Opnieuw opgezet vanaf nul in C# / .NET 11.

## Starten

Vereist de **.NET 11 SDK**. Het doelplatform staat op één plek in `Directory.Build.props`.

```
dotnet test                                  # alle tests (Domain, Ambilight, Application)
dotnet test -p:LampTargetFramework=net10.0   # controle op een oudere SDK
```

Open de map in VS Code (aanbevolen: C# Dev Kit). De UI-laag (WinUI 3) volgt; zie `docs/ARCHITECTURE.md`.

## Inhoud

| Map | Wat |
|---|---|
| `src/LampControl.Domain` | commando's, codec, effecten, timers, kleurtemperatuur |
| `src/LampControl.Ambilight` | scherm -> kleur (OKLab-pijplijn) |
| `src/LampControl.Application` | sessie met herverbinden, wachtrij, Ambilight-service, instellingen |
| `tests/` | xUnit-tests (o.a. gedragsscenario's voor Ambilight) |
| `tools/ambilight-sim` | Python-referentiemodel van de Ambilight-pijplijn (`python scenarios.py`) |
| `docs/` | `FEATURES.md` (functielijst), `ARCHITECTURE.md` |
