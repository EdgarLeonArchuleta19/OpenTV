//! Automatic subtitle translation (SRT / WebVTT → target language, Spanish by default).
//!
//! Fetches an external or local subtitle, preserves every cue's exact timestamps, translates
//! the dialogue text in bounded parallel batches via Google Translate's public endpoint, and
//! serves the resulting UTF-8 SRT at `/subtr/<token>.srt` with an in-memory LRU cache.

use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::http::{header, StatusCode};
use axum::response::Response;
use rand::RngCore;
use serde_json::{json, Value};
use tokio::sync::{RwLock, Semaphore};

use crate::dnsx::Dnsx;
use crate::safe_http::{fetch_url, FetchOptions};

const MAX_SUB_BYTES: usize = 5 * 1024 * 1024;
const MAX_CUES: usize = 4_500;
const BATCH_MAX_CUES: usize = 36;
const BATCH_MAX_CHARS: usize = 2_400;
const MAX_CONCURRENCY: usize = 4;
const MAX_CACHED: usize = 16;
const LINE_JOIN_TOKEN: &str = " ¦ ";
const TRANSLATE_URL: &str = "https://translate.googleapis.com/translate_a/single";

#[derive(Clone, Debug, PartialEq)]
pub struct ParsedCue {
    pub start: String,
    pub end: String,
    pub text: String,
}

#[derive(Clone)]
struct CachedTranslation {
    token: String,
    srt: Arc<String>,
    cues: usize,
}

#[derive(Clone)]
pub struct SubTranslate {
    http: reqwest::Client,
    dns: Dnsx,
    by_key: Arc<RwLock<HashMap<String, CachedTranslation>>>,
    by_token: Arc<RwLock<HashMap<String, Arc<String>>>>,
    order: Arc<RwLock<VecDeque<(String, String)>>>,
}

impl SubTranslate {
    pub fn new(http: reqwest::Client, dns: Dnsx) -> Self {
        Self {
            http,
            dns,
            by_key: Arc::new(RwLock::new(HashMap::new())),
            by_token: Arc::new(RwLock::new(HashMap::new())),
            order: Arc::new(RwLock::new(VecDeque::new())),
        }
    }

    /// RPC `translateSubtitle`: accepts `{ url?, text?, target? }` and returns
    /// `{ url, text, cues, cached }` or `{ errorText }`.
    pub async fn translate(
        &self,
        params: &Value,
        base_url: &str,
        session_token: &str,
    ) -> Result<Value, String> {
        let raw_url = params["url"].as_str().unwrap_or("").trim();
        let raw_text = params["text"].as_str().unwrap_or("");
        let target = sanitize_lang(params["target"].as_str().unwrap_or("es"));

        if raw_url.is_empty() && raw_text.trim().is_empty() {
            return Err("Falta el subtítulo a traducir".into());
        }

        let cache_key = if !raw_url.is_empty() {
            format!("u:{target}:{raw_url}")
        } else {
            let mut h: u64 = 14695981039346656037;
            for b in raw_text.as_bytes() {
                h ^= *b as u64;
                h = h.wrapping_mul(1099511628211);
            }
            format!("t:{target}:{h:016x}:{}", raw_text.len())
        };

        if let Some(hit) = self.by_key.read().await.get(&cache_key).cloned() {
            return Ok(json!({
                "url": format!("{base_url}/subtr/{}.srt", hit.token),
                "text": hit.srt.as_str(),
                "cues": hit.cues,
                "cached": true,
            }));
        }

        let source_text = if !raw_text.trim().is_empty() {
            raw_text.to_string()
        } else {
            self.fetch_subtitle_text(raw_url, base_url, session_token)
                .await?
        };

        let cues = parse_cues(&source_text);
        if cues.is_empty() {
            return Err("El archivo de subtítulos no tiene diálogos legibles".into());
        }

        let translated = translate_all_cues(&self.http, &cues, &target).await?;
        let srt = Arc::new(render_srt(&translated));
        let cue_count = translated.len();
        let token = random_token();

        {
            let mut by_key = self.by_key.write().await;
            let mut by_token = self.by_token.write().await;
            let mut order = self.order.write().await;
            by_key.insert(
                cache_key.clone(),
                CachedTranslation {
                    token: token.clone(),
                    srt: srt.clone(),
                    cues: cue_count,
                },
            );
            by_token.insert(token.clone(), srt.clone());
            order.push_back((cache_key, token.clone()));
            while order.len() > MAX_CACHED {
                if let Some((old_key, old_tok)) = order.pop_front() {
                    by_key.remove(&old_key);
                    by_token.remove(&old_tok);
                }
            }
        }

        Ok(json!({
            "url": format!("{base_url}/subtr/{token}.srt"),
            "text": srt.as_str(),
            "cues": cue_count,
            "cached": false,
        }))
    }

    pub async fn serve(&self, raw_token: &str) -> Response {
        let token = raw_token.trim_end_matches(".srt").trim_end_matches(".vtt");
        let text = self.by_token.read().await.get(token).cloned();
        let Some(srt) = text else {
            return Response::builder()
                .status(StatusCode::NOT_FOUND)
                .body(Body::from("Not found"))
                .unwrap();
        };
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "application/x-subrip; charset=utf-8")
            .header(header::CACHE_CONTROL, "public, max-age=3600")
            .body(Body::from(srt.as_str().as_bytes().to_vec()))
            .unwrap()
    }

    async fn fetch_subtitle_text(
        &self,
        url: &str,
        base_url: &str,
        session_token: &str,
    ) -> Result<String, String> {
        // Local service URLs (e.g. /subdl/<tok>, /local-sub/<tok>, /compat-sub/...) skip NetGuard
        // because they belong to this same 127.0.0.1 service.
        if url.starts_with(base_url) || url.starts_with('/') {
            let full = if url.starts_with('/') {
                format!("{base_url}{url}")
            } else {
                url.to_string()
            };
            let mut req = self.http.get(&full).timeout(Duration::from_secs(15));
            if !session_token.is_empty() {
                req = req.header("X-OpenTV-Token", session_token);
            }
            let resp = req
                .send()
                .await
                .map_err(|e| format!("No se pudo leer el subtítulo local: {e}"))?;
            if !resp.status().is_success() {
                return Err(format!("Subtítulo no disponible (HTTP {})", resp.status().as_u16()));
            }
            let bytes = resp
                .bytes()
                .await
                .map_err(|e| format!("Error leyendo subtítulo: {e}"))?;
            if bytes.len() > MAX_SUB_BYTES {
                return Err("El subtítulo es demasiado grande".into());
            }
            return Ok(decode_subtitle_bytes(&bytes));
        }

        let res = fetch_url(url, FetchOptions::new(&self.dns, false, Duration::from_secs(15)))
            .await
            .map_err(|e| format!("No se pudo descargar el subtítulo: {e}"))?;

        if !res.status().is_success() {
            return Err(format!("Subtítulo no disponible (HTTP {})", res.status().as_u16()));
        }
        let bytes = res
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo subtítulo: {e}"))?;
        if bytes.len() > MAX_SUB_BYTES {
            return Err("El subtítulo es demasiado grande".into());
        }
        Ok(decode_subtitle_bytes(&bytes))
    }
}

fn sanitize_lang(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphabetic() || *c == '-')
        .take(8)
        .collect();
    if clean.is_empty() {
        "es".to_string()
    } else {
        clean
    }
}

fn random_token() -> String {
    let mut buf = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut buf);
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// Decodes UTF-8 (with BOM), UTF-16 LE/BE, or Windows-1252 / Latin-1 subtitle bytes.
pub fn decode_subtitle_bytes(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    if bytes.starts_with(&[0xFF, 0xFE]) && bytes.len() >= 2 {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) && bytes.len() >= 2 {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&u16s);
    }
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.to_string();
    }
    // Windows-1252 fallback (common in older Spanish/English .srt files).
    let (decoded, _, _) = encoding_rs::WINDOWS_1252.decode(bytes);
    decoded.into_owned()
}

/// Normalizes SRT (`00:01:23,456`) and WebVTT (`01:23.456` / `00:01:23.456`) timestamps to SRT.
pub fn normalize_srt_timestamp(raw: &str) -> Option<String> {
    let token = raw.trim().split_whitespace().next()?;
    let norm = token.replace(',', ".");
    let parts: Vec<&str> = norm.split(':').collect();
    let (h, m, sec_ms) = match parts.len() {
        3 => (parts[0], parts[1], parts[2]),
        2 => ("00", parts[0], parts[1]),
        _ => return None,
    };
    let (s, ms) = match sec_ms.split_once('.') {
        Some((s, ms)) => (s, ms),
        None => (sec_ms, "000"),
    };
    let hh: u32 = h.parse().ok()?;
    let mm: u32 = m.parse().ok()?;
    let ss: u32 = s.parse().ok()?;
    let ms_clean: String = ms.chars().filter(|c| c.is_ascii_digit()).take(3).collect();
    let ms_padded = format!("{ms_clean:0<3}");
    let mmm: u32 = ms_padded.parse().ok()?;
    Some(format!("{hh:02}:{mm:02}:{ss:02},{mmm:03}"))
}

fn strip_cue_markup(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut in_angle = false;
    let mut in_brace = false;
    for ch in line.chars() {
        match ch {
            '<' => in_angle = true,
            '>' if in_angle => in_angle = false,
            '{' => in_brace = true,
            '}' if in_brace => in_brace = false,
            _ if !in_angle && !in_brace => out.push(ch),
            _ => {}
        }
    }
    out.trim().to_string()
}

/// Parses SRT or WebVTT text into normalized [ParsedCue] entries (preserving exact timings).
pub fn parse_cues(raw: &str) -> Vec<ParsedCue> {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut cues = Vec::new();
    let lines: Vec<&str> = normalized.split('\n').collect();
    let mut i = 0usize;

    while i < lines.len() && cues.len() < MAX_CUES {
        let line = lines[i].trim();
        if let Some((left, right)) = line.split_once("-->") {
            if let (Some(start), Some(end)) = (
                normalize_srt_timestamp(left),
                normalize_srt_timestamp(right),
            ) {
                i += 1;
                let mut text_lines = Vec::new();
                while i < lines.len() {
                    let t = lines[i].trim();
                    if t.is_empty() {
                        break;
                    }
                    // Guard against missing blank line before next cue index/timestamp.
                    if t.contains("-->") {
                        break;
                    }
                    let clean = strip_cue_markup(t);
                    if !clean.is_empty() {
                        text_lines.push(clean);
                    }
                    i += 1;
                }
                if !text_lines.is_empty() {
                    cues.push(ParsedCue {
                        start,
                        end,
                        text: text_lines.join("\n"),
                    });
                }
                continue;
            }
        }
        i += 1;
    }
    cues
}

pub fn render_srt(cues: &[ParsedCue]) -> String {
    let mut out = String::with_capacity(cues.len() * 64);
    for (idx, c) in cues.iter().enumerate() {
        out.push_str(&(idx + 1).to_string());
        out.push('\n');
        out.push_str(&c.start);
        out.push_str(" --> ");
        out.push_str(&c.end);
        out.push('\n');
        out.push_str(&c.text);
        out.push_str("\n\n");
    }
    out
}

/// Builds chunks of `(start_idx, batch_payload)` bounded by both cue count and char count.
fn build_batches(cues: &[ParsedCue]) -> Vec<(usize, Vec<String>)> {
    let mut batches = Vec::new();
    let mut start = 0usize;
    let mut cur: Vec<String> = Vec::new();
    let mut cur_chars = 0usize;

    for (idx, cue) in cues.iter().enumerate() {
        let single_line = cue.text.replace('\n', LINE_JOIN_TOKEN);
        let tagged = format!("[[{idx}]] {single_line}");
        let add_len = tagged.len() + 1;
        if !cur.is_empty() && (cur.len() >= BATCH_MAX_CUES || cur_chars + add_len > BATCH_MAX_CHARS)
        {
            batches.push((start, std::mem::take(&mut cur)));
            start = idx;
            cur_chars = 0;
        }
        cur_chars += add_len;
        cur.push(tagged);
    }
    if !cur.is_empty() {
        batches.push((start, cur));
    }
    batches
}

/// Parses `[[idx]] translated text` markers back into an `idx -> text` map.
pub fn parse_marked_translation(translated: &str) -> HashMap<usize, String> {
    let mut out = HashMap::new();
    let mut cur_idx: Option<usize> = None;
    let mut cur_buf = String::new();

    let flush = |idx_opt: Option<usize>, buf: &mut String, map: &mut HashMap<usize, String>| {
        if let Some(id) = idx_opt {
            let restored = buf
                .trim()
                .replace(" ¦ ", "\n")
                .replace("¦", "\n")
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            if !restored.is_empty() {
                map.insert(id, restored);
            }
        }
        buf.clear();
    };

    for raw_line in translated.lines() {
        let line = raw_line.trim();
        if let Some(rest) = line.strip_prefix("[[") {
            if let Some((num_str, after)) = rest.split_once("]]") {
                if let Ok(id) = num_str.trim().parse::<usize>() {
                    flush(cur_idx, &mut cur_buf, &mut out);
                    cur_idx = Some(id);
                    cur_buf.push_str(after.trim());
                    continue;
                }
            }
        }
        if cur_idx.is_some() && !line.is_empty() {
            if !cur_buf.is_empty() {
                cur_buf.push('\n');
            }
            cur_buf.push_str(line);
        }
    }
    flush(cur_idx, &mut cur_buf, &mut out);
    out
}

async fn translate_batch(
    http: &reqwest::Client,
    payload: &str,
    target: &str,
) -> Result<String, String> {
    let mut last_err = String::new();
    for attempt in 0..2 {
        let resp = http
            .post(TRANSLATE_URL)
            .query(&[
                ("client", "gtx"),
                ("sl", "auto"),
                ("tl", target),
                ("dt", "t"),
            ])
            .header(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36",
            )
            .form(&[("q", payload)])
            .timeout(Duration::from_secs(12))
            .send()
            .await;

        match resp {
            Ok(r) if r.status().is_success() => {
                let json_val: Value = r
                    .json()
                    .await
                    .map_err(|e| format!("Respuesta inválida del traductor: {e}"))?;
                let mut combined = String::new();
                if let Some(sentences) = json_val.get(0).and_then(|v| v.as_array()) {
                    for seg in sentences {
                        if let Some(part) = seg.get(0).and_then(|v| v.as_str()) {
                            combined.push_str(part);
                        }
                    }
                }
                if !combined.is_empty() {
                    return Ok(combined);
                }
                last_err = "Traducción vacía".into();
            }
            Ok(r) => {
                last_err = format!("Traductor HTTP {}", r.status().as_u16());
            }
            Err(e) => {
                last_err = format!("Error de red al traducir: {e}");
            }
        }
        if attempt == 0 {
            tokio::time::sleep(Duration::from_millis(550)).await;
        }
    }
    Err(last_err)
}

async fn translate_all_cues(
    http: &reqwest::Client,
    cues: &[ParsedCue],
    target: &str,
) -> Result<Vec<ParsedCue>, String> {
    let batches = build_batches(cues);
    let sem = Arc::new(Semaphore::new(MAX_CONCURRENCY));
    let mut handles = Vec::with_capacity(batches.len());

    for (_start, lines) in batches {
        let permit = sem.clone().acquire_owned().await.map_err(|e| e.to_string())?;
        let client = http.clone();
        let tl = target.to_string();
        let payload = lines.join("\n");
        handles.push(tokio::spawn(async move {
            let _permit = permit;
            translate_batch(&client, &payload, &tl).await
        }));
    }

    let mut translated_map: HashMap<usize, String> = HashMap::with_capacity(cues.len());
    let mut succeeded_batches = 0usize;
    let mut last_error = String::new();

    for handle in handles {
        match handle.await {
            Ok(Ok(text)) => {
                succeeded_batches += 1;
                for (k, v) in parse_marked_translation(&text) {
                    translated_map.insert(k, v);
                }
            }
            Ok(Err(e)) => last_error = e,
            Err(e) => last_error = e.to_string(),
        }
    }

    if succeeded_batches == 0 {
        return Err(if last_error.is_empty() {
            "No se pudo traducir el subtítulo".into()
        } else {
            last_error
        });
    }

    let out = cues
        .iter()
        .enumerate()
        .map(|(idx, cue)| ParsedCue {
            start: cue.start.clone(),
            end: cue.end.clone(),
            text: translated_map
                .remove(&idx)
                .unwrap_or_else(|| cue.text.clone()),
        })
        .collect();
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_srt_and_vtt_and_normalizes_timings() {
        let vtt = "WEBVTT\n\n00:05.500 --> 00:08.250 align:center\n<i>Hello</i> world!\nSecond line\n\n01:02:03.4 --> 01:02:05.000\n{\\an8}Goodbye\n";
        let cues = parse_cues(vtt);
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].start, "00:00:05,500");
        assert_eq!(cues[0].end, "00:00:08,250");
        assert_eq!(cues[0].text, "Hello world!\nSecond line");
        assert_eq!(cues[1].start, "01:02:03,400");
        assert_eq!(cues[1].end, "01:02:05,000");
        assert_eq!(cues[1].text, "Goodbye");
    }

    #[test]
    fn parses_marked_batch_and_restores_multiline() {
        let translated = "[[0]] Hola mundo ¦ Segunda línea\n[[1]] Adiós";
        let map = parse_marked_translation(translated);
        assert_eq!(map.get(&0).map(String::as_str), Some("Hola mundo\nSegunda línea"));
        assert_eq!(map.get(&1).map(String::as_str), Some("Adiós"));
    }

    #[test]
    fn renders_valid_srt() {
        let cues = vec![ParsedCue {
            start: "00:00:01,000".into(),
            end: "00:00:03,500".into(),
            text: "Hola".into(),
        }];
        assert_eq!(render_srt(&cues), "1\n00:00:01,000 --> 00:00:03,500\nHola\n\n");
    }
}
