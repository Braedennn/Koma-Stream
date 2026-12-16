fn main() {
    println!("cargo:rerun-if-changed=koma.rc");
    println!("cargo:rerun-if-env-changed=KOMA_ICON_RES");
    if let Ok(res) = std::env::var("KOMA_ICON_RES") {
        println!("cargo:rustc-link-arg-bin=koma={res}");
    }
}
