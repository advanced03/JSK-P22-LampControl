# Functies

Lijst van wat de app moet kunnen. De Electron-app was alleen de bron voor deze lijst; de uitvoering is opnieuw ontworpen.
Status: **Kern** = ontworpen, gebouwd en getest zonder UI. **Platform** = Bluetooth/schermcapture per besturingssysteem. **UI** = schermen.

## Verbinding
| Functie | Status |
|---|---|
| Lampen zoeken (MELK eerst, dan op signaalsterkte) | Kern (`LampSession.ScanAsync`) |
| Verbinden, verbreken, status (verbinden / verbonden / herverbinden) | Kern (`LampSession`) |
| Automatisch herstellen na verbindingsverlies, oplopende wachttijd | Kern |
| Automatisch verbinden met de laatste lamp, automatisch aanzetten | Instellingen in kern, gedrag in app |
| Opnieuw verbinden na slaapstand/vergrendelen, Bluetooth-instellingen openen | Platform/UI |
| Bluetooth-transport (Windows WinRT GATT) | Platform |

## Bediening
| Functie | Status |
|---|---|
| Aan/uit, helderheid | Kern (commando's) + UI |
| Kleurkiezer, hex-invoer | UI |
| Witmodus met kleurtemperatuur (1667-25000 K) | Kern (`ColorTemperature`) + UI |
| 241 effecten en scènes in 12 categorieën, zoeken, snelheid, effect stoppen | Kern (`EffectCatalog`, gestructureerd) + UI |
| Effectnamen in 8 talen (woordvolgorde per taal) | Resources + UI |

## Muziek
| Functie | Status |
|---|---|
| Microfoon aan/uit, 8 profielen, gevoeligheid | Kern (commando's) + UI |
| Verbergen bij modellen zonder microfoon (`MELK-OE/OB/TX`) | Kern (`LampCapabilities`) |

## Schema en klok
| Functie | Status |
|---|---|
| Twee timers (aan/uit) met tijd, weekdagen, aan/uit | Kern (`LampTimer`, `LampCodec`) |
| Timers uit de lamp lezen (3 pogingen, time-out) | Kern (`LampSession.ReadTimersAsync`) |
| Klok synchroniseren | Kern (weekdagnummering nog niet op de lamp geverifieerd) |

## Ambilight
| Functie | Status |
|---|---|
| Scherm kiezen, live voorbeeldkleur | Kern (`ColorChanged`) + UI |
| Vloeiendheid, minimale/maximale helderheid, dynamische helderheid, kleurboost, zwarte balken negeren | Kern (`AmbilightEngine`, gesimuleerd en getest) |
| Kleurkalibratie (witbalans), kalibratiewizard | Kern (kalibratie) + UI (wizard) |
| Nooit zwart, nooit geel in donkere scènes | Kern (scenario-tests) |
| Updates per seconde, alleen echte wijzigingen versturen | Kern (`ChangeGate`, `AmbilightService`) |
| GPU-schermcapture zonder FPS-verlies in games | Platform |
| HDR-correctie | Platform (capture) |
| Tray-optie | UI/Platform |

## Instellingen en app
| Functie | Status |
|---|---|
| Opslaan van instellingen, atomair, herstel bij beschadigd bestand | Kern (`JsonFileSettingsStore`) |
| Taal (8), in systeemvak houden, automatisch verbinden/aanzetten | Instellingen in kern, UI |
| Systeemvak met menu, één instantie, Mica/thema | Platform/UI |
