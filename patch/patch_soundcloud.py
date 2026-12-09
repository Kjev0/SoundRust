"""SoundRust patches for the official SoundCloud Android app (ads only).

Usage: python patch_soundcloud.py <apktool-decoded-dir>

Finds each patch point by its Kotlin source file name (".source") and public method names, which survive
SoundCloud's obfuscation, instead of obfuscated class names, so it keeps working across app versions. Every
patch makes an ad call return the app's own "no ad" result, the same thing it gets when an ad request fails.
It never touches the subscription tier: Go+ features stay locked. Exits non-zero if any patch point is missing.
"""
import re
import sys
from pathlib import Path

ROOT = Path(sys.argv[1])
SMALI = [p for p in ROOT.glob("smali*") if p.is_dir()]
ARGS = r"\([^)\n]*\)"  # a method's parameter list, on its own line (the regexes below run with DOTALL)
done = []


def classes_with_source(source):
    """Yields (path, text) of every top-level class compiled from `source` (e.g. "AdsRepository.kt")."""
    for d in SMALI:
        for f in d.rglob("*.smali"):
            if "$" in f.name:
                continue
            text = f.read_text(encoding="utf-8")
            if f'.source "{source}"' in text:
                yield f, text


def class_name(text):
    return re.search(r"^\.class [^\n]*?(L[^;\s]+;)", text, re.M).group(1)


def replace_body(text, method_regex, body, what):
    """Replaces the body of the first method whose `.method` line matches, keeping its signature line."""
    m = re.search(rf"^(\.method {method_regex}\n)(.*?)^\.end method", text, re.M | re.S)
    if not m:
        sys.exit(f"patch point not found: {what}")
    done.append(what)
    return text[: m.start()] + m.group(1) + f"    .locals 1\n    # SoundRust: {what}\n{body}\n" + text[m.end(2):]


def method_body(text, method_regex):
    m = re.search(rf"^\.method {method_regex}\n(.*?)^\.end method", text, re.M | re.S)
    return m.group(1) if m else ""


MAYBE = "Lio/reactivex/rxjava3/core/Maybe;"
SINGLE = "Lio/reactivex/rxjava3/core/Single;"
OBJECT = re.escape("Ljava/lang/Object;")

# 1. SoundCloud's own audio/video ads: ads() and videoAds() give "no ad" (an empty Maybe).
for path, text in classes_with_source("AdsRepository.kt"):
    if re.search(rf"^\.method public ads{ARGS}{re.escape(MAYBE)}$", text, re.M):
        for name in ("ads", "videoAds"):
            text = replace_body(text, rf"public {name}{ARGS}{re.escape(MAYBE)}",
                                f"    invoke-static {{}}, {MAYBE}->empty(){MAYBE}\n"
                                "    move-result-object v0\n    return-object v0",
                                f"{name}() returns no ad")
        path.write_text(text, encoding="utf-8")

# 2. AdsWizz ads: the two fetches inside fetchAds() return "absent", like their own error mappers do.
for path, text in classes_with_source("AdsRepository.kt"):
    fetch = method_body(text, rf"public fetchAds{ARGS}{re.escape(SINGLE)}")
    if not fetch:
        continue
    me = class_name(text)
    inner = re.findall(rf"invoke-virtual \{{p0, p1, p2\}}, {re.escape(me)}->(\w+)\(([^)\n]*)\){re.escape(SINGLE)}", fetch)
    absent = re.search(r"invoke-static \{\}, (L[^;]+;)->absent\(\)\1", text)
    if len(inner) != 2 or not absent:
        sys.exit("patch point not found: AdsWizz fetches")
    opt = absent.group(1)
    for name, params in inner:
        text = replace_body(text, rf"public final {name}\({re.escape(params)}\){re.escape(SINGLE)}",
                            f"    invoke-static {{}}, {opt}->absent(){opt}\n    move-result-object v0\n"
                            f"    invoke-static {{v0}}, {SINGLE}->just(Ljava/lang/Object;){SINGLE}\n"
                            "    move-result-object v0\n    return-object v0",
                            f"AdsWizz {name}() returns no ad")
    path.write_text(text, encoding="utf-8")

# 3. Google display ads (native/interstitial): never fetched, and fetchAndGet() returns the load-failure result.
for path, text in classes_with_source("NativeDisplayAdRepository.kt"):
    fail = re.search(r"new-instance [vp]\d+, (L[^;]+;)\n(?:[^\n]*\n){0,3}?\s*invoke-direct \{[vp]\d+, [vp]\d+\}, \1-><init>\(Ljava/lang/Throwable;\)V", text)
    if not fail:
        sys.exit("patch point not found: native ad failure type")
    err = fail.group(1)
    text = replace_body(text, rf"public fetch{ARGS}{OBJECT}",
                        "    sget-object v0, Lkotlin/Unit;->INSTANCE:Lkotlin/Unit;\n    return-object v0",
                        "native display ads are never fetched")
    text = replace_body(text, rf"public fetchAndGet{ARGS}{OBJECT}",
                        f"    new-instance v0, {err}\n    new-instance p0, Ljava/lang/Exception;\n"
                        "    const-string p1, \"blocked by SoundRust\"\n"
                        "    invoke-direct {p0, p1}, Ljava/lang/Exception;-><init>(Ljava/lang/String;)V\n"
                        f"    invoke-direct {{v0, p0}}, {err}-><init>(Ljava/lang/Throwable;)V\n    return-object v0",
                        "native display ad fetchAndGet() fails")
    path.write_text(text, encoding="utf-8")

# 4. Custom native display ads: fetchAndGet() returns the app's own "missing format" failure.
missing = None
for d in SMALI:
    for f in d.rglob("*.smali"):
        t = f.read_text(encoding="utf-8")
        if 'const-string v0, "MissingFormatId"' in t and ".field public static final INSTANCE" in t:
            missing = class_name(t)
if not missing:
    sys.exit("patch point not found: MissingFormatId")
for path, text in classes_with_source("CustomNativeDisplayAdRepository.kt"):
    text = replace_body(text, rf"public fetchAndGet{ARGS}{OBJECT}",
                        f"    sget-object v0, {missing}->INSTANCE:{missing}\n    return-object v0",
                        "custom native display ad fetchAndGet() fails")
    path.write_text(text, encoding="utf-8")

# 5. Banner ads (and the upsell banner shown in their place): the banner view stays hidden.
for path, text in classes_with_source("BannerAdViewImpl.kt"):
    text = replace_body(text, rf"public final render{ARGS}V",
                        "    const/16 v0, 0x8\n    invoke-virtual {p0, v0}, Landroid/view/View;->setVisibility(I)V\n    return-void",
                        "banner ad view stays hidden")
    path.write_text(text, encoding="utf-8")

expected = 8
for d in done:
    print("patched:", d)
if len(done) != expected:
    sys.exit(f"expected {expected} patches, applied {len(done)}")
