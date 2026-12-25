//! Records LMU frames and raw REST responses for tests.
//! Usage: cargo run -p lmu-reader --example capture -- <file.nmfscap> <seconds> [hz=10]

use lmu_reader::replay::CaptureWriter;
use lmu_reader::{FrameStatus, GameSource, ShmNames, ShmSource, Snapshot, rest};
use std::path::PathBuf;
use std::time::{Duration, Instant};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    let (Some(file), Some(secs)) = (args.get(1), args.get(2)) else {
        eprintln!("usage: capture <file.nmfscap> <seconds> [hz=10]");
        std::process::exit(2);
    };
    let path = PathBuf::from(file);
    let duration = Duration::from_secs(secs.parse()?);
    let hz: u64 = args.get(3).map(|s| s.parse()).transpose()?.unwrap_or(10);
    let interval = Duration::from_millis(1000 / hz.max(1));

    let client = reqwest::Client::builder().timeout(Duration::from_secs(2)).build()?;
    let mut raw = serde_json::Map::new();
    for p in rest::route_paths() {
        let body = match client.get(format!("{}{p}", rest::DEFAULT_BASE_URL)).send().await {
            Ok(r) => r.json().await.unwrap_or(serde_json::Value::Null),
            Err(_) => serde_json::Value::Null,
        };
        raw.insert(p.to_string(), body);
    }
    std::fs::write(path.with_extension("rest.json"), serde_json::to_string_pretty(&raw)?)?;

    let mut src = ShmSource::open(&ShmNames::lmu())?;
    let mut out = CaptureWriter::create(&path, interval)?;
    let mut snap = Snapshot::new();
    let (start, mut last, mut count) = (Instant::now(), None::<Instant>, 0u32);
    while start.elapsed() < duration {
        if src.next_frame(&mut snap, Duration::from_millis(200))? == FrameStatus::NewFrame
            && last.is_none_or(|t| t.elapsed() >= interval)
        {
            out.write(&snap)?;
            last = Some(Instant::now());
            count += 1;
        }
    }
    out.finish()?;
    println!("{count} frames written to {}", path.display());
    Ok(())
}
