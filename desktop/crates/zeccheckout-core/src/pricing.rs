//! Exact integer/decimal fiat <-> ZEC pricing without floating point (matches backend/internal/pricing).

use crate::{CoreError, CoreResult};

pub const ZATOSHI_PER_ZEC: i128 = 100_000_000;
pub const MAX_ZATOSHI: i128 = 21_000_000 * ZATOSHI_PER_ZEC;

/// Parses a non-negative decimal string with up to `scale` fractional digits into scaled integer units.
pub fn parse_scaled(s: &str, scale: u32) -> CoreResult<i128> {
    let trimmed = s.trim().replace(',', ".");
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return Err(CoreError::Validation(format!("invalid decimal amount: {s}")));
    }
    let (whole, frac) = match trimmed.split_once('.') {
        Some((w, f)) => {
            if f.contains('.') {
                return Err(CoreError::Validation(format!("invalid decimal amount: {s}")));
            }
            (w, f)
        }
        None => (trimmed.as_str(), ""),
    };
    if whole.is_empty() && frac.is_empty() {
        return Err(CoreError::Validation(format!("invalid decimal amount: {s}")));
    }
    if frac.len() > scale as usize {
        return Err(CoreError::Validation(format!(
            "amount {s} exceeds {scale} decimal places"
        )));
    }
    if !whole.bytes().all(|b| b.is_ascii_digit()) || !frac.bytes().all(|b| b.is_ascii_digit()) {
        return Err(CoreError::Validation(format!("invalid decimal amount: {s}")));
    }
    let mult = 10_i128.pow(scale);
    let w: i128 = if whole.is_empty() {
        0
    } else {
        whole
            .parse()
            .map_err(|_| CoreError::Validation(format!("amount too large: {s}")))?
    };
    let padded = format!("{frac:0<width$}", width = scale as usize);
    let f: i128 = if padded.is_empty() {
        0
    } else {
        padded
            .parse()
            .map_err(|_| CoreError::Validation(format!("invalid fraction: {s}")))?
    };
    w.checked_mul(mult)
        .and_then(|v| v.checked_add(f))
        .ok_or_else(|| CoreError::Validation(format!("amount overflow: {s}")))
}

/// Formats scaled integer units back to a fixed-precision decimal string.
pub fn format_scaled(value: i128, scale: u32) -> String {
    let neg = value < 0;
    let abs = value.unsigned_abs();
    let mult = 10_u128.pow(scale);
    let whole = abs / mult;
    let frac = abs % mult;
    let sign = if neg { "-" } else { "" };
    if scale == 0 {
        format!("{sign}{whole}")
    } else {
        format!("{sign}{whole}.{frac:0>width$}", width = scale as usize)
    }
}

/// Formats zatoshi as a ZEC decimal without trailing zeros.
pub fn format_zec(zatoshi: i64) -> String {
    if zatoshi <= 0 {
        return "0".into();
    }
    let whole = zatoshi / (ZATOSHI_PER_ZEC as i64);
    let frac = zatoshi % (ZATOSHI_PER_ZEC as i64);
    if frac == 0 {
        return whole.to_string();
    }
    let f = format!("{frac:08}");
    let trimmed = f.trim_end_matches('0');
    format!("{whole}.{trimmed}")
}

/// Converts a fiat amount (e.g. "2500.00") at `rate_fiat_per_zec` (e.g. "22500")
/// into integer zatoshi, rounding UP so rounding never undercharges the merchant.
pub fn fiat_to_zatoshi_ceil(total_fiat: &str, rate_fiat_per_zec: &str) -> CoreResult<i64> {
    // Use 8 decimal scale for both operands so high-precision rates work cleanly.
    let total = parse_scaled(total_fiat, 8)?;
    let rate = parse_scaled(rate_fiat_per_zec, 8)?;
    if total <= 0 || rate <= 0 {
        return Err(CoreError::Validation(
            "amount and exchange rate must be positive".into(),
        ));
    }
    // zatoshi = ceil(total * 10^8 / rate)
    let numerator = total
        .checked_mul(ZATOSHI_PER_ZEC)
        .ok_or_else(|| CoreError::Validation("amount overflow".into()))?;
    let mut z = numerator / rate;
    if numerator % rate != 0 {
        z += 1;
    }
    if z <= 0 {
        return Err(CoreError::Validation("amount is too small".into()));
    }
    if z > MAX_ZATOSHI {
        return Err(CoreError::Validation("amount exceeds 21,000,000 ZEC".into()));
    }
    Ok(z as i64)
}

/// Validates a positive fiat price with up to 2 decimal places and returns normalized "123.45".
pub fn normalize_fiat_price(s: &str) -> CoreResult<String> {
    let minor = parse_scaled(s, 2)?;
    if minor <= 0 {
        return Err(CoreError::Validation("price must be greater than zero".into()));
    }
    Ok(format_scaled(minor, 2))
}

/// Multiplies a 2-decimal fiat price string by quantity using exact integer math.
pub fn line_total(unit_price: &str, quantity: u32) -> CoreResult<String> {
    if quantity == 0 {
        return Err(CoreError::Validation("quantity must be at least 1".into()));
    }
    let unit = parse_scaled(unit_price, 2)?;
    if unit <= 0 {
        return Err(CoreError::Validation("unit price must be positive".into()));
    }
    let total = unit
        .checked_mul(quantity as i128)
        .ok_or_else(|| CoreError::Validation("line total overflow".into()))?;
    Ok(format_scaled(total, 2))
}

/// Fallback reference rates used only when offline/local mode cannot reach CoinGecko.
/// Based on approximate KZT/USD/EUR/RUB ratios from `fixed_rate_kzt_per_zec`.
pub fn derive_fallback_rate(currency: &str, kzt_per_zec: &str) -> CoreResult<(String, String)> {
    let kzt = parse_scaled(kzt_per_zec, 2)?;
    if kzt <= 0 {
        return Err(CoreError::Validation("configured rate must be positive".into()));
    }
    let upper = currency.trim().to_ascii_uppercase();
    let price_minor = match upper.as_str() {
        "KZT" => kzt,
        "USD" => (kzt * 100) / 50000, // ~500 KZT/USD reference for offline local draft preview
        "EUR" => (kzt * 100) / 54000,
        "RUB" => (kzt * 100) / 500,
        _ => {
            return Err(CoreError::Validation(format!(
                "unsupported currency: {currency}"
            )))
        }
    };
    let clamped = price_minor.max(1);
    Ok((format_scaled(clamped, 2), "local-fixed".into()))
}

/// Fetches a live ZEC spot price from CoinGecko public API as exact decimal text (no float).
pub async fn fetch_coingecko_rate(currency: &str) -> CoreResult<(String, String)> {
    let cur = currency.trim().to_ascii_lowercase();
    let url = format!(
        "https://api.coingecko.com/api/v3/simple/price?ids=zcash&vs_currencies={cur}"
    );
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()?;
    let resp = client
        .get(url)
        .header("Accept", "application/json")
        .send()
        .await?;
    if !resp.status().is_success() {
        return Err(CoreError::Unavailable(format!(
            "CoinGecko returned HTTP {}",
            resp.status()
        )));
    }
    let text = resp.text().await?;
    let val: serde_json::Value = serde_json::from_str(&text)?;
    let num = val
        .get("zcash")
        .and_then(|z| z.get(&cur))
        .ok_or_else(|| CoreError::Unavailable(format!("currency {cur} missing in rate response")))?;
    let raw = match num {
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::String(s) => s.clone(),
        _ => return Err(CoreError::Unavailable("invalid rate value".into())),
    };
    // Validate decimal
    let _ = parse_scaled(&raw, 8)?;
    Ok((raw, "coingecko".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_up_never_undercharges() {
        // 100 KZT at 300 KZT/ZEC = 0.333333333... -> ceil to 33333334 zatoshi
        let z = fiat_to_zatoshi_ceil("100", "300").unwrap();
        assert_eq!(z, 33_333_334);
        assert_eq!(format_zec(z), "0.33333334");
    }

    #[test]
    fn exact_division_no_extra_zatoshi() {
        let z = fiat_to_zatoshi_ceil("2500", "25000").unwrap();
        assert_eq!(z, 10_000_000);
        assert_eq!(format_zec(z), "0.1");
    }

    #[test]
    fn rejects_invalid_inputs() {
        assert!(fiat_to_zatoshi_ceil("0", "25000").is_err());
        assert!(fiat_to_zatoshi_ceil("100", "0").is_err());
        assert!(fiat_to_zatoshi_ceil("-5", "25000").is_err());
        assert!(parse_scaled("12.345", 2).is_err());
    }

    #[test]
    fn line_total_exact() {
        assert_eq!(line_total("1250.50", 3).unwrap(), "3751.50");
        assert_eq!(normalize_fiat_price("99").unwrap(), "99.00");
    }
}
