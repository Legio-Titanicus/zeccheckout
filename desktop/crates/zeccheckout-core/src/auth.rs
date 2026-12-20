//! Password hashing (Argon2id) and identity validation matching zeccheckout/backend/internal/auth.

use argon2::password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use rand::RngCore;
use sha2::{Digest, Sha256};

use crate::{CoreError, CoreResult};

pub fn hash_password(password: &str) -> CoreResult<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| CoreError::Internal(format!("password hash failed: {e}")))
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    let parsed = match PasswordHash::new(hash) {
        Ok(p) => p,
        Err(_) => return false,
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn random_token_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    OsRng.fill_bytes(&mut buf);
    hex::encode(buf)
}

pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn validate_email(raw: &str) -> CoreResult<String> {
    let email = raw.trim().to_ascii_lowercase();
    if email.is_empty() || email.len() > 254 {
        return Err(CoreError::Validation("invalid email address".into()));
    }
    let Some((user, domain)) = email.split_once('@') else {
        return Err(CoreError::Validation("invalid email address".into()));
    };
    if domain.contains('@') || user.is_empty() || user.len() > 64 {
        return Err(CoreError::Validation("invalid email address".into()));
    }
    if user.starts_with('.') || user.ends_with('.') || user.contains("..") {
        return Err(CoreError::Validation("invalid email address".into()));
    }
    let labels: Vec<&str> = domain.split('.').collect();
    if labels.len() < 2
        || labels
            .iter()
            .any(|l| l.is_empty() || l.starts_with('-') || l.ends_with('-'))
        || labels.last().map(|t| t.len() < 2).unwrap_or(true)
    {
        return Err(CoreError::Validation("invalid email address".into()));
    }
    Ok(email)
}

pub fn validate_name(raw: &str, label: &str) -> CoreResult<String> {
    let name = raw.trim();
    let letters = name.chars().filter(|c| c.is_alphabetic()).count();
    if letters < 2 || name.len() > 255 || name.chars().any(|c| c.is_control()) {
        return Err(CoreError::Validation(format!(
            "{label} must contain at least two letters"
        )));
    }
    Ok(name.to_string())
}

pub fn validate_password(password: &str, is_signup: bool) -> CoreResult<()> {
    let len = password.chars().count();
    if len == 0 || len > 128 || (is_signup && len < 10) {
        return Err(CoreError::Validation(
            "password must be between 10 and 128 characters".into(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn argon2_roundtrip() {
        let h = hash_password("correct-horse-battery").unwrap();
        assert!(verify_password("correct-horse-battery", &h));
        assert!(!verify_password("wrong-password", &h));
    }

    #[test]
    fn email_and_name_checks() {
        assert_eq!(validate_email(" Merchant@Example.COM ").unwrap(), "merchant@example.com");
        assert!(validate_email("not-an-email").is_err());
        assert!(validate_name("A", "name").is_err());
        assert_eq!(validate_name("Tally Shop", "business name").unwrap(), "Tally Shop");
    }
}
