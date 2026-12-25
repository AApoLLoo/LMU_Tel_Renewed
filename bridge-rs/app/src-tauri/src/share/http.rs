//! HTTP inside a link: each request has its own stream, so that a slow one never holds the others.

use axum::Router;
use axum::body::Body;
use axum::http::{Request, Response, StatusCode};
use http_body_util::BodyExt;
use hyper::body::Bytes;
use hyper_util::rt::TokioIo;
use hyper_util::service::TowerToHyperService;
use iroh::endpoint::Connection;

type BoxError = Box<dyn std::error::Error + Send + Sync>;

/// Answers a friend's requests until the link closes.
pub async fn serve(conn: Connection, router: Router) {
    while let Ok((send, recv)) = conn.accept_bi().await {
        let service = TowerToHyperService::new(router.clone());
        tokio::spawn(async move {
            let io = TokioIo::new(tokio::io::join(recv, send));
            let _ = hyper::server::conn::http1::Builder::new().serve_connection(io, service).with_upgrades().await;
        });
    }
}

/// Sends `req` through the link. An answer that switches to a WebSocket is carried on both sides.
pub async fn send(conn: &Connection, req: Request<Body>) -> Result<Response<Body>, BoxError> {
    send_until(conn, req, std::future::pending()).await
}

/// The same; the WebSocket is closed when `cut` ends.
pub async fn send_until(conn: &Connection, mut req: Request<Body>, cut: impl Future<Output = ()> + Send + 'static) -> Result<Response<Body>, BoxError> {
    let (send, recv) = conn.open_bi().await?;
    let (mut sender, http) = hyper::client::conn::http1::handshake(TokioIo::new(tokio::io::join(recv, send))).await?;
    tokio::spawn(http.with_upgrades());
    let here = hyper::upgrade::on(&mut req);
    let mut res = sender.send_request(req).await?;
    if res.status() == StatusCode::SWITCHING_PROTOCOLS {
        let there = hyper::upgrade::on(&mut res);
        tokio::spawn(async move {
            if let (Ok(a), Ok(b)) = tokio::join!(here, there) {
                let (mut a, mut b) = (TokioIo::new(a), TokioIo::new(b));
                tokio::select! {
                    _ = tokio::io::copy_bidirectional(&mut a, &mut b) => {}
                    _ = cut => {}
                }
            }
        });
    }
    Ok(res.map(Body::new))
}

/// A whole answer of at most `limit` bytes.
pub async fn get(conn: &Connection, path: &str, token: &str, limit: usize) -> Result<Bytes, BoxError> {
    let req = Request::get(path).header("host", super::proxy::HOST).header("authorization", format!("Bearer {token}")).body(Body::empty())?;
    whole(send(conn, req).await?, limit).await
}

pub async fn post(conn: &Connection, path: &str, body: Vec<u8>, limit: usize) -> Result<Bytes, BoxError> {
    let req = Request::post(path).header("host", super::proxy::HOST).body(Body::from(body))?;
    whole(send(conn, req).await?, limit).await
}

async fn whole(res: Response<Body>, limit: usize) -> Result<Bytes, BoxError> {
    if res.status() != StatusCode::OK {
        return Err(format!("status {}", res.status()).into());
    }
    Ok(http_body_util::Limited::new(res.into_body(), limit).collect().await?.to_bytes())
}
