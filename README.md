# JSK-P22 Lamp Controller

A Windows desktop app for controlling JSK-P22 / MELK Bluetooth LE lamps. Set colors and brightness, choose warm-to-cool
white color temperatures, use effects and music sync, manage the lamp clock and schedules, and sync the lamp color to
your screen with Ambilight. The resizable interface supports English, Dutch, Simplified Chinese, French, German, Spanish,
Italian, and Brazilian Portuguese; the selected language is saved locally. Windows 11 may use Mica or Acrylic window
materials.

## Requirements

- Windows 10 or 11 with Bluetooth LE
- Node.js 22.12 or newer

## Run and build

```powershell
npm install
npm start
npm test
npm run build
npm run build:installer
```

`npm run build` creates a portable Windows x64 executable in `dist/`; `npm run build:installer` creates an NSIS
installer instead, which starts faster because nothing has to be unpacked on every launch. Electron Builder embeds the
app icon; neither is digitally signed, so Windows SmartScreen may warn on first run. `npm test` needs no dependencies
and checks the Bluetooth protocol builders (including timer input bounds), the Ambilight color pipeline (black bars,
vivid-area weighting, smoothing, the dim-scene behavior, settings repair), and that every language has every
translation.

## Screenshots

<img width="989" height="718" alt="{3CC36F63-38E9-45DC-B24B-7D523B326EE6}" src="https://github.com/user-attachments/assets/a3f45ba4-8c3a-4ec5-80f5-1cb25b8fda35" />

<img width="971" height="734" alt="{942C493A-DF83-4595-9B31-7369EFE2122A}" src="https://github.com/user-attachments/assets/d4f4925d-2a89-4c77-9f69-08416ccd7cb4" />

<img width="971" height="723" alt="{44BD69E5-CA6D-4CA1-83CE-8CEDBBBE29DA}" src="https://github.com/user-attachments/assets/660574ff-abe0-4aab-8adf-e2d1832713e1" />

<img width="975" height="725" alt="{23978387-298A-45BB-A731-7D25EB0A8320}" src="https://github.com/user-attachments/assets/1c7f3424-2bcf-4d80-a1e1-9165eb9f6dbb" />

<img width="988" height="730" alt="{C25BB108-8E25-4983-BF5E-1F7CA9BE71F6}" src="https://github.com/user-attachments/assets/876d01ae-5039-46b5-9dc3-f092b859760c" />


## Ambilight

Open **Ambilight** in the sidebar, connect to the lamp with the app's shared **Connect** button, select a display, and
choose **Start sync**. The app samples the selected screen and sends a representative color to the lamp. Colors are
weighted so vivid areas influence the representative color more than neutral areas while preserving overall scene
brightness. The color-intensity boost strengthens colorful scenes while protecting near-gray colors from unwanted tints.
The preview shows the color before lamp calibration is applied.

Ambilight settings let you:

- Ignore black letterbox and pillarbox bars when working out the screen color. Subtitles or logos inside a bar do not
  defeat the detection.
- Calibrate red, green, and blue output independently; use the calibration wizard to compare test colors with the
  preview.
- Tune update rate, smoothing, color-intensity boost, and brightness to balance responsiveness and appearance.
- Smoothing averages out fast flicker (flashes, strobing, quickly changing scenes) instead of passing it on. A real scene
  change is recognized after a short confirmation time and then glides over smoothly. Higher values wait longer and glide
  slower; 0 sends the raw color.
- Brightness follows and remembers the main brightness setting by default. Turn on **Dynamic brightness** to enable
  minimum and maximum limits; the minimum defaults to 15% and cannot exceed the maximum. While dynamic brightness is on,
  Ambilight raises the lamp's hardware brightness to 100% and restores the main setting when sync stops.
- Change the language and optionally enable system-tray mode in Settings. With tray mode enabled, closing the window
  hides the app; use the tray menu to reopen it, disconnect, or quit.
- Quitting the app stops Ambilight, restores the main brightness when possible, disconnects from the lamp, and removes
  the tray icon. A short timeout prevents a stalled device from blocking shutdown.
- Only one copy of the app can run at a time; starting a second one brings the first to the front.
- Automatic reconnect keeps retrying (backing off to 30 seconds) while the lamp is out of reach. The app remembers the
  last lamp itself, so reconnecting works after a restart without showing the device picker.
- Enable **Turn on the lamp when the app launches** to connect to the remembered lamp and send its power-on command
  when the app starts.
- Connect to the lamp whose Bluetooth name starts with `MELK`. Close other apps connected to it first; the lamp
  typically accepts only one connection at a time.
- `main.js` creates the window and handles display capture; `preload.js` exposes the renderer API; `control.html` /
  `control.js` implement the main lamp-control UI; and `picker.html` / `picker.js` implement Bluetooth device
  selection. `protocol.js` builds and parses lamp commands; `ambicore.js` holds the screen-color math and settings
  migration (both are pure and unit-tested); `ambilight.js` handles capture, the sync loop and calibration.
  `i18n.js` holds all text for all pages. `fluent.css` / `fluent.js` provide styling, Windows theme handling and
  sidebar navigation.
- Electron navigation and permission grants are limited to the app's own pages; only the media and display-capture
  permissions required by Ambilight are granted. Device commands use the decoded BLE protocol, which does not
  acknowledge most writes, so a successful write is not proof that the lamp applied the requested state.
- The lamp clock command carries a weekday byte whose convention is not verified on real firmware. If scheduled timers
  fire on the wrong day, flip `CLOCK_WEEKDAY_ISO` in `protocol.js`.
- Effect names are translated from their structure (name, then colors) using each language's own word order, not by
  swapping words. To add or change a language, edit `i18n.js`; `npm test` fails if a language is missing a key, has
  different placeholders, or if two effects end up with the same translated name.

## Bluetooth protocol

The protocol was decoded from the Magic Lantern Android app. It uses service `0000fff0-0000-1000-8000-00805f9b34fb`
and characteristic `0000fff3-0000-1000-8000-00805f9b34fb`. Commands are 9 bytes, start with `7E`, end with `EF`, and
are written without response; there is no encryption or handshake. Examples: power `7E 04 04 v 00 v FF 00 EF`, color
`7E 07 05 03 R G B 10 EF`, brightness `7E 04 01 level FF FF FF 00 EF`.

Schedule timers use `7E 08 82 h m 00 mode weeks EF` (`mode`: 0 = on, 1 = off). In `weeks`, bit 7 enables the timer
and bits 0–6 represent Monday through Sunday. To read a timer, send `FF FF FF` for the time, wait about half a second,
then read the characteristic.
