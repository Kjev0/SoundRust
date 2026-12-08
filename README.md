# SoundRust

The evil version of SoundCloud: the real SoundCloud website in a small Rust desktop app, minus the ads and upsells.

## How to use

1. Download SoundRust for your system from [Releases](../../releases).
2. Open it. SoundCloud loads, without ads.
3. Log in to SoundCloud as usual. You stay logged in next time.
4. Press **F1** to open the settings. Press F1 again to close them.
5. Drag **Volume boost** or **Bass boost** to the right to make the music louder or add more bass.

## Features

- **Ad blocker**: blocks ad and tracker hosts (DoubleClick, AdsWizz, Google Analytics and more).
- **No promos**: hides Go+, Artist Pro, Artist Tools and other upsell banners.
- **Settings panel**: press **F1** in the app.
  - Ad blocker on/off (press F5 afterwards).
  - Promo hiding on/off.
  - Play color: recolors the waveform and progress bar.
  - Volume boost and bass boost, 100-600%.
- **Low memory**: Windows runs WebView2 with flags benchmarked for lower RAM use, and trims memory while the window is in the background.

## Download

Get `soundrust-windows-x86_64.exe` or `soundrust-linux-x86_64` from [Releases](../../releases).

- **Windows 10/11**: run the `.exe`. It uses Microsoft Edge WebView2, which is built into Windows. Your login is kept in `soundrust.exe.WebView2` next to the exe.
- **Linux (x86_64)**: needs WebKitGTK 4.1 (`sudo apt install libwebkit2gtk-4.1-0` on Debian/Ubuntu). Run `chmod +x soundrust-linux-x86_64`, then start it. Your login is kept in `~/.local/share/soundrust`. To add it to your app menu, see [linux/README.md](linux/README.md).

## Build from source

Windows:

```sh
cargo build --release
```

Linux: see [linux/README.md](linux/README.md).

## Layout

| Path | What |
|---|---|
| `src/main.rs` | Windows app (wry + WebView2), ad blocking, memory flags |
| `src/inject.js` | Page script for both versions: F1 panel, promo hiding, play color, booster |
| `src/hosts.rs` | Ad host list for both versions |
| `linux/` | Linux app (wry + WebKitGTK) |

Notes: volume above 100% can distort loud tracks. SoundRust is not affiliated with SoundCloud.
