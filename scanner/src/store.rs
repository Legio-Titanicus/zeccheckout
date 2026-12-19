//! Scanner-owned state (accounts, reserved addresses, payments, event journal). It lives in its own
//! SQLite file; the wallet database written by zcash_client_sqlite is only ever *read* (ТЗ §3.2, §11.7).
use std::path::Path;
use std::sync::{Arc, Mutex};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Clone)]
pub struct Store(Arc<Mutex<Connection>>);

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PaymentRow {
    pub payment_id: String,
    pub account_ref: String,
    pub address: String,
    pub derivation_ref: String,
    pub txid: String,
    pub pool: String,
    pub output_index: u32,
    pub zatoshi: u64,
    pub block_height: u32,
    pub confirmations: u32,
    pub detected_unix: i64,
    pub memo: String,
    pub removed: bool,
}

#[derive(Clone, Debug)]
pub struct AccountRow {
    pub account_ref: String,
    pub wallet_uuid: String,
    pub birthday: u32,
    pub state: i32, // 1 syncing, 2 synced, 3 error
    pub error: String,
    pub synced_height: u32,
    pub last_sync_unix: i64,
}

pub const EV_DETECTED: i32 = 1;
pub const EV_UPDATED: i32 = 2;
pub const EV_CONFIRMED: i32 = 3;
pub const EV_REMOVED: i32 = 4;
pub const EV_SYNC: i32 = 5;

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

impl Store {
    pub fn open(path: impl AsRef<Path>) -> rusqlite::Result<Self> {
        let c = Connection::open(path)?;
        c.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
             CREATE TABLE IF NOT EXISTS accounts (
               account_ref TEXT PRIMARY KEY, wallet_uuid TEXT NOT NULL UNIQUE, birthday INTEGER NOT NULL,
               state INTEGER NOT NULL DEFAULT 1, error TEXT NOT NULL DEFAULT '',
               synced_height INTEGER NOT NULL DEFAULT 0, last_sync_unix INTEGER NOT NULL DEFAULT 0,
               created_unix INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS addresses (
               account_ref TEXT NOT NULL, reference TEXT NOT NULL, address TEXT NOT NULL UNIQUE,
               diversifier TEXT NOT NULL, created_unix INTEGER NOT NULL,
               PRIMARY KEY (account_ref, reference));
             CREATE TABLE IF NOT EXISTS payments (
               payment_id TEXT PRIMARY KEY, account_ref TEXT NOT NULL, address TEXT NOT NULL, derivation_ref TEXT NOT NULL,
               txid TEXT NOT NULL, pool TEXT NOT NULL, output_index INTEGER NOT NULL, zatoshi INTEGER NOT NULL,
               block_height INTEGER NOT NULL, confirmations INTEGER NOT NULL, detected_unix INTEGER NOT NULL,
               memo TEXT NOT NULL DEFAULT '', removed INTEGER NOT NULL DEFAULT 0, confirmed_emitted INTEGER NOT NULL DEFAULT 0);
             CREATE INDEX IF NOT EXISTS payments_account ON payments(account_ref);
             CREATE TABLE IF NOT EXISTS events (
               seq INTEGER PRIMARY KEY AUTOINCREMENT, type INTEGER NOT NULL, payload TEXT NOT NULL, created_unix INTEGER NOT NULL);
             CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);",
        )?;
        Ok(Self(Arc::new(Mutex::new(c))))
    }

    fn c(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn kv_get(&self, k: &str) -> Option<String> {
        self.c().query_row("SELECT v FROM kv WHERE k=?1", [k], |r| r.get(0)).optional().ok().flatten()
    }
    pub fn kv_set(&self, k: &str, v: &str) {
        let _ = self.c().execute("INSERT INTO kv (k,v) VALUES (?1,?2) ON CONFLICT(k) DO UPDATE SET v=excluded.v", params![k, v]);
    }

    // ---- accounts
    fn account_from(r: &rusqlite::Row) -> rusqlite::Result<AccountRow> {
        Ok(AccountRow {
            account_ref: r.get(0)?,
            wallet_uuid: r.get(1)?,
            birthday: r.get(2)?,
            state: r.get(3)?,
            error: r.get(4)?,
            synced_height: r.get(5)?,
            last_sync_unix: r.get(6)?,
        })
    }
    const ACC_COLS: &'static str = "account_ref, wallet_uuid, birthday, state, error, synced_height, last_sync_unix";

    pub fn account(&self, account_ref: &str) -> Option<AccountRow> {
        self.c()
            .query_row(&format!("SELECT {} FROM accounts WHERE account_ref=?1", Self::ACC_COLS), [account_ref], Self::account_from)
            .optional()
            .ok()
            .flatten()
    }
    pub fn account_by_uuid(&self, uuid: &str) -> Option<AccountRow> {
        self.c()
            .query_row(&format!("SELECT {} FROM accounts WHERE wallet_uuid=?1", Self::ACC_COLS), [uuid], Self::account_from)
            .optional()
            .ok()
            .flatten()
    }
    pub fn accounts(&self) -> Vec<AccountRow> {
        let c = self.c();
        let mut st = c.prepare(&format!("SELECT {} FROM accounts ORDER BY created_unix", Self::ACC_COLS)).unwrap();
        st.query_map([], Self::account_from).unwrap().filter_map(Result::ok).collect()
    }
    pub fn add_account(&self, account_ref: &str, uuid: &str, birthday: u32) -> rusqlite::Result<()> {
        self.c().execute(
            "INSERT INTO accounts (account_ref, wallet_uuid, birthday, created_unix) VALUES (?1,?2,?3,?4)",
            params![account_ref, uuid, birthday, now()],
        )?;
        Ok(())
    }
    pub fn set_account_sync(&self, account_ref: &str, state: i32, error: &str, height: u32) {
        let _ = self.c().execute(
            "UPDATE accounts SET state=?2, error=?3, synced_height=?4, last_sync_unix=?5 WHERE account_ref=?1",
            params![account_ref, state, error, height, now()],
        );
    }

    // ---- reserved addresses
    pub fn reserved_address(&self, account_ref: &str, reference: &str) -> Option<(String, String)> {
        self.c()
            .query_row("SELECT address, diversifier FROM addresses WHERE account_ref=?1 AND reference=?2", params![account_ref, reference], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .ok()
            .flatten()
    }
    pub fn save_address(&self, account_ref: &str, reference: &str, address: &str, diversifier: &str) -> rusqlite::Result<()> {
        self.c().execute(
            "INSERT INTO addresses (account_ref, reference, address, diversifier, created_unix) VALUES (?1,?2,?3,?4,?5)",
            params![account_ref, reference, address, diversifier, now()],
        )?;
        Ok(())
    }
    pub fn reference_for(&self, address: &str) -> Option<String> {
        self.c().query_row("SELECT reference FROM addresses WHERE address=?1", [address], |r| r.get(0)).optional().ok().flatten()
    }

    // ---- payments + events
    fn payment_from(r: &rusqlite::Row) -> rusqlite::Result<PaymentRow> {
        Ok(PaymentRow {
            payment_id: r.get(0)?,
            account_ref: r.get(1)?,
            address: r.get(2)?,
            derivation_ref: r.get(3)?,
            txid: r.get(4)?,
            pool: r.get(5)?,
            output_index: r.get(6)?,
            zatoshi: r.get::<_, i64>(7)? as u64,
            block_height: r.get(8)?,
            confirmations: r.get(9)?,
            detected_unix: r.get(10)?,
            memo: r.get(11)?,
            removed: r.get::<_, i64>(12)? != 0,
        })
    }
    const PAY_COLS: &'static str = "payment_id, account_ref, address, derivation_ref, txid, pool, output_index, zatoshi, block_height, confirmations, detected_unix, memo, removed";

    pub fn payment(&self, id: &str) -> Option<PaymentRow> {
        self.c().query_row(&format!("SELECT {} FROM payments WHERE payment_id=?1", Self::PAY_COLS), [id], Self::payment_from).optional().ok().flatten()
    }
    pub fn payments(&self, account_ref: &str, address: &str, limit: u32) -> Vec<PaymentRow> {
        let c = self.c();
        let mut st = c
            .prepare(&format!(
                "SELECT {} FROM payments WHERE (?1='' OR account_ref=?1) AND (?2='' OR address=?2) ORDER BY detected_unix DESC, payment_id LIMIT ?3",
                Self::PAY_COLS
            ))
            .unwrap();
        st.query_map(params![account_ref, address, limit], Self::payment_from).unwrap().filter_map(Result::ok).collect()
    }
    pub fn confirmed_emitted(&self, id: &str) -> bool {
        self.c().query_row("SELECT confirmed_emitted FROM payments WHERE payment_id=?1", [id], |r| r.get::<_, i64>(0)).map(|v| v != 0).unwrap_or(false)
    }

    /// Upserts a payment and appends the events in one transaction, so a crash never loses an event.
    pub fn apply(&self, p: &PaymentRow, events: &[i32], mark_confirmed: bool) -> rusqlite::Result<()> {
        let mut c = self.c();
        let tx = c.transaction()?;
        tx.execute(
            "INSERT INTO payments (payment_id, account_ref, address, derivation_ref, txid, pool, output_index, zatoshi, block_height, confirmations, detected_unix, memo, removed)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
             ON CONFLICT(payment_id) DO UPDATE SET address=excluded.address, derivation_ref=excluded.derivation_ref, zatoshi=excluded.zatoshi,
               block_height=excluded.block_height, confirmations=excluded.confirmations, memo=excluded.memo, removed=excluded.removed",
            params![p.payment_id, p.account_ref, p.address, p.derivation_ref, p.txid, p.pool, p.output_index, p.zatoshi as i64, p.block_height, p.confirmations, p.detected_unix, p.memo, p.removed as i64],
        )?;
        if mark_confirmed {
            tx.execute("UPDATE payments SET confirmed_emitted=1 WHERE payment_id=?1", [&p.payment_id])?;
        } else if p.removed || p.block_height == 0 {
            tx.execute("UPDATE payments SET confirmed_emitted=0 WHERE payment_id=?1", [&p.payment_id])?;
        }
        let payload = serde_json::to_string(p).unwrap();
        for ev in events {
            tx.execute("INSERT INTO events (type, payload, created_unix) VALUES (?1,?2,?3)", params![ev, payload, now()])?;
        }
        tx.commit()
    }
    pub fn push_event(&self, ev: i32, payload: &str) {
        let _ = self.c().execute("INSERT INTO events (type, payload, created_unix) VALUES (?1,?2,?3)", params![ev, payload, now()]);
    }
    pub fn events_after(&self, seq: u64, limit: u32) -> Vec<(u64, i32, String)> {
        let c = self.c();
        let mut st = c.prepare("SELECT seq, type, payload FROM events WHERE seq > ?1 ORDER BY seq LIMIT ?2").unwrap();
        st.query_map(params![seq as i64, limit], |r| Ok((r.get::<_, i64>(0)? as u64, r.get(1)?, r.get(2)?))).unwrap().filter_map(Result::ok).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pay(id: &str, h: u32) -> PaymentRow {
        PaymentRow { payment_id: id.into(), account_ref: "a".into(), address: "ad".into(), derivation_ref: "1".into(), txid: "tx".into(), pool: "orchard".into(), output_index: 0, zatoshi: 5, block_height: h, confirmations: 1, detected_unix: 1, memo: String::new(), removed: false }
    }

    #[test]
    fn events_are_ordered_resumable_and_atomic_with_payments() {
        let s = Store::open(":memory:").unwrap();
        s.apply(&pay("p1", 10), &[EV_DETECTED], false).unwrap();
        s.apply(&pay("p1", 10), &[EV_CONFIRMED], true).unwrap();
        assert!(s.confirmed_emitted("p1"));
        let evs = s.events_after(0, 10);
        assert_eq!(evs.iter().map(|e| e.1).collect::<Vec<_>>(), vec![EV_DETECTED, EV_CONFIRMED]);
        assert_eq!(s.events_after(evs[0].0, 10).len(), 1, "resume after cursor");
        let mut removed = pay("p1", 0);
        removed.removed = true;
        s.apply(&removed, &[EV_REMOVED], false).unwrap();
        assert!(!s.confirmed_emitted("p1"), "a removed payment must be able to confirm again after re-mining");
        assert!(s.payment("p1").unwrap().removed);
    }

    #[test]
    fn reserved_address_is_unique_and_stable() {
        let s = Store::open(":memory:").unwrap();
        s.save_address("a", "inv1", "addr1", "0a").unwrap();
        assert!(s.save_address("a", "inv2", "addr1", "0b").is_err(), "an address must never serve two references");
        assert_eq!(s.reserved_address("a", "inv1").unwrap().0, "addr1");
        assert_eq!(s.reference_for("addr1").as_deref(), Some("inv1"));
    }
}
