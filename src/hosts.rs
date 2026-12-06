// Ad/tracker hosts, shared by the Windows build (src/main.rs) and the Linux build (linux/src/main.rs).

// shortcut: small hand-picked host list, swap for Brave's `adblock` crate + EasyList if ads slip through
pub const BLOCKED_HOSTS: &[&str] = &[
    "adswizz.com",
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
    "googletagservices.com",
    "googletagmanager.com",
    "google-analytics.com",
    "adservice.google.com",
    "amazon-adsystem.com",
    "scorecardresearch.com",
    "quantserve.com",
    "quantcount.com",
    "moatads.com",
    "adnxs.com",
    "criteo.com",
    "criteo.net",
    "pubmatic.com",
    "rubiconproject.com",
    "casalemedia.com",
    "openx.net",
    "taboola.com",
    "outbrain.com",
    "adsrvr.org",
    "smartadserver.com",
    "teads.tv",
    "imasdk.googleapis.com",
    "facebook.net",
    "hotjar.com",
    "nr-data.net",
    "promoted.soundcloud.com",
    "aditude.io",
    "adtrafficquality.google",
    "crwdcntrl.net",
    "appsflyersdk.com",
    "analytics.tiktok.com",
    "htlbid.com",
    "script.ac",
];

#[allow(dead_code)] // the Linux build blocks through a WebKit content filter instead
pub fn is_ad_host(url: &str) -> bool {
    let host = url
        .split_once("://")
        .map_or("", |(_, rest)| rest)
        .split(['/', '?', '#', ':'])
        .next()
        .unwrap_or("");
    BLOCKED_HOSTS
        .iter()
        .any(|d| host == *d || host.strip_suffix(d).is_some_and(|h| h.ends_with('.')))
}
