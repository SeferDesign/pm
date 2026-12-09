// The version `pm --version` prints: PM_VERSION when a release passes one, otherwise "dev".
fn main() {
    println!("cargo:rerun-if-env-changed=PM_VERSION");
    let version = std::env::var("PM_VERSION").ok().filter(|value| !value.is_empty()).unwrap_or_else(|| "dev".to_string());
    println!("cargo:rustc-env=PM_VERSION={version}");
}
