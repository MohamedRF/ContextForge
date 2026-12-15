#![allow(clippy::unwrap_used, clippy::expect_used)]

#[test]
fn completions_emit_shell_scripts_without_a_repository() {
    for shell in ["bash", "zsh", "fish", "powershell"] {
        let output = std::process::Command::new(env!("CARGO_BIN_EXE_contextforge"))
            .args(["completions", shell])
            .output()
            .unwrap();
        assert!(output.status.success(), "{shell}: {:?}", output.status);
        let script = String::from_utf8(output.stdout).unwrap();
        assert!(
            script.contains("contextforge"),
            "{shell} script lacks binary name"
        );
        assert!(
            script.contains("search"),
            "{shell} script lacks subcommands"
        );
    }
}
