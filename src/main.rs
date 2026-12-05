#![windows_subsystem = "windows"]

use tao::{
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoop},
    window::WindowBuilder,
};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use wry::WebViewBuilder;

// Toggled from the F1 panel (src/inject.js) over IPC.
static ADBLOCK: AtomicBool = AtomicBool::new(true);

// shortcut: small hand-picked host list, swap for Brave's `adblock` crate + EasyList if ads slip through
const BLOCKED_HOSTS: &[&str] = &[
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

// Replaces wry's defaults, so its --disable-features list is repeated here. The rest trades a little CPU for RAM;
// each was benchmarked (5 min SPA browsing): ~7-11% less private memory and one process fewer than without the
// last three. V8 lite mode = no optimizing JIT; low-end mode = smaller caches; GPU process folded into the browser.
#[cfg(windows)]
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,AudioServiceOutOfProcess \
    --enable-features=NetworkServiceInProcess2 --disable-breakpad --disable-gpu \
    --js-flags=\"--optimize-for-size --max-semi-space-size=1 --lite-mode\" --in-process-gpu --enable-low-end-device-mode";

fn is_blocked(url: &str) -> bool {
    ADBLOCK.load(Relaxed) && is_ad_host(url)
}

fn is_ad_host(url: &str) -> bool {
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

#[cfg(windows)]
fn install_blocker(webview: &wry::WebView) -> windows::core::Result<()> {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
            ICoreWebView2_22,
        },
        WebResourceRequestedEventHandler, take_pwstr,
    };
    use windows::core::{HSTRING, Interface, PWSTR};
    use wry::WebViewExtWindows;

    let env = webview.environment();
    let core = webview.webview();
    let core22 = core.cast::<ICoreWebView2_22>().ok();
    unsafe {
        // One filter per ad host instead of "*": every filtered request round-trips through the
        // UI thread, so filtering everything stalls audio/API loads when switching songs.
        for host in BLOCKED_HOSTS {
            let filter = HSTRING::from(format!("*://*{host}/*"));
            // The legacy filter only sees the top document; ads live in iframes, so prefer the newer API.
            match &core22 {
                Some(c) => c.AddWebResourceRequestedFilterWithRequestSourceKinds(
                    &filter,
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                )?,
                None => core.AddWebResourceRequestedFilter(&filter, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?,
            }
        }
        let mut token = 0i64;
        core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut uri = PWSTR::null();
                args.Request()?.Uri(&mut uri)?;
                if is_blocked(&take_pwstr(uri)) {
                    let resp = env.CreateWebResourceResponse(None, 403, &HSTRING::from("Blocked"), &HSTRING::new())?;
                    args.SetResponse(&resp)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
    }
    Ok(())
}

fn main() -> wry::Result<()> {
    let event_loop = EventLoop::new();
    #[allow(unused_mut)]
    let mut builder = WindowBuilder::new()
        .with_title("SoundRust")
        .with_inner_size(tao::dpi::LogicalSize::new(1280.0, 800.0));
    #[cfg(windows)]
    {
        use tao::platform::windows::{IconExtWindows, WindowBuilderExtWindows};
        // Resource 1 = assets/icon.ico, embedded by build.rs.
        let icon = || tao::window::Icon::from_resource(1, None).ok();
        builder = builder.with_window_icon(icon()).with_taskbar_icon(icon());
    }
    let window = builder.build(&event_loop).expect("failed to create window");

    // Start blank: the blocker must be attached before SoundCloud starts loading.
    #[allow(unused_mut)]
    let mut web = WebViewBuilder::new()
        .with_initialization_script(include_str!("inject.js"))
        // Only a bool flips here, so any page posting messages can't do more than toggle blocking.
        .with_ipc_handler(|req| match req.body().as_str() {
            "adblock:on" => ADBLOCK.store(true, Relaxed),
            "adblock:off" => ADBLOCK.store(false, Relaxed),
            _ => {}
        })
        // Non-Windows fallback: at least stop top-level navigations to ad hosts.
        .with_navigation_handler(|url| !is_blocked(&url));
    #[cfg(windows)]
    {
        use wry::WebViewBuilderExtWindows;
        web = web.with_additional_browser_args(BROWSER_ARGS);
    }
    let webview = web.build(&window)?;

    #[cfg(windows)]
    install_blocker(&webview).expect("failed to install ad blocker");
    webview.load_url("https://soundcloud.com")?;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        let _ = &webview;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => *control_flow = ControlFlow::Exit,
            // In the background (music still playing), let WebView2 trim its memory; restore when focused.
            #[cfg(windows)]
            Event::WindowEvent { event: WindowEvent::Focused(focused), .. } => {
                use wry::{MemoryUsageLevel, WebViewExtWindows};
                let level = if focused { MemoryUsageLevel::Normal } else { MemoryUsageLevel::Low };
                let _ = webview.set_memory_usage_level(level);
            }
            _ => {}
        }
    });
}

#[test]
fn blocks_ad_hosts_only() {
    assert!(is_blocked("https://deliveryengine.adswizz.com/vast?x=1"));
    assert!(is_blocked("https://securepubads.g.doubleclick.net/tag"));
    assert!(is_blocked("http://adswizz.com:8080/"));
    assert!(!is_blocked("https://soundcloud.com/discover"));
    assert!(!is_blocked("https://notadswizz.com/"));
    assert!(!is_blocked("https://api-v2.soundcloud.com/tracks"));
    ADBLOCK.store(false, Relaxed);
    assert!(!is_blocked("https://securepubads.g.doubleclick.net/tag"));
    ADBLOCK.store(true, Relaxed);
}
