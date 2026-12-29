//! Gives the Windows app its icon and its name in the task manager.

fn main() {
    println!("cargo:rerun-if-changed=resources");
    #[cfg(windows)]
    {
        let mut resource = winresource::WindowsResource::new();
        resource
            .set_icon("resources/icon.ico")
            .set("ProductName", "Easel Phoenix")
            .set("FileDescription", "Easel Phoenix");
        resource.compile().expect("couldn't embed the icon");
    }
}
