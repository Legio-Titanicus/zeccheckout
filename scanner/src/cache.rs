//! A SQLite-backed compact-block cache (the block cache database required by the ТЗ §11.7).
//! It only holds blocks between download and scanning, so it is safe to delete at any time.
use std::fmt;
use std::ops::Range;
use std::path::Path;
use std::sync::Mutex;

use async_trait::async_trait;
use prost::Message;
use rusqlite::{params, Connection};
use zcash_client_backend::data_api::chain::{error::Error, BlockCache, BlockSource};
use zcash_client_backend::data_api::scanning::ScanRange;
use zcash_client_backend::proto::compact_formats::CompactBlock;
use zcash_protocol::consensus::BlockHeight;

#[derive(Debug)]
pub struct CacheError(pub String);
impl fmt::Display for CacheError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "block cache: {}", self.0)
    }
}
impl std::error::Error for CacheError {}
impl From<rusqlite::Error> for CacheError {
    fn from(e: rusqlite::Error) -> Self {
        CacheError(e.to_string())
    }
}

pub struct SqlBlockCache(Mutex<Connection>);

impl SqlBlockCache {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, CacheError> {
        let c = Connection::open(path)?;
        c.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS blocks (height INTEGER PRIMARY KEY, data BLOB NOT NULL);")?;
        Ok(Self(Mutex::new(c)))
    }
    fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }
}

impl BlockSource for SqlBlockCache {
    type Error = CacheError;

    fn with_blocks<F, W>(&self, from: Option<BlockHeight>, limit: Option<usize>, mut f: F) -> Result<(), Error<W, CacheError>>
    where
        F: FnMut(CompactBlock) -> Result<(), Error<W, CacheError>>,
    {
        let rows: Vec<Vec<u8>> = {
            let c = self.conn();
            let mut st = c
                .prepare("SELECT data FROM blocks WHERE height >= ?1 ORDER BY height LIMIT ?2")
                .map_err(|e| Error::BlockSource(e.into()))?;
            let it = st
                .query_map(params![from.map(u32::from).unwrap_or(0), limit.map(|l| l as i64).unwrap_or(-1)], |r| r.get(0))
                .map_err(|e| Error::BlockSource(e.into()))?;
            it.collect::<Result<_, _>>().map_err(|e: rusqlite::Error| Error::BlockSource(e.into()))?
        };
        for data in rows {
            let b = CompactBlock::decode(&data[..]).map_err(|e| Error::BlockSource(CacheError(e.to_string())))?;
            f(b)?;
        }
        Ok(())
    }
}

fn span(r: &Range<BlockHeight>) -> (u32, u32) {
    (u32::from(r.start), u32::from(r.end))
}

#[async_trait]
impl BlockCache for SqlBlockCache {
    fn get_tip_height(&self, range: Option<&ScanRange>) -> Result<Option<BlockHeight>, CacheError> {
        let (lo, hi) = range.map(|r| span(&r.block_range())).unwrap_or((0, u32::MAX));
        let h: Option<i64> = self.conn().query_row("SELECT MAX(height) FROM blocks WHERE height >= ?1 AND height < ?2", params![lo, hi], |r| r.get(0))?;
        Ok(h.map(|h| BlockHeight::from_u32(h as u32)))
    }

    async fn read(&self, range: &ScanRange) -> Result<Vec<CompactBlock>, CacheError> {
        let (lo, hi) = span(&range.block_range());
        let c = self.conn();
        let mut st = c.prepare("SELECT data FROM blocks WHERE height >= ?1 AND height < ?2 ORDER BY height")?;
        let rows: Vec<Vec<u8>> = st.query_map(params![lo, hi], |r| r.get(0))?.collect::<Result<_, _>>()?;
        rows.into_iter().map(|d| CompactBlock::decode(&d[..]).map_err(|e| CacheError(e.to_string()))).collect()
    }

    async fn insert(&self, blocks: Vec<CompactBlock>) -> Result<(), CacheError> {
        let mut c = self.conn();
        let tx = c.transaction()?;
        for b in blocks {
            tx.execute("INSERT OR REPLACE INTO blocks (height, data) VALUES (?1, ?2)", params![b.height as i64, b.encode_to_vec()])?;
        }
        tx.commit()?;
        Ok(())
    }

    async fn delete(&self, range: ScanRange) -> Result<(), CacheError> {
        let (lo, hi) = span(&range.block_range());
        self.conn().execute("DELETE FROM blocks WHERE height >= ?1 AND height < ?2", params![lo, hi])?;
        Ok(())
    }
}
