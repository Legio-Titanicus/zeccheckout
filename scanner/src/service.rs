use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::{mpsc, Notify};
use tokio_stream::wrappers::ReceiverStream;
use tokio_stream::Stream;
use tonic::{transport::Server, Request, Response, Status};

use crate::store::{AccountRow, PaymentRow, Store, EV_SYNC};
use crate::wallet::{self, Cfg};

pub mod pb {
    tonic::include_proto!("zecpay.scanner.v1");
}
use pb::wallet_scanner_server::{WalletScanner, WalletScannerServer};

pub struct Svc {
    cfg: Cfg,
    store: Store,
    notify: Arc<Notify>,
}

fn status_of(a: &AccountRow, tip: u32) -> pb::WalletStatus {
    pb::WalletStatus {
        account_ref: a.account_ref.clone(),
        state: a.state,
        synced_height: a.synced_height,
        chain_tip: tip,
        last_sync_unix: a.last_sync_unix,
        error: a.error.clone(),
    }
}

fn to_pb(p: PaymentRow, store: &Store) -> pb::Payment {
    let reference = store.reference_for(&p.address).unwrap_or_default();
    pb::Payment {
        payment_id: p.payment_id,
        account_ref: p.account_ref,
        address: p.address,
        derivation_reference: if reference.is_empty() { p.derivation_ref } else { reference },
        txid: p.txid,
        pool: p.pool,
        output_index: p.output_index,
        zatoshi: p.zatoshi,
        block_height: p.block_height,
        confirmations: p.confirmations,
        detected_unix: p.detected_unix,
        memo: p.memo,
        removed: p.removed,
    }
}

impl Svc {
    fn tip(&self) -> u32 {
        self.store.kv_get("chain_tip").and_then(|v| v.parse().ok()).unwrap_or(0)
    }
}

type EventStream = Pin<Box<dyn Stream<Item = Result<pb::PaymentEvent, Status>> + Send>>;

#[tonic::async_trait]
impl WalletScanner for Svc {
    async fn health_check(&self, _: Request<pb::HealthCheckRequest>) -> Result<Response<pb::HealthCheckResponse>, Status> {
        Ok(Response::new(pb::HealthCheckResponse { ok: true, version: env!("CARGO_PKG_VERSION").into(), network: self.cfg.net_name().into() }))
    }

    async fn register_wallet(&self, req: Request<pb::RegisterWalletRequest>) -> Result<Response<pb::WalletStatus>, Status> {
        let r = req.into_inner();
        if r.account_ref.is_empty() || r.ufvk.is_empty() {
            return Err(Status::invalid_argument("account_ref and ufvk are required"));
        }
        if let Some(a) = self.store.account(&r.account_ref) {
            // Re-registering is idempotent only for the very same key.
            let same = wallet::same_wallet(&self.cfg, &a.wallet_uuid, &r.ufvk).map_err(|e| Status::invalid_argument(e.to_string()))?;
            if !same {
                return Err(Status::failed_precondition("this wallet reference is already registered with a different viewing key"));
            }
            return Ok(Response::new(status_of(&a, self.tip())));
        }
        // The credential is only passed to the wallet backend; it is never logged or stored by the scanner.
        let (uuid, birthday) = wallet::register(&self.cfg, &self.store, &r.account_ref, &r.ufvk, r.birthday_height)
            .await
            .map_err(|e| {
                let m = e.to_string();
                if m.contains("not a valid") { Status::invalid_argument(m) } else if m.contains("already registered") { Status::failed_precondition(m) } else { Status::unavailable(m) }
            })?;
        if self.store.account_by_uuid(&uuid).is_none() {
            self.store.add_account(&r.account_ref, &uuid, birthday).map_err(|e| Status::internal(e.to_string()))?;
        }
        self.notify.notify_one();
        let a = self.store.account(&r.account_ref).ok_or_else(|| Status::internal("account not stored"))?;
        Ok(Response::new(status_of(&a, self.tip())))
    }

    async fn get_wallet_status(&self, req: Request<pb::WalletRef>) -> Result<Response<pb::WalletStatus>, Status> {
        let a = self.store.account(&req.into_inner().account_ref).ok_or_else(|| Status::not_found("unknown wallet"))?;
        Ok(Response::new(status_of(&a, self.tip())))
    }

    async fn create_receiving_address(&self, req: Request<pb::CreateReceivingAddressRequest>) -> Result<Response<pb::ReceivingAddress>, Status> {
        let r = req.into_inner();
        if r.reference.is_empty() {
            return Err(Status::invalid_argument("reference is required"));
        }
        if self.store.account(&r.account_ref).is_none() {
            return Err(Status::not_found("unknown wallet"));
        }
        let (cfg, store) = (self.cfg.clone(), self.store.clone());
        let (address, div) = tokio::task::spawn_blocking(move || wallet::receiving_address(&cfg, &store, &r.account_ref, &r.reference))
            .await
            .map_err(|e| Status::internal(e.to_string()))?
            .map_err(|e| Status::internal(e.to_string()))?;
        Ok(Response::new(pb::ReceivingAddress { address, derivation_reference: div }))
    }

    async fn list_detected_payments(&self, req: Request<pb::ListDetectedPaymentsRequest>) -> Result<Response<pb::ListDetectedPaymentsResponse>, Status> {
        let r = req.into_inner();
        let limit = if r.limit == 0 { 100 } else { r.limit.min(1000) };
        let payments = self.store.payments(&r.account_ref, &r.address, limit).into_iter().map(|p| to_pb(p, &self.store)).collect();
        Ok(Response::new(pb::ListDetectedPaymentsResponse { payments }))
    }

    type StreamDetectedPaymentsStream = EventStream;

    async fn stream_detected_payments(&self, req: Request<pb::StreamRequest>) -> Result<Response<Self::StreamDetectedPaymentsStream>, Status> {
        let mut cursor = req.into_inner().after_seq;
        let store = self.store.clone();
        let (tx, rx) = mpsc::channel(64);
        tokio::spawn(async move {
            loop {
                let batch = store.events_after(cursor, 200);
                if batch.is_empty() {
                    tokio::select! { _ = tokio::time::sleep(Duration::from_millis(500)) => {}, _ = tx.closed() => return }
                    continue;
                }
                for (seq, ty, payload) in batch {
                    let mut ev = pb::PaymentEvent { seq, r#type: ty, payment: None, wallet: None };
                    if ty == EV_SYNC {
                        let v: serde_json::Value = serde_json::from_str(&payload).unwrap_or_default();
                        ev.wallet = Some(pb::WalletStatus {
                            account_ref: v["account_ref"].as_str().unwrap_or_default().into(),
                            state: v["state"].as_i64().unwrap_or(0) as i32,
                            synced_height: v["synced_height"].as_u64().unwrap_or(0) as u32,
                            chain_tip: v["chain_tip"].as_u64().unwrap_or(0) as u32,
                            last_sync_unix: v["last_sync_unix"].as_i64().unwrap_or(0),
                            error: v["error"].as_str().unwrap_or_default().into(),
                        });
                    } else if let Ok(p) = serde_json::from_str::<PaymentRow>(&payload) {
                        ev.payment = Some(to_pb(p, &store));
                    }
                    cursor = seq;
                    if tx.send(Ok(ev)).await.is_err() {
                        return;
                    }
                }
            }
        });
        Ok(Response::new(Box::pin(ReceiverStream::new(rx))))
    }

    async fn get_payment_details(&self, req: Request<pb::PaymentRef>) -> Result<Response<pb::Payment>, Status> {
        let p = self.store.payment(&req.into_inner().payment_id).ok_or_else(|| Status::not_found("unknown payment"))?;
        Ok(Response::new(to_pb(p, &self.store)))
    }

    async fn get_sync_status(&self, _: Request<pb::SyncStatusRequest>) -> Result<Response<pb::SyncStatus>, Status> {
        Ok(Response::new(pb::SyncStatus {
            chain_tip: self.tip(),
            scanned_height: self.store.kv_get("scanned").and_then(|v| v.parse().ok()).unwrap_or(0),
            last_sync_unix: self.store.kv_get("last_sync").and_then(|v| v.parse().ok()).unwrap_or(0),
            accounts: self.store.accounts().len() as u32,
            network: self.cfg.net_name().into(),
        }))
    }
}

pub async fn serve(listen: &str, cfg: Cfg, store: Store, notify: Arc<Notify>) -> anyhow::Result<()> {
    let svc = Svc { cfg, store, notify };
    let addr = listen.parse()?;
    let shutdown = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    Server::builder().add_service(WalletScannerServer::new(svc)).serve_with_shutdown(addr, shutdown).await?;
    Ok(())
}

/// `zecpay-scanner healthcheck`: used by the Docker HEALTHCHECK.
pub async fn healthcheck(listen: &str) -> anyhow::Result<()> {
    let port = listen.rsplit(':').next().unwrap_or("50051");
    let mut c = pb::wallet_scanner_client::WalletScannerClient::connect(format!("http://127.0.0.1:{port}")).await?;
    let r = tokio::time::timeout(Duration::from_secs(3), c.health_check(pb::HealthCheckRequest {})).await??;
    if r.into_inner().ok {
        Ok(())
    } else {
        Err(anyhow::anyhow!("unhealthy"))
    }
}
