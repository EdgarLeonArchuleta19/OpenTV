use std::collections::HashMap;
use std::time::Duration;

use base64::Engine;
use reqwest::header::{HeaderValue, RANGE};
use serde_json::{json, Value};

use crate::dnsx::Dnsx;
use crate::plugin_fetch::plugin_fetch;
use crate::proxy::ProxyStore;
use crate::safe_http::{fetch_url, header_map_from, FetchOptions};

const DEFAULT_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

fn looks_like_media_file(u: &str) -> bool {
    let path = u.split(['?', '#']).next().unwrap_or("").to_ascii_lowercase();
    let exts = [
        ".mp4", ".m4v", ".mkv", ".webm", ".avi", ".mov", ".ts", ".m2ts", ".m3u8", ".mpd",
    ];
    exts.iter().any(|ext| path.ends_with(ext)) && !path.contains("/resolve/")
}

/// Same rule as `isRefusalStatus` on PC (`mediaCompat.ts`) and Android (`OpenTvPlayer.kt`):
/// expired links, missing files, rate limits and server errors.
pub fn is_refusal_status(status: u16) -> bool {
    matches!(status, 401 | 403 | 404 | 410 | 429) || status >= 500
}

/// Refusal verdict of a `pluginFetch` Range probe, matching the clients' former
/// separate check: a refusal status or a transport timeout/network error. A
/// NetGuard block (`host_not_allowed`) is not the server's answer, so it is not
/// a refusal (the normal path reports it).
pub fn probe_refused(status: u16, code: &str) -> bool {
    if code == "host_not_allowed" {
        return false;
    }
    is_refusal_status(status) || code == "timeout" || code == "network"
}

/// Result of the first-bytes probe of a source URL.
struct Probe {
    url: String,
    content_type: String,
    sniffed_hls: bool,
    /// Final HTTP status (0 when not probed or on transport failure).
    status: u16,
    refused: bool,
}

fn starts_with_extm3u(head: &[u8]) -> bool {
    let head = &head[..head.len().min(64)];
    String::from_utf8_lossy(head)
        .trim_start_matches('\u{feff}')
        .trim_start()
        .starts_with("#EXTM3U")
}

/// One Range request that both follows redirects / sniffs the playlist AND
/// answers "is this source refused?", so clients skip their own refusal round
/// trip. Uses `pluginFetch` so the verdict is identical to the old separate
/// check (same timeout, IPv4-first retries and error codes). Media-looking URLs
/// keep their original URL (no redirect rewrite), as `follow_redirects` does.
async fn probe_source(
    dns: &Dnsx,
    target_url: &str,
    headers: &HashMap<String, String>,
    allow_lan: bool,
) -> Probe {
    let mut req_headers = serde_json::Map::new();
    for (k, v) in headers {
        req_headers.insert(k.clone(), Value::String(v.clone()));
    }
    req_headers.insert("Range".to_string(), Value::String("bytes=0-63".to_string()));
    let res = plugin_fetch(
        dns,
        &json!({
            "url": target_url,
            "method": "GET",
            "headers": req_headers,
            "maxBytes": 64,
            "timeoutMs": 7000,
            "allowLan": allow_lan,
        }),
    )
    .await;
    let status = res["status"].as_u64().unwrap_or(0).min(u16::MAX as u64) as u16;
    let code = res["code"].as_str().unwrap_or("");
    // A LAN source the user allowed is never declared refused (same as PC).
    let refused = !allow_lan && probe_refused(status, code);
    if status == 0 || looks_like_media_file(target_url) {
        return Probe {
            url: target_url.to_string(),
            content_type: String::new(),
            sniffed_hls: false,
            status,
            refused,
        };
    }
    let final_url = res["url"]
        .as_str()
        .filter(|u| !u.is_empty())
        .unwrap_or(target_url);
    let content_type = res["headers"]["content-type"]
        .as_str()
        .unwrap_or("")
        .to_ascii_lowercase();
    let sniffed_hls = (200..300).contains(&status)
        && !content_type.contains("mpegurl")
        && res["base64"]
            .as_str()
            .and_then(|b| base64::engine::general_purpose::STANDARD.decode(b).ok())
            .is_some_and(|bytes| starts_with_extm3u(&bytes));
    Probe {
        url: final_url.to_string(),
        content_type,
        sniffed_hls,
        status,
        refused,
    }
}

async fn follow_redirects(
    dns: &Dnsx,
    target_url: &str,
    base_url: &str,
    headers: &HashMap<String, String>,
    allow_lan: bool,
) -> Probe {
    let unprobed = |url: String| Probe {
        url,
        content_type: String::new(),
        sniffed_hls: false,
        status: 0,
        refused: false,
    };
    if !(target_url.starts_with("http://") || target_url.starts_with("https://"))
        || (!base_url.is_empty() && target_url.starts_with(base_url))
        || looks_like_media_file(target_url)
    {
        return unprobed(target_url.to_string());
    }

    let mut current = target_url.to_string();
    let mut detected_ct = String::new();
    let mut sniffed_hls = false;

    let mut hmap = header_map_from(headers);
    hmap.insert(RANGE, HeaderValue::from_static("bytes=0-63"));
    let mut opts = FetchOptions::new(dns, allow_lan, Duration::from_millis(4500));
    opts.headers = hmap;
    opts.user_agent = Some(DEFAULT_UA.to_string());

    // `fetch_url` checks NetGuard on every redirect hop and pins the validated
    // IP, so an open-source URL cannot bounce into the router or loopback.
    let Ok(mut resp) = fetch_url(&current, opts).await else {
        return unprobed(current);
    };
    current = resp.url().to_string();
    let status = resp.status().as_u16();

    if let Some(ct) = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
    {
        detected_ct = ct.to_ascii_lowercase();
    }
    // Sniff the first bytes for `#EXTM3U` so obfuscated HLS playlists
    // served as `.txt`, `.png`, or extensionless `text/plain` still play via hls.js.
    if resp.status().is_success() && !detected_ct.contains("mpegurl") {
        if let Ok(Ok(Some(chunk))) =
            tokio::time::timeout(Duration::from_millis(1200), resp.chunk()).await
        {
            sniffed_hls = starts_with_extm3u(&chunk);
        }
    }

    Probe {
        url: current,
        content_type: detected_ct,
        sniffed_hls,
        status,
        refused: is_refusal_status(status),
    }
}

/// Port of `resolveExternal` from `service/index.js` & `OpenTvService.java`.
pub async fn resolve_external(
    dns: &Dnsx,
    proxy: &ProxyStore,
    base_url: &str,
    params: &Value,
) -> Result<Value, String> {
    let raw_url = params["url"].as_str().unwrap_or("");
    if !(raw_url.starts_with("http://") || raw_url.starts_with("https://")) {
        return Err("La fuente no tiene un enlace http(s) válido".to_string());
    }

    let mut headers = HashMap::new();
    if let Some(obj) = params["headers"].as_object() {
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                if !k.contains(['\r', '\n']) && !s.contains(['\r', '\n']) {
                    headers.insert(k.clone(), s.to_string());
                }
            }
        }
    }
    let allow_lan = params["allowLan"].as_bool().unwrap_or(false)
        || params["allowLan"].as_str() == Some("true");
    let has_headers = !headers.is_empty();
    let force_proxy = params["forceProxy"].as_bool().unwrap_or(false)
        || params["forceProxy"].as_str() == Some("true");
    let use_proxy = has_headers || force_proxy;

    // `checkRefused` (Android): one probe answers both "where does it really
    // point" and "is it refused", replacing the client's separate Range check.
    let check_refused = params["checkRefused"].as_bool().unwrap_or(false)
        || params["checkRefused"].as_str() == Some("true");
    let local = !base_url.is_empty() && raw_url.starts_with(base_url);
    let probe = if check_refused && !local {
        probe_source(dns, raw_url, &headers, allow_lan).await
    } else {
        follow_redirects(dns, raw_url, base_url, &headers, allow_lan).await
    };
    let (status, refused) = (probe.status, probe.refused);
    if refused && check_refused {
        // Android skips to the next source; nothing to proxy. (PC keeps its own
        // parallel check, so it still gets the usual response with `refused`.)
        return Ok(json!({
            "url": probe.url,
            "resolvedUrl": probe.url,
            "proxyPath": probe.url,
            "isHls": false,
            "mime": "video/mp4",
            "status": status,
            "refused": true
        }));
    }
    let (url, detected_ct, sniffed_hls) = (probe.url, probe.content_type, probe.sniffed_hls);
    let probe_name = format!(
        "{} {}",
        params["name"].as_str().unwrap_or(""),
        url.split('?').next().unwrap_or("")
    )
    .to_ascii_lowercase();

    let is_hls = probe_name.contains(".m3u8") || detected_ct.contains("mpegurl") || sniffed_hls;
    if is_hls {
        if !use_proxy {
            return Ok(json!({
                "url": url,
                "resolvedUrl": url,
                "proxyPath": url,
                "isHls": true,
                "mime": "application/vnd.apple.mpegurl",
                "status": status,
                "refused": false
            }));
        }
        let token = proxy
            .add_media(url.clone(), headers, allow_lan)
            .await
            .map_err(|e| e)?;
        let proxy_path = format!("{base_url}/media/{token}/stream.m3u8");
        return Ok(json!({
            "url": url,
            "resolvedUrl": url,
            "proxyPath": proxy_path,
            "token": token,
            "isHls": true,
            "mime": "application/vnd.apple.mpegurl",
            "status": status,
            "refused": false
        }));
    }

    let (proxy_path, media_token) = if use_proxy {
        let token = proxy
            .add_media(url.clone(), headers, allow_lan)
            .await
            .map_err(|e| e)?;
        (format!("{base_url}/media/{token}/stream.mp4"), token)
    } else {
        (url.clone(), String::new())
    };

    Ok(json!({
        "url": url,
        "resolvedUrl": url,
        "proxyPath": proxy_path,
        "token": media_token,
        "mime": "video/mp4",
        "isHls": false,
        "status": status,
        "refused": false
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refusal_statuses_match_clients() {
        for s in [401, 403, 404, 410, 429, 500, 503] {
            assert!(is_refusal_status(s), "{s}");
        }
        for s in [0, 200, 206, 301, 400, 416] {
            assert!(!is_refusal_status(s), "{s}");
        }
    }

    #[test]
    fn probe_refused_mapping() {
        assert!(probe_refused(403, ""));
        assert!(probe_refused(0, "timeout"));
        assert!(probe_refused(0, "network"));
        assert!(!probe_refused(0, "host_not_allowed"));
        assert!(!probe_refused(206, ""));
        assert!(!probe_refused(200, ""));
    }

    #[test]
    fn extm3u_sniff() {
        assert!(starts_with_extm3u(b"\xef\xbb\xbf  #EXTM3U\n#EXT-X-VERSION:3"));
        assert!(starts_with_extm3u(b"#EXTM3U"));
        assert!(!starts_with_extm3u(b"\x00\x00\x00\x18ftypmp4"));
    }
}
