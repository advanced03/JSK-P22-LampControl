# Architectuur

## Platform

.NET 11 (STS; ondersteuning tot 14 november 2028, net als .NET 10 LTS). Het doelframework staat centraal in `Directory.Build.props`.

## Lagen

```
LampControl.Domain        waarden, commando's, codec, effecten, timers, kleurtemperatuur     (geen afhankelijkheden)
LampControl.Ambilight     scherm -> kleur: analyse, vloeiendheid, uitvoermodel             (alleen Domain)
LampControl.Application   sessie, opdrachtwachtrij, Ambilight-service, instellingen          (Domain + Ambilight)
   ^  interfaces: ILampTransport, IFrameSource, IClock
LampControl.Windows       (volgt) WinUI 3: MVVM, WinRT-Bluetooth, GPU-capture, tray, resources
LampControl.Android       (later) Kotlin + Compose
```

Regel: afhankelijkheden wijzen alleen naar beneden. Alles wat geen scherm of besturingssysteem nodig heeft staat in de drie onderste lagen
en draait in tests met nepcomponenten (`FakeTransport`, `ManualClock`, `ScriptedFrameSource`), dus zonder Bluetooth of monitor.

## Ontwerpkeuzes

- **Commando's zijn typen, geen bytes.** Een `LampCommand` kent zijn eigen *kanaal*. Nieuwere commando's op hetzelfde kanaal vervangen onverzonden oudere
  (`CommandDispatcher`), zodat snelle kleurwijzigingen niet achter een trage Bluetooth-verbinding oplopen. Alleen `LampCodec` kent de bytes.
- **Ongeldige waarden kunnen niet bestaan.** `Level` (0-100), `LampTimer` zonder dagen wordt als "niet ingesteld" geschreven.
- **Effecten zijn data.** Elk effect heeft een taalneutrale `Family` en gestructureerde kleuren; namen komen uit resources, zodat elke taal
  zijn eigen woordvolgorde kan hebben.
- **Ambilight is opnieuw ontworpen**, niet overgenomen:
  - alle middeling en smoothing in OKLab (gelijke stap = gelijk zichtbaar verschil);
  - twee modi in de smoother: *kalm* (sterke smoothing, ruis genegeerd) en *volgen* (korte tijdconstante na een bevestigde scènewissel);
  - uitvoermodel met een onder- en bovengrens voor de pieklevel: te lage uitvoer maakt de lamp geel, dus donkere kleuren worden
    **opgeschaald** (tint en verzadiging blijven) in plaats van met wit gemengd;
  - kalibratie als witbalans in lineair licht;
  - `ChangeGate` stuurt alleen echte wijzigingen plus een hartslag.
- **Referentiemodel.** `tools/ambilight-sim` bevat een Python-model van dezelfde pijplijn met 20 gedragsscenario's (zwart scherm, donker scherm met wit paneel,
  flikkering, scènewissel, glitchframe, enz.). Het C#-ontwerp is daaruit afgeleid en `EngineScenarioTests` spiegelt die scenario's.
- **Tijd is een afhankelijkheid** (`IClock`), dus verbinding herstellen en de capture-lus testen zonder te wachten.

## Wat nog moet (in volgorde)

1. `LampControl.Windows`: WinUI 3-app met MVVM (CommunityToolkit.Mvvm), `NavigationView`, resw-vertalingen, WinRT-`ILampTransport`.
2. GPU-schermcapture (`IFrameSource`) met verkleining op de GPU, `MinUpdateInterval`, HDR-tonemapping.
3. Kalibratiewizard, tray, één instantie, slaapstand/vergrendelen.
4. Android.

## Niet geverifieerd op de lamp

- Weekdagnummering van de klok (`WeekdayNumbering`).
- De Ambilight-constanten zijn afgesteld in simulatie; fijnafstelling met echte beelden en de lamp is nog nodig.
- Of de lamp onder ~15 % pieklevel inderdaad geel wordt, is overgenomen uit eerdere metingen van de gebruiker.
