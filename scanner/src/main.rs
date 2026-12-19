mod cache;
mod service;
mod store;
mod wallet;

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Notify;
use zcash_protocol::consensus::Network;

use crate::wallet::Cfg;

fn env(k: &str, d: &str) -> String {
    std::env::var(k).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| d.to_string())
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let listen = env("SCANNER_LISTEN", "0.0.0.0:50051");

    if std::env::args().nth(1).as_deref() == Some("healthcheck") {
        return service::healthcheck(&listen).await;
    }

    let mainnet = env("ZECPAY_NETWORK", "testnet") == "mainnet";
    let cfg = Cfg {
        dir: env("SCANNER_DATA_DIR", "/data").into(),
        endpoint: env("LIGHTWALLETD", "https://testnet.zec.rocks:443"),
        net: if mainnet { Network::MainNetwork } else { Network::TestNetwork },
        confirmations: env("CONFIRMATIONS", if mainnet { "10" } else { "1" }).parse()?,
        default_birthday_back: env("DEFAULT_BIRTHDAY_BACK", "100").parse()?,
        batch: 1000,
    };
    wallet::init(&cfg)?;
    let store = store::Store::open(cfg.dir.join("scanner.sqlite"))?;
    let cache = Arc::new(cache::SqlBlockCache::open(cfg.dir.join("cache.sqlite"))?);
    let notify = Arc::new(Notify::new());

    {
        let (cfg, store, cache, notify) = (cfg.clone(), store.clone(), cache.clone(), notify.clone());
        let every = Duration::from_secs(env("SYNC_INTERVAL_SECS", "10").parse()?);
        tokio::spawn(async move {
            loop {
                if let Err(e) = wallet::sync_round(&cfg, &store, &cache).await {
                    eprintln!("sync round failed: {e:#}");
                }
                tokio::select! { _ = tokio::time::sleep(every) => {}, _ = notify.notified() => {} }
            }
        });
    }

    eprintln!("wallet scanner on {listen} ({}), lightwalletd {}", cfg.net_name(), cfg.endpoint);
    service::serve(&listen, cfg, store, notify).await
}
