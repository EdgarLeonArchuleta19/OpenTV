//! Generic live-page scraper used by `live-web` plugins.
//!
//! It does not execute site JavaScript: it reads the page through the same
//! NetGuard-checked fetch path as `pluginFetch`, follows a small number of
//! embeds, and turns discoverable HLS manifests into live channels. A site that
//! hides its stream behind JS/DRM still needs a dedicated `kino-js` plugin with
//! a `live()` export.

use std::collections::HashSet;
use std::sync::OnceLock;
use std::time::Duration;

use futures_util::future::join_all;
use regex::Regex;
use serde_json::{json, Value};
use url::Url;

use crate::dnsx::Dnsx;
use crate::safe_http::{self, FetchOptions};

const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_EMBEDS: usize = 3;
const MAX_CHANNELS: usize = 24;
const USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 OpenTV/2";

static HLS_RE: OnceLock<Regex> = OnceLock::new();
static EMBED_RE: OnceLock<Regex> = OnceLock::new();
static TITLE_RE: OnceLock<Regex> = OnceLock::new();
static OG_TITLE_RE: OnceLock<Regex> = OnceLock::new();
static OG_IMAGE_RE: OnceLock<Regex> = OnceLock::new();
static H1_RE: OnceLock<Regex> = OnceLock::new();
static TAG_RE: OnceLock<Regex> = OnceLock::new();

fn hls_re() -> &'static Regex {
    HLS_RE.get_or_init(|| {
        Regex::new(r"(?i)([a-z0-9_\-./:%?&+~#\\]{1,}\.m3u8(?:[?#][a-z0-9_\-./:%?&=+~#\\]*)?)")
            .expect("hls regex")
    })
}

fn embed_re() -> &'static Regex {
    EMBED_RE.get_or_init(|| {
        Regex::new(r#"(?is)<iframe[^>]+src\s*=\s*["']([^"']+)["']|(?:src|url|file)\s*[:=]\s*["']([^"']+\.(?:html?|php|shtml)[^"']*)["']"#)
            .expect("embed regex")
    })
}

fn title_re() -> &'static Regex {
    TITLE_RE.get_or_init(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").expect("title regex"))
}
fn og_title_re() -> &'static Regex {
    OG_TITLE_RE.get_or_init(|| {
        Regex::new(r#"(?is)<meta[^>]+(?:property|name)\s*=\s*["']og:title["'][^>]+content\s*=\s*["']([^"']+)["']"#)
            .expect("og title regex")
    })
}
fn og_image_re() -> &'static Regex {
    OG_IMAGE_RE.get_or_init(|| {
        Regex::new(r#"(?is)<meta[^>]+(?:property|name)\s*=\s*["']og:image["'][^>]+content\s*=\s*["']([^"']+)["']"#)
            .expect("og image regex")
    })
}
fn h1_re() -> &'static Regex {
    H1_RE.get_or_init(|| Regex::new(r"(?is)<h1[^>]*>(.*?)</h1>").expect("h1 regex"))
}
fn tag_re() -> &'static Regex {
    TAG_RE.get_or_init(|| Regex::new(r"(?s)<[^>]+>").expect("tag regex"))
}

fn decode_entities(raw: &str) -> String {
    raw.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

fn unescape_body(body: &str) -> String {
    decode_entities(
        &body
            .replace("\\/", "/")
            .replace("\\u002F", "/")
            .replace("\\u002f", "/")
            .replace("\\u003A", ":")
            .replace("\\u003a", ":"),
    )
}

fn normalize_url(raw: &str, base: &Url) -> Option<String> {
    let mut s = raw.trim().trim_matches(|c| c == '\'' || c == '"' || c == ')' || c == ',' || c == ';');
    if s.is_empty() || s.len() > 2048 || s.starts_with("data:") || s.starts_with("javascript:") {
        return None;
    }
    let protocol_relative;
    if s.starts_with("//") {
        protocol_relative = if base.scheme() == "https" {
            format!("https:{s}")
        } else {
            format!("http:{s}")
        };
        s = &protocol_relative;
    }
    let joined = base.join(s).ok()?;
    if joined.scheme() != "http" && joined.scheme() != "https" {
        return None;
    }
    Some(joined.to_string())
}

/// Expects text already passed through `unescape_body` (done once per page).
fn extract_hls(text: &str, base: &Url) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for cap in hls_re().captures_iter(text) {
        let Some(raw) = cap.get(1) else { continue };
        if let Some(url) = normalize_url(raw.as_str(), base) {
            if seen.insert(url.clone()) {
                out.push(url);
            }
        }
    }
    out
}

/// Expects text already passed through `unescape_body`.
fn extract_embeds(text: &str, base: &Url) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for cap in embed_re().captures_iter(text) {
        let raw = cap.get(1).or_else(|| cap.get(2));
        let Some(raw) = raw else { continue };
        let raw_s = raw.as_str();
        if hls_re().is_match(raw_s) {
            continue;
        }
        if let Some(url) = normalize_url(raw_s, base) {
            if seen.insert(url.clone()) {
                out.push(url);
            }
        }
    }
    out.truncate(MAX_EMBEDS);
    out
}

fn clean_text(raw: &str) -> String {
    let no_tags = tag_re().replace_all(raw, " ").to_string();
    let mut out = String::new();
    let mut space = false;
    for ch in decode_entities(&no_tags).chars() {
        if ch.is_whitespace() {
            if !space {
                out.push(' ');
                space = true;
            }
        } else {
            out.push(ch);
            space = false;
        }
    }
    out.trim().chars().take(90).collect::<String>().trim().to_string()
}

/// Expects text already passed through `unescape_body`.
fn site_title(text: &str, base: &Url) -> String {
    for re in [og_title_re(), title_re(), h1_re()] {
        if let Some(cap) = re.captures(text) {
            if let Some(m) = cap.get(1) {
                let value = clean_text(m.as_str());
                if !value.is_empty() {
                    return value;
                }
            }
        }
    }
    base.host_str().unwrap_or("En vivo").to_string()
}

fn event_hint(url: &str) -> String {
    let Ok(parsed) = Url::parse(url) else { return String::new() };
    let skip = [
        "live", "hls", "stream", "master", "index", "video", "embed", "channel", "player", "m3u8", "playlist",
    ];
    for segment in parsed.path_segments().into_iter().flatten().rev() {
        let clean = segment
            .split('.')
            .next()
            .unwrap_or(segment)
            .replace(['-', '_', '+'], " ")
            .trim()
            .to_lowercase();
        if clean.len() < 4 || skip.contains(&clean.as_str()) || clean.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        return clean
            .split_whitespace()
            .map(|w| {
                let mut cs = w.chars();
                match cs.next() {
                    Some(c) => c.to_uppercase().collect::<String>() + cs.as_str(),
                    None => String::new(),
                }
            })
            .collect::<Vec<_>>()
            .join(" ");
    }
    String::new()
}

fn group_for(text: &str) -> String {
    let lower = text.to_lowercase();
    let sports = [
        "futbol", "fútbol", "deporte", "deportes", "sport", "soccer", "football", "nba", "mlb", "boxeo", "tenis", "formula",
        "f1", "lucha", "ufc",
    ];
    if sports.iter().any(|k| lower.contains(k)) {
        "Deportes".to_string()
    } else {
        "En vivo".to_string()
    }
}

async fn fetch_body(dns: &Dnsx, url: &str, allow_lan: bool, timeout: Duration) -> Result<(String, String), String> {
    let mut opts = FetchOptions::new(dns, allow_lan, timeout);
    opts.user_agent = Some(USER_AGENT.to_string());
    opts.headers.insert(
        reqwest::header::ACCEPT,
        reqwest::header::HeaderValue::from_static("text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8"),
    );
    let mut resp = safe_http::fetch_url(url, opts).await?;
    if !resp.status().is_success() {
        return Err(format!("La página respondió {}", resp.status().as_u16()));
    }
    let final_url = resp.url().to_string();
    let mut bytes = Vec::with_capacity(64 * 1024);
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > MAX_BODY_BYTES {
            break;
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok((final_url, String::from_utf8_lossy(&bytes).to_string()))
}

/// 32-bit FNV-1a over UTF-16 code units, same as `liveChannelId` on PC and Android,
/// so a channel keeps its id when the page reorders its streams.
fn fnv1a(s: &str) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for unit in s.encode_utf16() {
        h ^= u32::from(unit);
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

fn error(msg: &str) -> Value {
    json!({ "returnValue": false, "errorText": msg, "errorCode": 1, "channels": [] })
}

/// RPC entry point: `{ url, allowLan?, timeoutMs? }` -> `{ channels, finalUrl }`.
pub async fn live_sources(dns: &Dnsx, params: &Value) -> Value {
    let url = params["url"].as_str().unwrap_or("").trim().to_string();
    if url.is_empty() {
        return error("Falta la URL de la página");
    }
    let allow_lan = params["allowLan"].as_bool().unwrap_or(false)
        || params["allowLan"].as_str() == Some("true");
    let timeout_ms = params["timeoutMs"].as_u64().unwrap_or(12_000).clamp(1500, 20_000);
    let timeout = Duration::from_millis(timeout_ms);

    let (final_url, body) = match fetch_body(dns, &url, allow_lan, timeout).await {
        Ok(v) => v,
        Err(e) => return error(&e),
    };
    let Ok(base) = Url::parse(&final_url) else {
        return error("La página final no tiene una URL válida");
    };

    // Unescape once: the body can be up to 2 MB and every extractor needs the same text.
    let text = unescape_body(&body);
    drop(body);
    let mut hls = extract_hls(&text, &base);
    let embeds = extract_embeds(&text, &base);

    // Embeds load in parallel so a slow iframe does not stack its timeout on the others.
    let embed_timeout = timeout.min(Duration::from_millis(8_000));
    let embed_results = join_all(embeds.iter().map(|embed| async move {
        let (embed_url, embed_body) = fetch_body(dns, embed, allow_lan, embed_timeout).await.ok()?;
        let embed_base = Url::parse(&embed_url).ok()?;
        Some(extract_hls(&unescape_body(&embed_body), &embed_base))
    }))
    .await;
    for found in embed_results.into_iter().flatten() {
        hls.extend(found);
    }

    let mut seen = HashSet::new();
    hls.retain(|u| seen.insert(u.clone()));
    hls.truncate(MAX_CHANNELS);

    let label = site_title(&text, &base);
    let logo = og_image_re()
        .captures(&text)
        .and_then(|c| c.get(1))
        .and_then(|m| normalize_url(m.as_str(), &base));
    let group = group_for(&format!("{} {}", label, final_url));
    let origin = format!("{}://{}", base.scheme(), base.host_str().unwrap_or_default());
    let headers = json!({
        "Referer": final_url,
        "Origin": origin,
        "User-Agent": USER_AGENT,
    });

    let channels: Vec<Value> = hls
        .iter()
        .enumerate()
        .map(|(idx, stream_url)| {
            let hint = event_hint(stream_url);
            let name = if hint.is_empty() {
                if idx == 0 { label.clone() } else { format!("{} · {}", label, idx + 1) }
            } else {
                format!("{} · {}", label, hint)
            };
            json!({
                "id": format!("live_{}_{:08x}", base.host_str().unwrap_or("site"), fnv1a(stream_url)),
                "name": name,
                "url": stream_url,
                "logo": logo,
                "group": group,
                "tvgId": "",
                "tvgName": name,
                "epgUrl": "",
                "userAgent": USER_AGENT,
                "referrer": final_url,
                "headers": headers,
            })
        })
        .collect();

    json!({
        "returnValue": true,
        "channels": channels,
        "finalUrl": final_url,
        "errorText": if channels.is_empty() { "No se encontraron transmisiones HLS en la página" } else { "" },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_escaped_hls_and_embeds() {
        let base = Url::parse("https://deportes.example/live").unwrap();
        let body = r#"
          <title>Fútbol en vivo</title>
          <script>window.src="https:\/\/cdn.example\/eventos\/barca-real\/master.m3u8?token=1";</script>
          <iframe src="/embed/partido.html"></iframe>
        "#;
        let text = unescape_body(body);
        let hls = extract_hls(&text, &base);
        assert_eq!(hls, vec!["https://cdn.example/eventos/barca-real/master.m3u8?token=1"]);
        let embeds = extract_embeds(&text, &base);
        assert_eq!(embeds, vec!["https://deportes.example/embed/partido.html"]);
        assert_eq!(site_title(&text, &base), "Fútbol en vivo");
        assert_eq!(group_for("Fútbol en vivo"), "Deportes");
        assert_eq!(event_hint(&hls[0]), "Barca Real");
    }

    #[test]
    fn ignores_non_http_urls() {
        let base = Url::parse("https://example.com/ver").unwrap();
        let body = r#"<script>u="javascript:alert(1)";v="/x.m3u8";w="data:application/x";</script>"#;
        assert_eq!(extract_hls(&unescape_body(body), &base), vec!["https://example.com/x.m3u8"]);
    }

    #[test]
    fn unquoted_attribute_does_not_leak_into_url() {
        let base = Url::parse("https://example.com/ver").unwrap();
        let body = r#"<video src=https://cdn.example/a/live.m3u8>"#;
        assert_eq!(extract_hls(&unescape_body(body), &base), vec!["https://cdn.example/a/live.m3u8"]);
    }

    #[test]
    fn fnv1a_matches_reference_values() {
        // Shared with liveChannelId() in liveTv.ts and LiveChannelId.kt.
        assert_eq!(fnv1a(""), 0x811c_9dc5);
        assert_eq!(fnv1a("a"), 0xe40c_292c);
    }
}
