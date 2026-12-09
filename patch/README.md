# SoundRust patch for the SoundCloud Android app

`patch_soundcloud.py` removes the ads from the official SoundCloud app, so you keep SoundCloud's real app UI. It doesn't unlock Go+ features.

It patches the ad sources to return the app's own "no ad" result:
- SoundCloud's own audio and video ads
- AdsWizz audio ads
- Google display ads: native, interstitial and banner

The repo doesn't include any SoundCloud APK: bring your own phone build (not the `tv` build).

## Patch

Requires Java 17+, Python 3, and the jars in `../tools/`: apktool, uber-apk-signer, and APKEditor for split APKs.

```sh
java -jar tools/apktool_3.0.3.jar d -f -o android-apk/dec android-apk/soundcloud.apk
python patch/patch_soundcloud.py android-apk/dec
java -jar tools/apktool_3.0.3.jar b android-apk/dec -o android-apk/unsigned.apk
java -jar tools/uber-apk-signer-1.3.0.jar -a android-apk/unsigned.apk -o android-apk/signed \
  --ks android/app/soundrust.keystore --ksAlias soundrust --ksPass soundrust --ksKeyPass soundrust
```

## Install

Android won't install it over the Play Store version (different signature). Uninstall SoundCloud first, then install the patched APK and log in with email. Google sign-in checks the app signature and fails.
