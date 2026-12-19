//! Wallet operations on top of zcash_client_sqlite / zcash_client_backend. All writes to the wallet
//! database go through the official APIs; direct SQL against it is read-only.
use std::path::PathBuf;

use anyhow::{anyhow, Context, Result};
use rand::rngs::SysRng;
use rand::SeedableRng;
use rand_chacha::ChaCha20Rng;
use rusqlite::{Connection, OpenFlags};
use tonic::transport::{Channel, ClientTlsConfig};
use zcash_client_backend::data_api::{Account, AccountBirthday, AccountPurpose, WalletRead, WalletWrite};
use zcash_client_backend::proto::service::{compact_tx_streamer_client::CompactTxStreamerClient, BlockId, ChainSpec};
use zcash_client_backend::sync;
use zcash_client_backend::util::SystemClock;
use zcash_client_sqlite::{wallet::init::init_wallet_db, WalletDb};
use zcash_keys::keys::{UnifiedAddressRequest, UnifiedFullViewingKey};
use zcash_protocol::consensus::Network;

use crate::cache::SqlBlockCache;
use crate::store::{now, PaymentRow, Store, EV_CONFIRMED, EV_DETECTED, EV_REMOVED, EV_UPDATED};

pub type Wdb = WalletDb<Connection, Network, SystemClock, ChaCha20Rng>;

#[derive(Clone)]
pub struct Cfg {
    pub dir: PathBuf,
    pub endpoint: String,
    pub net: Network,
    pub confirmations: u32,
    pub default_birthday_back: u32,
    pub batch: u32,
}

impl Cfg {
    pub fn wallet_path(&self) -> PathBuf {
        self.dir.join("wallet.sqlite")
    }
    pub fn net_name(&self) -> &'static str {
        match self.net {
            Network::MainNetwork => "mainnet",
            Network::TestNetwork => "testnet",
        }
    }
}

pub fn open_wallet(cfg: &Cfg) -> Result<Wdb> {
    let rng = ChaCha20Rng::try_from_rng(&mut SysRng).map_err(|e| anyhow!("rng: {e}"))?;
    Ok(WalletDb::for_path(cfg.wallet_path(), cfg.net, SystemClock, rng)?)
}

pub fn init(cfg: &Cfg) -> Result<()> {
    std::fs::create_dir_all(&cfg.dir)?;
    let mut db = open_wallet(cfg)?;
    init_wallet_db(&mut db, None).map_err(|e| anyhow!("wallet migrations: {e:?}"))?;
    Ok(())
}

pub async fn connect(endpoint: &str) -> Result<CompactTxStreamerClient<Channel>> {
    let mut ch = Channel::from_shared(endpoint.to_string()).context("bad lightwalletd endpoint")?;
    if endpoint.starts_with("https") {
        ch = ch.tls_config(ClientTlsConfig::new().with_webpki_roots())?;
    }
    Ok(CompactTxStreamerClient::new(ch.connect().await.with_context(|| format!("connect {endpoint}"))?))
}

pub async fn chain_tip(c: &mut CompactTxStreamerClient<Channel>) -> Result<u32> {
    Ok(c.get_latest_block(ChainSpec {}).await?.into_inner().height as u32)
}

fn uuid_hex(id: &zcash_client_sqlite::AccountUuid) -> String {
    id.expose_uuid().as_simple().to_string()
}

/// Imports a view-only account. Returns (wallet account uuid, birthday).
pub async fn register(cfg: &Cfg, store: &Store, account_ref: &str, ufvk_s: &str, birthday: u32) -> Result<(String, u32)> {
    let ufvk = UnifiedFullViewingKey::decode(&cfg.net, ufvk_s).map_err(|_| anyhow!("not a valid {} unified full viewing key", cfg.net_name()))?;
    let mut db = open_wallet(cfg)?;
    if let Some(acc) = db.get_account_for_ufvk(&ufvk)? {
        let uuid = uuid_hex(&acc.id());
        if let Some(other) = store.account_by_uuid(&uuid) {
            if other.account_ref != account_ref {
                return Err(anyhow!("this viewing key is already registered under another wallet"));
            }
            return Ok((uuid, other.birthday));
        }
        let b = u32::from(db.get_account_birthday(acc.id())?);
        return Ok((uuid, b));
    }
    let mut client = connect(&cfg.endpoint).await?;
    let tip = chain_tip(&mut client).await?;
    let h = if birthday > 0 { birthday } else { tip.saturating_sub(cfg.default_birthday_back) }.max(2);
    let ts = client.get_tree_state(BlockId { height: (h - 1) as u64, hash: vec![] }).await?.into_inner();
    let bday = AccountBirthday::from_treestate(ts, None).map_err(|e| anyhow!("birthday: {e:?}"))?;
    let acc = db.import_account_ufvk(account_ref, &ufvk, &bday, AccountPurpose::ViewOnly, None)?;
    Ok((uuid_hex(&acc.id()), h))
}

/// Checks that `ufvk_s` belongs to the wallet account already registered as `existing_uuid`.
pub fn same_wallet(cfg: &Cfg, existing_uuid: &str, ufvk_s: &str) -> Result<bool> {
    let ufvk = UnifiedFullViewingKey::decode(&cfg.net, ufvk_s).map_err(|_| anyhow!("not a valid {} unified full viewing key", cfg.net_name()))?;
    let db = open_wallet(cfg)?;
    Ok(db.get_account_for_ufvk(&ufvk)?.map(|a| uuid_hex(&a.id()) == existing_uuid).unwrap_or(false))
}

/// Reserves (or returns the already reserved) address for `reference`.
pub fn receiving_address(cfg: &Cfg, store: &Store, account_ref: &str, reference: &str) -> Result<(String, String)> {
    if let Some(r) = store.reserved_address(account_ref, reference) {
        return Ok(r);
    }
    let acc = store.account(account_ref).ok_or_else(|| anyhow!("unknown wallet"))?;
    let mut db = open_wallet(cfg)?;
    let uuid = db
        .get_accounts_uuid(&acc.wallet_uuid)?
        .ok_or_else(|| anyhow!("wallet account missing"))?;
    for _ in 0..8 {
        let (ua, idx) = db
            .get_next_available_address(uuid, UnifiedAddressRequest::AllAvailableKeys)?
            .ok_or_else(|| anyhow!("no address available"))?;
        let address = ua.encode(&cfg.net);
        let div = hex::encode(idx.as_bytes());
        match store.save_address(account_ref, reference, &address, &div) {
            Ok(()) => return Ok((address, div)),
            Err(rusqlite::Error::SqliteFailure(e, _)) if e.code == rusqlite::ErrorCode::ConstraintViolation => {
                // Another request reserved the same reference concurrently: use its result.
                if let Some(r) = store.reserved_address(account_ref, reference) {
                    return Ok(r);
                }
                continue; // the address was taken by a different reference: ask the wallet for the next one
            }
            Err(e) => return Err(e.into()),
        }
    }
    Err(anyhow!("could not reserve a unique address"))
}

trait AccountLookup {
    fn get_accounts_uuid(&self, hex: &str) -> Result<Option<zcash_client_sqlite::AccountUuid>>;
}
impl AccountLookup for Wdb {
    fn get_accounts_uuid(&self, hex: &str) -> Result<Option<zcash_client_sqlite::AccountUuid>> {
        for id in self.get_account_ids()? {
            if uuid_hex(&id) == hex {
                return Ok(Some(id));
            }
        }
        Ok(None)
    }
}

/// One synchronisation round: scan new blocks for every account, then reconcile payments.
pub async fn sync_round(cfg: &Cfg, store: &Store, cache: &SqlBlockCache) -> Result<()> {
    let mut client = connect(&cfg.endpoint).await?;
    let tip = chain_tip(&mut client).await?;
    store.kv_set("chain_tip", &tip.to_string());
    let accounts = store.accounts();
    if accounts.is_empty() {
        store.kv_set("last_sync", &now().to_string());
        return Ok(());
    }
    let mut db = open_wallet(cfg)?;
    let res = sync::run(&mut client, &cfg.net, cache, &mut db, cfg.batch).await;
    if let Err(e) = res {
        let msg = format!("{e:?}");
        for a in &accounts {
            store.set_account_sync(&a.account_ref, 3, &msg, a.synced_height);
        }
        return Err(anyhow!("sync: {msg}"));
    }
    let scanned = db.block_max_scanned()?.map(|m| u32::from(m.block_height())).unwrap_or(0);
    for a in &accounts {
        let changed = a.synced_height != scanned || a.state != 2;
        store.set_account_sync(&a.account_ref, 2, "", scanned);
        if changed {
            let payload = serde_json::json!({"account_ref": a.account_ref, "state": 2, "synced_height": scanned, "chain_tip": tip, "last_sync_unix": now(), "error": ""});
            store.push_event(crate::store::EV_SYNC, &payload.to_string());
        }
    }
    store.kv_set("scanned", &scanned.to_string());
    store.kv_set("last_sync", &now().to_string());
    reconcile(cfg, store, tip)?;
    Ok(())
}

fn pool_name(p: i64) -> &'static str {
    match p {
        0 => "transparent",
        2 => "sapling",
        3 => "orchard",
        4 => "ironwood",
        _ => "unknown",
    }
}

fn decode_memo(m: Option<Vec<u8>>) -> String {
    match m {
        Some(b) if !b.is_empty() && b[0] <= 0xF4 => String::from_utf8_lossy(&b).trim_end_matches('\0').to_string(),
        _ => String::new(),
    }
}

fn display_txid(raw: &[u8]) -> String {
    let mut v = raw.to_vec();
    v.reverse();
    hex::encode(v)
}

/// Compares what the wallet knows with what has been reported, and emits events for the difference.
pub fn reconcile(cfg: &Cfg, store: &Store, tip: u32) -> Result<()> {
    let wc = Connection::open_with_flags(cfg.wallet_path(), OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    wc.busy_timeout(std::time::Duration::from_secs(5))?;
    let mut st = wc.prepare(
        "SELECT txid, tx_mined_height, output_pool, output_index, to_account_uuid, to_address, diversifier_index_be, value, memo
         FROM v_tx_outputs WHERE to_account_uuid IS NOT NULL AND output_pool != 0
           -- A customer payment is an output to an EXTERNAL-scope address of the account. Real change goes to the
           -- internal scope (no external address), so it is never reported. `is_change` is deliberately not used:
           -- when the paying wallet is the merchant wallet itself, the wallet flags the payment as change too.
           AND recipient_key_scope = 0 AND to_address IS NOT NULL",
    )?;
    let rows: Vec<PaymentRow> = st
        .query_map([], |r| {
            let txid: Vec<u8> = r.get(0)?;
            let height: Option<u32> = r.get(1)?;
            let pool: i64 = r.get(2)?;
            let idx: u32 = r.get(3)?;
            let uuid: Vec<u8> = r.get(4)?;
            let addr: Option<String> = r.get(5)?;
            let div: Option<Vec<u8>> = r.get(6)?;
            let value: i64 = r.get(7)?;
            let memo: Option<Vec<u8>> = r.get(8)?;
            let txid = display_txid(&txid);
            let h = height.unwrap_or(0);
            Ok((
                hex::encode(&uuid),
                PaymentRow {
                    payment_id: format!("{txid}:{}:{idx}", pool_name(pool)),
                    account_ref: String::new(),
                    address: addr.unwrap_or_default(),
                    derivation_ref: div.map(|d| hex::encode(d)).unwrap_or_default(),
                    txid,
                    pool: pool_name(pool).to_string(),
                    output_index: idx,
                    zatoshi: value.max(0) as u64,
                    block_height: h,
                    confirmations: if h > 0 && tip >= h { tip - h + 1 } else { 0 },
                    detected_unix: now(),
                    memo: decode_memo(memo),
                    removed: false,
                },
            ))
        })?
        .filter_map(Result::ok)
        .filter_map(|(uuid, mut p)| {
            let acc = store.account_by_uuid(&uuid)?;
            p.account_ref = acc.account_ref;
            Some(p)
        })
        .collect();

    let mut seen = std::collections::HashSet::new();
    for mut p in rows {
        seen.insert(p.payment_id.clone());
        let existing = store.payment(&p.payment_id);
        let mut events = vec![];
        match &existing {
            None => events.push(EV_DETECTED),
            Some(e) => {
                p.detected_unix = e.detected_unix;
                if e.removed || e.block_height != p.block_height {
                    events.push(EV_UPDATED);
                }
            }
        }
        let already = existing.as_ref().map(|e| store.confirmed_emitted(&e.payment_id)).unwrap_or(false) && !events.contains(&EV_UPDATED);
        let mut mark = false;
        if p.block_height > 0 && p.confirmations >= cfg.confirmations && !already {
            events.push(EV_CONFIRMED);
            mark = true;
        }
        let unchanged = existing.as_ref() == Some(&p) && events.is_empty();
        if !unchanged {
            store.apply(&p, &events, mark || already)?;
        }
    }
    // Outputs that disappeared (reorganisation): report once.
    for a in store.accounts() {
        for old in store.payments(&a.account_ref, "", 10_000) {
            if !old.removed && !seen.contains(&old.payment_id) {
                let mut gone = old.clone();
                gone.removed = true;
                gone.block_height = 0;
                gone.confirmations = 0;
                store.apply(&gone, &[EV_REMOVED], false)?;
            }
        }
    }
    Ok(())
}
