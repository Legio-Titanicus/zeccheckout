//! View-only UFVK validation (refuses spending keys & seed phrases) and local fingerprint derivation.

use sha2::{Digest, Sha256};

use crate::{CoreError, CoreResult};

pub fn expected_ufvk_prefix(network: &str) -> &'static str {
    if network.eq_ignore_ascii_case("mainnet") {
        "uview1"
    } else {
        "uviewtest1"
    }
}

/// Validates a Unified Full Viewing Key string without logging or storing spending secrets.
/// Explicitly rejects seed phrases and spending keys.
pub fn validate_ufvk(raw: &str, network: &str) -> CoreResult<String> {
    let key = raw.trim();
    if key.is_empty() {
        return Err(CoreError::Validation("UFVK is required".into()));
    }
    let words: Vec<&str> = key.split_whitespace().collect();
    if words.len() >= 12 {
        return Err(CoreError::Validation(
            "Seed phrases are strictly refused. Paste only a Unified Full Viewing Key (UFVK)."
                .into(),
        ));
    }
    if key.contains(char::is_whitespace) {
        return Err(CoreError::Validation(
            "UFVK must be a single continuous string without spaces".into(),
        ));
    }
    let lower = key.to_ascii_lowercase();
    if lower.starts_with("secret-extended-key")
        || lower.starts_with("zxviews")
        || lower.starts_with("xprv")
        || lower.starts_with("zsk")
    {
        return Err(CoreError::Validation(
            "Spending keys are strictly refused. Only view-only UFVKs are accepted.".into(),
        ));
    }
    let prefix = expected_ufvk_prefix(network);
    if !key.starts_with(prefix) {
        return Err(CoreError::Validation(
            "Invalid Unified Full Viewing Key format or prefix.".into(),
        ));
    }
    if key.len() < prefix.len() + 64 || key.len() > 4096 {
        return Err(CoreError::Validation(
            "UFVK length is outside the valid range.".into(),
        ));
    }
    // Bech32m charset check after the separator '1' (excluding b, i, o)
    let data = &key[prefix.len()..];
    const BECH32: &str = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    if !data.chars().all(|c| BECH32.contains(c)) {
        return Err(CoreError::Validation(
            "Unified Full Viewing Key contains invalid characters.".into(),
        ));
    }
    Ok(key.to_string())
}

/// Returns a non-sensitive 12-hex fingerprint so the UI can display which key is connected
/// without ever returning or exposing the UFVK itself.
pub fn ufvk_fingerprint(ufvk: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"zeccheckout-ufvk-fp:");
    hasher.update(ufvk.trim().as_bytes());
    let digest = hasher.finalize();
    hex::encode(&digest[..6])
}

/// Derives a clearly labeled local-mode placeholder receiving address for offline invoice previews.
/// Real diversified unified addresses are issued by the Rust `wallet-scanner` gRPC service.
pub fn local_preview_address(network: &str, reference: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"zeccheckout-local-preview:");
    hasher.update(network.as_bytes());
    hasher.update(b":");
    hasher.update(reference.as_bytes());
    let hash = hex::encode(hasher.finalize());
    let prefix = if network.eq_ignore_ascii_case("mainnet") {
        "u1localpreview"
    } else {
        "utest1localpreview"
    };
    format!("{prefix}{}", &hash[..40])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_testnet_ufvk() -> String {
        format!("uviewtest1{}", "qpzry9x8gf2tvdw0s3jn54khce6mua7l".repeat(4))
    }

    #[test]
    fn accepts_valid_testnet_ufvk() {
        let k = valid_testnet_ufvk();
        assert_eq!(validate_ufvk(&k, "testnet").unwrap(), k);
        assert_eq!(ufvk_fingerprint(&k).len(), 12);
    }

    #[test]
    fn refuses_seed_phrase_and_spending_key() {
        let seed = "abandon ".repeat(24);
        assert!(validate_ufvk(&seed, "testnet")
            .unwrap_err()
            .to_string()
            .contains("Seed phrases"));
        assert!(validate_ufvk("secret-extended-key-test1abc", "testnet")
            .unwrap_err()
            .to_string()
            .contains("Spending keys"));
    }

    #[test]
    fn rejects_wrong_network_prefix() {
        let k = format!("uview1{}", "qpzry9x8gf2tvdw0s3jn54khce6mua7l".repeat(4));
        assert!(validate_ufvk(&k, "testnet").is_err());
    }
}
