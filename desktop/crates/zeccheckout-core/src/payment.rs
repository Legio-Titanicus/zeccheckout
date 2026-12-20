//! Invoice and payment state machine (ported from zeccheckout/backend/internal/payment/payment.go).

use chrono::{DateTime, Duration, Utc};

pub const STATUS_PENDING: &str = "pending";
pub const STATUS_DETECTED: &str = "detected";
pub const STATUS_CONFIRMING: &str = "confirming";
pub const STATUS_PAID: &str = "paid";
pub const STATUS_UNDERPAID: &str = "underpaid";
pub const STATUS_OVERPAID: &str = "overpaid";
pub const STATUS_EXPIRED: &str = "expired";
pub const STATUS_CANCELLED: &str = "cancelled";
pub const STATUS_REVIEW_REQUIRED: &str = "review_required";

pub const PAY_DETECTED: &str = "detected";
pub const PAY_CONFIRMING: &str = "confirming";
pub const PAY_CONFIRMED: &str = "confirmed";
pub const PAY_REMOVED: &str = "removed";

pub fn payment_status(removed: bool, block_height: i64, confirmations: i64, required: i64) -> &'static str {
    if removed {
        PAY_REMOVED
    } else if block_height <= 0 {
        PAY_DETECTED
    } else if confirmations >= required {
        PAY_CONFIRMED
    } else {
        PAY_CONFIRMING
    }
}

#[derive(Debug, Clone)]
pub struct PaymentItem {
    pub zatoshi: i64,
    pub status: String,
    pub detected_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct EvalInput {
    pub current_status: String,
    pub amount_zatoshi: i64,
    pub expires_at: DateTime<Utc>,
    pub payments: Vec<PaymentItem>,
    pub now: DateTime<Utc>,
    pub late_grace: Duration,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EvalResult {
    pub status: String,
    pub received_zatoshi: i64,
    pub confirmed_zatoshi: i64,
    pub paid: bool,
}

pub fn evaluate(input: &EvalInput) -> EvalResult {
    let mut received = 0_i64;
    let mut confirmed = 0_i64;
    let mut on_time_confirmed = 0_i64;
    let mut unmined = 0_usize;
    let mut mined = 0_usize;
    let mut late = false;

    for p in &input.payments {
        if p.status == PAY_REMOVED {
            continue;
        }
        received += p.zatoshi;
        let is_late = p.detected_at > input.expires_at + input.late_grace;
        if is_late {
            late = true;
        }
        match p.status.as_str() {
            PAY_CONFIRMED => {
                confirmed += p.zatoshi;
                if !is_late {
                    on_time_confirmed += p.zatoshi;
                }
            }
            PAY_DETECTED => unmined += 1,
            _ => mined += 1,
        }
    }

    if received == 0 {
        let status = if input.current_status == STATUS_CANCELLED {
            STATUS_CANCELLED
        } else if input.now > input.expires_at {
            STATUS_EXPIRED
        } else {
            STATUS_PENDING
        };
        return EvalResult {
            status: status.into(),
            received_zatoshi: 0,
            confirmed_zatoshi: 0,
            paid: false,
        };
    }

    if input.current_status == STATUS_CANCELLED {
        return EvalResult {
            status: STATUS_REVIEW_REQUIRED.into(),
            received_zatoshi: received,
            confirmed_zatoshi: confirmed,
            paid: false,
        };
    }

    if late && on_time_confirmed < input.amount_zatoshi {
        return EvalResult {
            status: STATUS_REVIEW_REQUIRED.into(),
            received_zatoshi: received,
            confirmed_zatoshi: confirmed,
            paid: false,
        };
    }

    if confirmed > input.amount_zatoshi {
        EvalResult {
            status: STATUS_OVERPAID.into(),
            received_zatoshi: received,
            confirmed_zatoshi: confirmed,
            paid: true,
        }
    } else if confirmed == input.amount_zatoshi {
        EvalResult {
            status: STATUS_PAID.into(),
            received_zatoshi: received,
            confirmed_zatoshi: confirmed,
            paid: true,
        }
    } else if received >= input.amount_zatoshi {
        let st = if mined > 0 {
            STATUS_CONFIRMING
        } else {
            STATUS_DETECTED
        };
        EvalResult {
            status: st.into(),
            received_zatoshi: received,
            confirmed_zatoshi: confirmed,
            paid: false,
        }
    } else if confirmed > 0 {
        EvalResult {
            status: STATUS_UNDERPAID.into(),
            received_zatoshi: received,
            confirmed_zatoshi: confirmed,
            paid: false,
        }
    } else {
        let st = if mined > 0 {
            STATUS_CONFIRMING
        } else {
            STATUS_DETECTED
        };
        let _ = unmined;
        EvalResult {
            status: st.into(),
            received_zatoshi: received,
            confirmed_zatoshi: confirmed,
            paid: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_input(payments: Vec<PaymentItem>, status: &str, expired: bool) -> EvalInput {
        let now = Utc::now();
        let expires_at = if expired {
            now - Duration::minutes(10)
        } else {
            now + Duration::minutes(15)
        };
        EvalInput {
            current_status: status.into(),
            amount_zatoshi: 100_000,
            expires_at,
            payments,
            now,
            late_grace: Duration::minutes(2),
        }
    }

    #[test]
    fn handles_full_partial_over_and_cancelled_review() {
        let now = Utc::now();
        assert_eq!(evaluate(&base_input(vec![], STATUS_PENDING, false)).status, STATUS_PENDING);
        assert_eq!(evaluate(&base_input(vec![], STATUS_PENDING, true)).status, STATUS_EXPIRED);
        assert_eq!(evaluate(&base_input(vec![], STATUS_CANCELLED, true)).status, STATUS_CANCELLED);

        let full = vec![PaymentItem {
            zatoshi: 100_000,
            status: PAY_CONFIRMED.into(),
            detected_at: now,
        }];
        let res = evaluate(&base_input(full.clone(), STATUS_PENDING, false));
        assert_eq!(res.status, STATUS_PAID);
        assert!(res.paid);

        let over = vec![PaymentItem {
            zatoshi: 150_000,
            status: PAY_CONFIRMED.into(),
            detected_at: now,
        }];
        assert_eq!(evaluate(&base_input(over, STATUS_PENDING, false)).status, STATUS_OVERPAID);

        let partial = vec![PaymentItem {
            zatoshi: 40_000,
            status: PAY_CONFIRMED.into(),
            detected_at: now,
        }];
        assert_eq!(evaluate(&base_input(partial, STATUS_PENDING, false)).status, STATUS_UNDERPAID);

        // Late payment on cancelled invoice requires merchant review
        assert_eq!(
            evaluate(&base_input(full, STATUS_CANCELLED, false)).status,
            STATUS_REVIEW_REQUIRED
        );
    }

    #[test]
    fn reorg_removed_payment_reverts_status() {
        let removed = vec![PaymentItem {
            zatoshi: 100_000,
            status: PAY_REMOVED.into(),
            detected_at: Utc::now(),
        }];
        let res = evaluate(&base_input(removed, STATUS_PAID, false));
        assert_eq!(res.status, STATUS_PENDING);
        assert!(!res.paid);
    }
}
