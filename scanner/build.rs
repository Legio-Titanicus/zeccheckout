fn main() -> Result<(), Box<dyn std::error::Error>> {
    // SAFETY: build scripts are single-threaded at this point.
    unsafe { std::env::set_var("PROTOC", protoc_bin_vendored::protoc_bin_path()?) };
    println!("cargo:rerun-if-changed=../proto/scanner.proto");
    tonic_prost_build::configure().build_client(true).compile_protos(&["../proto/scanner.proto"], &["../proto"])?;
    Ok(())
}
