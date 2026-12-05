//! EDCH-Discord, the squadron BGS bot (its own repository): EDCH sends a member's BGS reports to
//! it with the key `/bgs link` gave them, one key per Discord server the member linked. Only the
//! shared bot's address can be reached, and the other bots the user confirmed (a squadron's own
//! copy, its address being in the key). Only the bot's own paths: `/v1/config`, `/v1/report`,
//! `/v1/systems` (what the squadron's members saw, to show in the BGS page), `/v1/objectives`
//! (read, add; `/v1/objectives/<id>` changed or deleted) and `/v1/factions/add|remove`. The key
//! goes in the Authorization header and is never written to the logs. Kept apart from the general
//! HTTP command, which the phone can reach: this one can't be.

use std::sync::Mutex;

use crate::http::{request, HttpReply};
use crate::logs;

/// The shared bot (EDCH-Discord hosted for every squadron).
pub const SHARED_BOT: &str = "https://edch-discord.default-community.workers.dev";

/// The addresses of squadrons' own copies the user confirmed (set by the page at start-up from the
/// settings, and when the user accepts a key naming another bot).
static TRUSTED_BOTS: Mutex<Vec<String>> = Mutex::new(Vec::new());

const PATHS: [&str; 6] = [
    "/v1/config",
    "/v1/report",
    "/v1/systems",
    "/v1/objectives",
    "/v1/factions/add",
    "/v1/factions/remove",
];
/// Confirmed bots at most (one per linked server).
const MAX_TRUSTED: usize = 20;
const MAX_KEY_LEN: usize = 2000;
const MAX_REPORT_BYTES: usize = 512 * 1024;

/// "https://host" or "https://host:port": no path, no user, no query; letters, digits, dots,
/// dashes in the host.
fn valid_origin(origin: &str) -> bool {
    let Some(rest) = origin.strip_prefix("https://") else {
        return false;
    };
    let (host, port) = match rest.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (rest, None),
    };
    !host.is_empty()
        && host.len() <= 253
        && host.contains('.')
        && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && port.is_none_or(|p| !p.is_empty() && p.len() <= 5 && p.chars().all(|c| c.is_ascii_digit()))
}

fn reachable(origin: &str) -> bool {
    origin == SHARED_BOT
        || TRUSTED_BOTS
            .lock()
            .map(|t| t.iter().any(|o| o == origin))
            .unwrap_or(false)
}

/// "/v1/objectives/<id>": one objective (a Discord id, 17 to 20 digits).
fn objective_path(path: &str) -> bool {
    path.strip_prefix("/v1/objectives/")
        .is_some_and(|id| (17..=20).contains(&id.len()) && id.chars().all(|c| c.is_ascii_digit()))
}

/// Whether the bot takes this method on this path: GET or POST on its paths, DELETE on one objective.
fn allowed_call(method: &str, path: &str) -> bool {
    match method {
        "GET" | "POST" => PATHS.contains(&path) || objective_path(path),
        "DELETE" => objective_path(path),
        _ => false,
    }
}

/// Sets the squadrons' own bots the user confirmed (an empty list: the shared bot only).
#[tauri::command]
pub fn trust_bots(origins: Vec<String>) -> Result<(), String> {
    if origins.len() > MAX_TRUSTED || !origins.iter().all(|o| valid_origin(o)) {
        return Err("addressRefused".into());
    }
    if let Ok(mut trusted) = TRUSTED_BOTS.lock() {
        *trusted = origins;
    }
    Ok(())
}

/// One call to the bot: GET (config, systems, objectives), POST (a report, an objective, a faction
/// added or removed) or DELETE (an objective). Without a method, POST with a body, GET without.
#[tauri::command]
pub async fn bot_fetch(
    origin: String,
    path: String,
    key: String,
    body: Option<String>,
    method: Option<String>,
) -> Result<HttpReply, String> {
    let method = method.unwrap_or_else(|| if body.is_some() { "POST" } else { "GET" }.into());
    if !valid_origin(&origin) || !reachable(&origin) || !allowed_call(&method, &path) {
        return Err("addressRefused".into());
    }
    if !key.starts_with("edch1.") || key.len() > MAX_KEY_LEN || key.chars().any(|c| c.is_control() || c == ' ') {
        return Err("badKey".into());
    }
    if body.as_ref().is_some_and(|b| b.len() > MAX_REPORT_BYTES) {
        return Err("replyTooLarge".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let allow = |url: &str| url == format!("{origin}{path}");
        let authorization = format!("Bearer {key}");
        let result = request(
            &method,
            &format!("{origin}{path}"),
            body.as_deref(),
            None,
            &[("Authorization", authorization.as_str())],
            &allow,
        );
        // Only the path and the status: the key and the report stay out of the logs.
        match &result {
            Ok(reply) => logs::info("discord", &format!("{method} {path} → {}", reply.status)),
            Err(e) => logs::warn("discord", &format!("{method} {path} → {e}")),
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_https_origins() {
        assert!(valid_origin("https://edch-discord.example.workers.dev"));
        assert!(valid_origin("https://bot.example.org:8443"));
        assert!(!valid_origin("http://bot.example.org"));
        assert!(!valid_origin("https://bot.example.org/v1"));
        assert!(!valid_origin("https://user@bot.example.org"));
        assert!(!valid_origin("https://localhost"));
        assert!(!valid_origin("https://bot.example.org:"));
        assert!(!valid_origin("https://bot.example.org?x=1"));
    }

    #[test]
    fn only_the_shared_bot_and_the_confirmed_ones() {
        assert!(reachable(SHARED_BOT));
        assert!(!reachable("https://other.example.org"));
        trust_bots(vec![
            "https://other.example.org".into(),
            "https://third.example.org".into(),
        ])
        .unwrap();
        assert!(reachable("https://other.example.org"));
        assert!(reachable("https://third.example.org"));
        assert!(trust_bots(vec!["http://plain.example.org".into()]).is_err());
        trust_bots(vec![]).unwrap();
        assert!(!reachable("https://other.example.org"));
    }

    #[test]
    fn only_the_bots_own_paths_and_methods() {
        assert!(allowed_call("GET", "/v1/config"));
        assert!(allowed_call("POST", "/v1/report"));
        assert!(allowed_call("GET", "/v1/objectives"));
        assert!(allowed_call("POST", "/v1/objectives/1234567890123456789"));
        assert!(allowed_call("DELETE", "/v1/objectives/1234567890123456789"));
        assert!(allowed_call("POST", "/v1/factions/add"));
        assert!(!allowed_call("DELETE", "/v1/config"));
        assert!(!allowed_call("DELETE", "/v1/objectives"));
        assert!(!allowed_call("PUT", "/v1/objectives/1234567890123456789"));
        assert!(!allowed_call("GET", "/v1/objectives/12345"));
        assert!(!allowed_call("GET", "/v1/objectives/1234567890123456789/x"));
        assert!(!allowed_call("GET", "/admin"));
    }
}
