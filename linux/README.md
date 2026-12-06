# SoundRust for Linux

The Linux build of SoundRust, on WebKitGTK. It has the same F1 panel, promo hiding, play color, ad blocker and volume/bass booster as the Windows build. It shares `../src/inject.js` and `../src/hosts.rs` with that build, so clone the whole repo.

## Build

Debian/Ubuntu (other distros: install the WebKitGTK 4.1 and GTK 3 dev packages):

```sh
sudo apt install build-essential libwebkit2gtk-4.1-dev
cd linux
cargo build --release
```

## Install for your user

```sh
install -Dm755 target/release/soundrust ~/.local/bin/soundrust
install -Dm644 assets/soundrust.png ~/.local/share/icons/hicolor/256x256/apps/soundrust.png
install -Dm644 soundrust.desktop ~/.local/share/applications/soundrust.desktop
```

Your login and settings are kept in `~/.local/share/soundrust`.

Each push that touches the Linux build runs the **Linux build** GitHub Action. It uploads a ready-made `soundrust-linux` binary as a workflow artifact.
