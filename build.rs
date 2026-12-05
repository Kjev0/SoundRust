fn main() {
    // Embeds assets/icon.ico as resource 1: Explorer shows it, and main.rs loads it for the window/taskbar.
    #[cfg(windows)]
    winresource::WindowsResource::new()
        .set_icon("assets/icon.ico")
        .compile()
        .expect("failed to embed icon");
    println!("cargo:rerun-if-changed=assets/icon.ico");
}
