//! ZIP-321 payment URI encoder & SVG QR generator (ported from zeccheckout/zip321/zip321.go).

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use qrcode::render::svg;
use qrcode::QrCode;

use crate::pricing::{format_zec, MAX_ZATOSHI, ZATOSHI_PER_ZEC};
use crate::{CoreError, CoreResult};

pub const MAX_MEMO_BYTES: usize = 512;

#[derive(Debug, Clone, Default)]
pub struct PaymentRequest {
    pub address: String,
    pub zatoshis: u64,
    pub memo: Vec<u8>,
    pub message: String,
}

impl PaymentRequest {
    pub fn uri(&self) -> CoreResult<String> {
        let addr = self.address.trim();
        if addr.is_empty() {
            return Err(CoreError::Validation("zip321: empty address".into()));
        }
        if self.memo.len() > MAX_MEMO_BYTES {
            return Err(CoreError::Validation(format!(
                "zip321: memo is {} bytes, max {MAX_MEMO_BYTES}",
                self.memo.len()
            )));
        }
        let mut params = Vec::new();
        if self.zatoshis > 0 {
            if (self.zatoshis as i128) > MAX_ZATOSHI {
                return Err(CoreError::Validation("zip321: amount too large".into()));
            }
            params.push(format!("amount={}", format_zec(self.zatoshis as i64)));
        }
        if !self.memo.is_empty() {
            params.push(format!("memo={}", URL_SAFE_NO_PAD.encode(&self.memo)));
        }
        if !self.message.is_empty() {
            let encoded: String = url::form_urlencoded::byte_serialize(self.message.as_bytes())
                .collect::<String>()
                .replace('+', "%20");
            params.push(format!("message={encoded}"));
        }
        if params.is_empty() {
            Ok(format!("zcash:{addr}"))
        } else {
            Ok(format!("zcash:{addr}?{}", params.join("&")))
        }
    }
}

/// Parses a decimal ZEC string into zatoshis without floating point.
pub fn parse_zec_amount(s: &str) -> CoreResult<u64> {
    let clean = s.trim().replace(',', ".");
    let (whole, frac) = clean.split_once('.').unwrap_or((clean.as_str(), ""));
    if (whole.is_empty() && frac.is_empty()) || frac.len() > 8 {
        return Err(CoreError::Validation(format!("zip321: invalid amount {s}")));
    }
    let mut w: u64 = 0;
    for b in whole.bytes() {
        if !b.is_ascii_digit() {
            return Err(CoreError::Validation(format!("zip321: invalid amount {s}")));
        }
        w = w
            .checked_mul(10)
            .and_then(|v| v.checked_add((b - b'0') as u64))
            .ok_or_else(|| CoreError::Validation("zip321: amount too large".into()))?;
        if w > 21_000_000 {
            return Err(CoreError::Validation("zip321: amount too large".into()));
        }
    }
    let padded = format!("{frac:0<8}");
    let mut f: u64 = 0;
    for b in padded.bytes() {
        if !b.is_ascii_digit() {
            return Err(CoreError::Validation(format!("zip321: invalid amount {s}")));
        }
        f = f * 10 + (b - b'0') as u64;
    }
    let z = w
        .checked_mul(ZATOSHI_PER_ZEC as u64)
        .and_then(|v| v.checked_add(f))
        .ok_or_else(|| CoreError::Validation("zip321: amount overflow".into()))?;
    if z == 0 || (z as i128) > MAX_ZATOSHI {
        return Err(CoreError::Validation("zip321: amount out of range".into()));
    }
    Ok(z)
}

/// Renders an SVG QR code string for a payment URI or checkout link.
pub fn qr_svg(content: &str, size_px: u32) -> CoreResult<String> {
    let code = QrCode::new(content.as_bytes())
        .map_err(|e| CoreError::Validation(format!("QR encode failed: {e}")))?;
    let svg_xml = code
        .render::<svg::Color<'_>>()
        .min_dimensions(size_px, size_px)
        .dark_color(svg::Color("#131b29"))
        .light_color(svg::Color("#ffffff"))
        .quiet_zone(true)
        .build();
    Ok(svg_xml)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_zip321_uri() {
        let uri = PaymentRequest {
            address: "utest1exampleaddr".into(),
            zatoshis: 12_500_000,
            memo: b"Order #42".to_vec(),
            message: "Coffee shop".into(),
        }
        .uri()
        .unwrap();
        assert!(uri.starts_with("zcash:utest1exampleaddr?amount=0.125&memo="));
        assert!(uri.contains("&message=Coffee%20shop"));
    }

    #[test]
    fn parses_zec_exact() {
        assert_eq!(parse_zec_amount("1.5").unwrap(), 150_000_000);
        assert_eq!(parse_zec_amount("0.00000001").unwrap(), 1);
        assert!(parse_zec_amount("0").is_err());
        assert!(parse_zec_amount("1.000000001").is_err());
    }

    #[test]
    fn renders_qr_svg() {
        let svg = qr_svg("zcash:utest1demo?amount=0.1", 224).unwrap();
        assert!(svg.contains("<svg"));
        assert!(svg.contains("</svg>"));
    }
}
