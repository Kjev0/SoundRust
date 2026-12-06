//! SoundRust for Linux (WebKitGTK). Shares the page script (../src/inject.js: F1 panel, promo hiding,
//! play color, volume/bass booster) and the ad host list (../src/hosts.rs) with the Windows build.
use std::{
    cell::{Cell, RefCell},
    ffi::CString,
    path::{Path, PathBuf},
    ptr,
};

use gtk::glib::{self, translate::ToGlibPtr};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    platform::unix::{EventLoopBuilderExtUnix, WindowExtUnix},
    window::{Icon, WindowBuilder},
};
use webkit2gtk::{CacheModel, UserContentManager, UserContentManagerExt, WebContextExt, WebViewExt};
use webkit2gtk_sys as ffi;
use wry::{WebContext, WebViewBuilder, WebViewBuilderExtUnix, WebViewExtUnix};

#[path = "../../src/hosts.rs"]
mod hosts;

const FILTER_ID: &str = "soundrust-ads";

thread_local! {
    // GTK main thread only: lets the F1 panel's ad blocker toggle add/remove the compiled filter.
    static ADS: RefCell<Option<(UserContentManager, *mut ffi::WebKitUserContentFilter)>> = const { RefCell::new(None) };
}

/// WebKit content blocker rules (Safari format): block every request to a listed host or its subdomains,
/// including iframes and media, inside WebKit itself.
fn content_rules() -> String {
    let rules: Vec<String> = hosts::BLOCKED_HOSTS
        .iter()
        .map(|h| {
            format!(
                r#"{{"trigger":{{"url-filter":"^[^:]+://+([^:/]+\\.)?{}[:/]"}},"action":{{"type":"block"}}}}"#,
                h.replace('.', r"\\.")
            )
        })
        .collect();
    format!("[{}]", rules.join(","))
}

/// Compiles the rules into a content filter stored under `dir`. WebKit only offers an async API, so this
/// spins the GLib main loop until it finishes (before the event loop starts).
fn compile_filter(dir: &Path) -> Option<*mut ffi::WebKitUserContentFilter> {
    type Out = Cell<Option<*mut ffi::WebKitUserContentFilter>>;
    unsafe extern "C" fn saved(
        store: *mut glib::gobject_ffi::GObject,
        res: *mut gtk::gio::ffi::GAsyncResult,
        out: glib::ffi::gpointer,
    ) {
        unsafe {
            let filter = ffi::webkit_user_content_filter_store_save_finish(store.cast(), res, ptr::null_mut());
            (*(out as *const Out)).set(Some(filter));
        }
    }
    let path = CString::new(dir.to_str()?).ok()?;
    let id = CString::new(FILTER_ID).unwrap();
    let rules = glib::Bytes::from_owned(content_rules());
    let out: Out = Cell::new(None);
    unsafe {
        let store = ffi::webkit_user_content_filter_store_new(path.as_ptr());
        ffi::webkit_user_content_filter_store_save(
            store,
            id.as_ptr(),
            ToGlibPtr::<*mut glib::ffi::GBytes>::to_glib_none(&rules).0,
            ptr::null_mut(),
            Some(saved),
            &out as *const Out as glib::ffi::gpointer,
        );
        let context = glib::MainContext::default();
        while out.get().is_none() {
            context.iteration(true);
        }
        glib::gobject_ffi::g_object_unref(store.cast());
    }
    out.get().filter(|f| !f.is_null())
}

/// Filters apply to new loads, which is why the F1 panel says to reload.
fn set_adblock(on: bool) {
    ADS.with_borrow(|ads| {
        let Some((manager, filter)) = ads else { return };
        manager.remove_filter_by_id(FILTER_ID);
        if on {
            let manager = ToGlibPtr::<*mut ffi::WebKitUserContentManager>::to_glib_none(manager).0;
            unsafe { ffi::webkit_user_content_manager_add_filter(manager, *filter) };
        }
    });
}

fn data_dir() -> PathBuf {
    let base = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).unwrap_or_else(|| {
        PathBuf::from(std::env::var_os("HOME").expect("HOME is not set")).join(".local/share")
    });
    base.join("soundrust")
}

fn main() -> wry::Result<()> {
    let mut builder = EventLoopBuilder::new();
    builder.with_app_id("soundrust"); // matches soundrust.desktop, so docks/taskbars show its icon
    let event_loop = builder.build();
    let icon = Icon::from_rgba(include_bytes!("../assets/icon-64.rgba").to_vec(), 64, 64).ok();
    let window = WindowBuilder::new()
        .with_title("SoundRust")
        .with_inner_size(LogicalSize::new(1280.0, 800.0))
        .with_window_icon(icon)
        .build(&event_loop)
        .expect("failed to create window");

    let data = data_dir();
    // With a data directory wry makes WebKit keep cookies on disk, so the SoundCloud login survives restarts.
    let mut context = WebContext::new(Some(data.clone()));
    let webview = WebViewBuilder::new_with_web_context(&mut context)
        // false = subframes too: logged in, SoundCloud renders pages in a same-origin iframe.
        .with_initialization_script_for_main_only(include_str!("../../src/inject.js"), false)
        // WebKitGTK has no reload key of its own; the F1 panel says to press F5.
        .with_initialization_script_for_main_only(
            "addEventListener('keydown', (e) => { if (e.key === 'F5') { e.preventDefault(); try { top.location.reload(); } catch {} } }, true);",
            false,
        )
        // Only a filter toggles here, so a page posting messages can't do more than switch blocking.
        .with_ipc_handler(|req| match req.body().as_str() {
            "adblock:on" => set_adblock(true),
            "adblock:off" => set_adblock(false),
            _ => {}
        })
        // build_gtk instead of build: works on Wayland as well as X11.
        .build_gtk(window.default_vbox().expect("window has no GTK vbox"))?;

    let web = webview.webview();
    // Smaller in-memory caches than WebKit's default (WebBrowser) to keep RAM down.
    if let Some(ctx) = web.context() {
        ctx.set_cache_model(CacheModel::DocumentBrowser);
    }
    // Compile the filter before SoundCloud loads, so the first page load is already filtered.
    match (web.user_content_manager(), compile_filter(&data.join("content-filters"))) {
        (Some(manager), Some(filter)) => {
            ADS.set(Some((manager, filter)));
            set_adblock(true);
        }
        _ => eprintln!("soundrust: ad blocker unavailable, content filter failed to compile"),
    }
    webview.load_url("https://soundcloud.com")?;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        let _ = &webview;
        if let Event::WindowEvent { event: WindowEvent::CloseRequested, .. } = event {
            *control_flow = ControlFlow::Exit;
        }
    });
}

#[test]
fn rules_cover_every_host() {
    let rules = content_rules();
    assert_eq!(rules.matches(r#""block""#).count(), hosts::BLOCKED_HOSTS.len());
    assert!(rules.contains(r#""^[^:]+://+([^:/]+\\.)?adswizz\\.com[:/]""#));
    assert!(hosts::is_ad_host("https://securepubads.g.doubleclick.net/tag"));
}
