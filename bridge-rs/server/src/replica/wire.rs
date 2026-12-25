//! What the PCs of a race say to each other, as bytes that the app carries.

use super::{LogId, NO_SNAPSHOT, NodeId, PcInfo, Peers, Raft, Snapshot, Types, Vote, invalid};
use openraft::errors::{RPCError, ReplicationClosed, StreamingError, Unreachable};
use openraft::network::v2::RaftNetworkV2;
use openraft::network::{RPCOption, RaftNetworkFactory};
use openraft::raft::{AppendEntriesRequest, AppendError, AppendResult, ConflictHint, SnapshotResponse, TransferLeaderRequest, TransferLeaderResponse, VoteRequest, VoteResponse};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::Duration;

#[derive(Serialize, Deserialize)]
struct Call {
    race: String,
    /// A PC that took a new copy has a new number: what was meant for the old one is not for it.
    to: NodeId,
    ask: Ask,
}

#[derive(Serialize, Deserialize)]
enum Ask {
    Append(AppendEntriesRequest<Types>),
    Vote(VoteRequest<Types>),
    PreVote(VoteRequest<Types>),
    Transfer(TransferLeaderRequest<Types>),
}

#[derive(Serialize, Deserialize)]
enum Answer {
    Append(Appended),
    Vote(VoteResponse<Types>),
    Transfer(TransferLeaderResponse<Types>),
    /// Not this race, not this number, or stopping.
    No(String),
}

/// `AppendResult`, which cannot be written as bytes.
#[derive(Serialize, Deserialize)]
enum Appended {
    Upto(Option<LogId>),
    Conflict(LogId, Option<Vec<LogId>>),
    HigherVote(Vote),
}

impl From<AppendResult<Types>> for Appended {
    fn from(r: AppendResult<Types>) -> Self {
        match r {
            Ok(upto) => Appended::Upto(upto),
            Err(AppendError::Conflict { log_id, hint }) => Appended::Conflict(log_id, hint.map(|h| h.log_ids)),
            Err(AppendError::HigherVote(v)) => Appended::HigherVote(v),
        }
    }
}

impl From<Appended> for AppendResult<Types> {
    fn from(a: Appended) -> Self {
        match a {
            Appended::Upto(upto) => Ok(upto),
            Appended::Conflict(log_id, hint) => Err(AppendError::Conflict { log_id, hint: hint.map(ConflictHint::new) }),
            Appended::HigherVote(v) => Err(AppendError::HigherVote(v)),
        }
    }
}

pub(super) async fn answer(raft: &Raft, race: &str, me: NodeId, body: &[u8]) -> Vec<u8> {
    let answer = match postcard::from_bytes::<Call>(body) {
        Ok(c) if c.race == race && c.to == me => hear(raft, c.ask).await.unwrap_or_else(Answer::No),
        Ok(_) => Answer::No("another race, or an old copy".into()),
        Err(e) => Answer::No(e.to_string()),
    };
    postcard::to_stdvec(&answer).unwrap_or_default()
}

async fn hear(raft: &Raft, ask: Ask) -> Result<Answer, String> {
    Ok(match ask {
        Ask::Append(r) => Answer::Append(raft.append_entries(r).await.map_err(|e| e.to_string())?.into()),
        Ask::Vote(r) => Answer::Vote(raft.vote(r).await.map_err(|e| e.to_string())?),
        Ask::PreVote(r) => Answer::Vote(raft.pre_vote(r).await.map_err(|e| e.to_string())?),
        Ask::Transfer(r) => Answer::Transfer(raft.handle_transfer_leader(r).await.map_err(|e| e.to_string())?),
    })
}

#[derive(Clone)]
pub(super) struct Links {
    pub race: String,
    pub peers: Arc<dyn Peers>,
}

pub(super) struct ToPc {
    links: Links,
    to: NodeId,
    pc: PcInfo,
}

impl RaftNetworkFactory<Types> for Links {
    type Network = ToPc;

    async fn new_client(&mut self, to: NodeId, pc: &PcInfo) -> ToPc {
        ToPc { links: self.clone(), to, pc: pc.clone() }
    }
}

type Rpc<T> = Result<T, RPCError<Types>>;

impl ToPc {
    async fn ask(&self, ask: Ask, wait: Duration) -> Rpc<Answer> {
        let away = |e: String| RPCError::Unreachable(Unreachable::from_string(e));
        let call = postcard::to_stdvec(&Call { race: self.links.race.clone(), to: self.to, ask }).map_err(|e| away(e.to_string()))?;
        let answer = tokio::time::timeout(wait, self.links.peers.call(&self.pc, call)).await;
        let answer = answer.map_err(|e| away(e.to_string()))?.map_err(|e| away(e.to_string()))?;
        match postcard::from_bytes(&answer).map_err(|e| away(invalid(e).to_string()))? {
            Answer::No(why) => Err(away(why)),
            a => Ok(a),
        }
    }
}

fn odd<T>() -> Rpc<T> {
    Err(RPCError::Unreachable(Unreachable::from_string("not the answer to this question")))
}

impl RaftNetworkV2<Types> for ToPc {
    type SnapshotData = ();

    async fn append_entries(&mut self, r: AppendEntriesRequest<Types>, option: RPCOption) -> Rpc<AppendResult<Types>> {
        // openraft gives an entry as long as a heartbeat: too short for laps on a home connection.
        let wait = if r.entries.is_empty() { option.hard_ttl() } else { Duration::from_secs(10) };
        let Answer::Append(a) = self.ask(Ask::Append(r), wait).await? else { return odd() };
        Ok(a.into())
    }

    async fn vote(&mut self, r: VoteRequest<Types>, option: RPCOption) -> Rpc<VoteResponse<Types>> {
        let Answer::Vote(v) = self.ask(Ask::Vote(r), option.hard_ttl()).await? else { return odd() };
        Ok(v)
    }

    async fn pre_vote(&mut self, r: VoteRequest<Types>, option: RPCOption) -> Rpc<VoteResponse<Types>> {
        let Answer::Vote(v) = self.ask(Ask::PreVote(r), option.hard_ttl()).await? else { return odd() };
        Ok(v)
    }

    async fn transfer_leader(&mut self, r: TransferLeaderRequest<Types>, option: RPCOption) -> Rpc<TransferLeaderResponse<Types>> {
        let Answer::Transfer(t) = self.ask(Ask::Transfer(r), option.hard_ttl()).await? else { return odd() };
        Ok(t)
    }

    /// The PC takes a whole copy by itself when it sees that it is too late.
    async fn full_snapshot(
        &mut self,
        _: Vote,
        _: Snapshot,
        _: impl Future<Output = ReplicationClosed> + openraft::OptionalSend + 'static,
        _: RPCOption,
    ) -> Result<SnapshotResponse<Types>, StreamingError<Types>> {
        Err(StreamingError::Unreachable(Unreachable::from_string(NO_SNAPSHOT)))
    }
}

