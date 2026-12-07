#!/usr/bin/env python3
"""
NTS Shorts Sync — Daily automated local YouTube Shorts downloader + Drive uploader (Task 4A).
- Lists owner's channel Shorts playlist UUSHqixOpHN_JHVwo6KWbnrf9g
- Skips IDs already synced or already present in Drive FINAL_VIDEOS (1iPltnBqBuVtjViP7ONSmf_q8l0_Bgv7J)
- Auto-updates yt-dlp before run, downloads new Shorts (3x retry), remuxes (-c copy -movflags +faststart)
- Names NTSxxx_slug.mp4, uploads to Drive via OAuth (ai.pranav09@gmail.com), sets Anyone-with-link Viewer
- Logs all activity locally and optionally notifies Telegram on YouTube download blocks (zero secret leakage).
"""

from __future__ import annotations

import argparse
import http.server
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timezone
from pathlib import Path

PLAYLIST_ID = "UUSHqixOpHN_JHVwo6KWbnrf9g"
PLAYLIST_URL = f"https://www.youtube.com/playlist?list={PLAYLIST_ID}"
DRIVE_FOLDER_ID = "1iPltnBqBuVtjViP7ONSmf_q8l0_Bgv7J"
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive"
MAX_RETRIES = 3

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_FFMPEG = REPO_ROOT / "node_modules" / "ffmpeg-static" / "ffmpeg.exe"
STATE_DIR = Path.home() / ".nts"
CLIENT_PATH = STATE_DIR / "gdrive_client.json"
TOKEN_PATH = STATE_DIR / "gdrive_token.json"
SYNCED_PATH = STATE_DIR / "synced_shorts.json"
LOG_PATH = STATE_DIR / "nts_shorts_sync.log"
STAGE_DIR = STATE_DIR / "shorts_staging"

SEEDED_TEN_IDS = {
    "vQb105ZeyS0": "NTS001",
    "OCQj3ploPJQ": "NTS002",
    "HV4icmNsn2s": "NTS003",
    "luYwYCwmpTI": "NTS004",
    "gGkv_e8I_ZA": "NTS005",
    "dMzE0H1mzP8": "NTS006",
    "18KOGQn8QYM": "NTS007",
    "2M8yplcsnrM": "NTS008",
    "K4NIX1-VThA": "NTS009",
    "mYvzQswRok4": "NTS010",
}


def log(msg: str) -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    line = f"[{ts}] {msg}"
    print(line, flush=True)
    with LOG_PATH.open("a", encoding="utf-8") as f:
        f.write(line + "\n")


def slugify(text: str, max_len: int = 44) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", str(text or "short")).strip("-").lower()
    return (s[:max_len].strip("-") or "short")


def find_ffmpeg() -> str:
    if DEFAULT_FFMPEG.exists():
        return str(DEFAULT_FFMPEG)
    on_path = shutil.which("ffmpeg")
    if on_path:
        return on_path
    raise FileNotFoundError("ffmpeg not found (expected ffmpeg-static or ffmpeg on PATH).")


def update_ytdlp() -> None:
    try:
        subprocess.run(
            [sys.executable, "-m", "pip", "install", "-q", "-U", "yt-dlp"],
            check=False,
            timeout=90,
        )
        log("yt-dlp update check finished.")
    except Exception as exc:
        log(f"Warning: yt-dlp auto-update skipped ({exc}).")


def load_json(path: Path, default):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def save_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def send_telegram_alert(message: str) -> None:
    bot = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not bot or not chat:
        cfg = load_json(STATE_DIR / "telegram.json", {})
        bot = bot or str(cfg.get("bot_token", "")).strip()
        chat = chat or str(cfg.get("chat_id", "")).strip()
    if not bot or not chat:
        return
    try:
        body = json.dumps({"chat_id": chat, "text": message, "parse_mode": "Markdown"}).encode("utf-8")
        req = urllib.request.Request(
            f"https://api.telegram.org/bot{bot}/sendMessage",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as r:
            r.read()
    except Exception as exc:
        log(f"Telegram notify failed: {exc}")


# ---------------- Google Drive OAuth (ai.pranav09@gmail.com) ----------------

def load_oauth_client() -> tuple[str, str]:
    cid = os.environ.get("GDRIVE_CLIENT_ID", "").strip()
    csec = os.environ.get("GDRIVE_CLIENT_SECRET", "").strip()
    if cid and csec:
        return cid, csec
    raw = load_json(CLIENT_PATH, {})
    block = raw.get("installed") or raw.get("web") or raw
    cid = str(block.get("client_id", "")).strip()
    csec = str(block.get("client_secret", "")).strip()
    if not cid:
        raise RuntimeError(
            f"Missing Google OAuth Desktop client JSON at {CLIENT_PATH} (or GDRIVE_CLIENT_ID/GDRIVE_CLIENT_SECRET env vars)."
        )
    return cid, csec


def interactive_oauth_setup() -> dict:
    cid, csec = load_oauth_client()
    holder: dict[str, str] = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            holder["code"] = (qs.get("code") or [""])[0]
            holder["error"] = (qs.get("error") or [""])[0]
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            msg = "NTS Shorts Sync Drive OAuth connected! You can close this tab." if holder["code"] else f"OAuth error: {holder['error']}"
            self.wfile.write(f"<h2>{msg}</h2>".encode("utf-8"))

        def log_message(self, *args):
            return

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    redir = f"http://127.0.0.1:{port}/callback"
    params = urllib.parse.urlencode({
        "client_id": cid,
        "redirect_uri": redir,
        "response_type": "code",
        "scope": DRIVE_SCOPE,
        "access_type": "offline",
        "prompt": "consent",
        "login_hint": "ai.pranav09@gmail.com",
    })
    auth_url = f"https://accounts.google.com/o/oauth2/v2/auth?{params}"
    log(f"Open browser to authorize Drive (ai.pranav09@gmail.com): {auth_url}")
    webbrowser.open(auth_url)
    server.handle_request()
    server.server_close()

    if not holder.get("code"):
        raise RuntimeError(f"Drive OAuth consent failed: {holder.get('error') or 'no code received'}")

    form = urllib.parse.urlencode({
        "code": holder["code"],
        "client_id": cid,
        "client_secret": csec,
        "redirect_uri": redir,
        "grant_type": "authorization_code",
    }).encode("utf-8")
    req = urllib.request.Request("https://oauth2.googleapis.com/token", data=form, method="POST")
    with urllib.request.urlopen(req, timeout=20) as resp:
        tok = json.loads(resp.read().decode("utf-8"))
    tok["obtained_at"] = int(time.time())
    save_json(TOKEN_PATH, tok)
    log(f"Saved Drive OAuth token cleanly to {TOKEN_PATH}")
    return tok


def get_drive_access_token() -> str:
    tok = load_json(TOKEN_PATH, None)
    if not tok:
        raise RuntimeError(f"Drive OAuth not connected yet. Run once with `--auth` after placing Desktop OAuth JSON at {CLIENT_PATH}.")
    exp = int(tok.get("obtained_at", 0)) + int(tok.get("expires_in", 3500)) - 120
    if tok.get("access_token") and time.time() < exp:
        return tok["access_token"]
    if not tok.get("refresh_token"):
        raise RuntimeError("Drive OAuth token has no refresh_token; re-run `--auth`.")

    cid, csec = load_oauth_client()
    form = urllib.parse.urlencode({
        "client_id": cid,
        "client_secret": csec,
        "refresh_token": tok["refresh_token"],
        "grant_type": "refresh_token",
    }).encode("utf-8")
    req = urllib.request.Request("https://oauth2.googleapis.com/token", data=form, method="POST")
    with urllib.request.urlopen(req, timeout=20) as resp:
        refreshed = json.loads(resp.read().decode("utf-8"))
    tok["access_token"] = refreshed["access_token"]
    tok["expires_in"] = refreshed.get("expires_in", 3600)
    tok["obtained_at"] = int(time.time())
    save_json(TOKEN_PATH, tok)
    return tok["access_token"]


def list_drive_existing(access_token: str) -> tuple[set[str], int]:
    q = urllib.parse.quote(f"'{DRIVE_FOLDER_ID}' in parents and trashed=false")
    url = f"https://www.googleapis.com/drive/v3/files?q={q}&pageSize=100&fields=files(id,name,appProperties,description)"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {access_token}"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    files = data.get("files", [])
    known_yt_ids: set[str] = set()
    max_seq = 10
    for f in files:
        name = f.get("name", "")
        desc = f.get("description", "")
        props = f.get("appProperties") or {}
        if props.get("youtubeId"):
            known_yt_ids.add(props["youtubeId"])
        m_seq = re.match(r"^NTS(\d{2,4})_", name, re.I)
        if m_seq:
            max_seq = max(max_seq, int(m_seq.group(1)))
        for yt_m in re.findall(r"\b[A-Za-z0-9_-]{11}\b", desc):
            known_yt_ids.add(yt_m)
    return known_yt_ids, max_seq


def upload_to_drive(access_token: str, file_path: Path, upload_name: str, video_id: str) -> str:
    meta = json.dumps({
        "name": upload_name,
        "parents": [DRIVE_FOLDER_ID],
        "description": f"YouTube Short {video_id} synced automatically by nts_shorts_sync",
        "appProperties": {"youtubeId": video_id},
    }).encode("utf-8")

    init_req = urllib.request.Request(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name",
        data=meta,
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json; charset=UTF-8",
            "X-Upload-Content-Type": "video/mp4",
            "X-Upload-Content-Length": str(file_path.stat().st_size),
        },
        method="POST",
    )
    with urllib.request.urlopen(init_req, timeout=30) as resp:
        session_uri = resp.headers["Location"]

    raw_bytes = file_path.read_bytes()
    up_req = urllib.request.Request(
        session_uri,
        data=raw_bytes,
        headers={"Content-Type": "video/mp4", "Content-Length": str(len(raw_bytes))},
        method="PUT",
    )
    with urllib.request.urlopen(up_req, timeout=180) as resp:
        created = json.loads(resp.read().decode("utf-8"))
    file_id = created["id"]

    # Set "Anyone with link - Viewer"
    perm_req = urllib.request.Request(
        f"https://www.googleapis.com/drive/v3/files/{file_id}/permissions",
        data=json.dumps({"role": "reader", "type": "anyone"}).encode("utf-8"),
        headers={"Authorization": f"Bearer {access_token}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(perm_req, timeout=20) as resp:
        resp.read()

    return file_id


# ---------------- YouTube Shorts Listing, Download, Remux ----------------

def fetch_playlist_shorts() -> list[dict]:
    cmd = [
        sys.executable, "-m", "yt_dlp",
        "--flat-playlist", "--dump-single-json", "--playlist-end", "25",
        PLAYLIST_URL,
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if res.returncode != 0:
        raise RuntimeError(f"yt-dlp playlist failed: {res.stderr.strip()[:300]}")
    data = json.loads(res.stdout)
    items = []
    for entry in data.get("entries", []) or []:
        vid = entry.get("id")
        if not vid:
            continue
        items.append({"videoId": vid, "title": entry.get("title") or vid})
    return items


def download_and_remux(video_id: str, title: str, out_name: str, ffmpeg_bin: str) -> Path:
    STAGE_DIR.mkdir(parents=True, exist_ok=True)
    raw_tpl = str(STAGE_DIR / f"{video_id}.%(ext)s")
    dl_cmd = [
        sys.executable, "-m", "yt_dlp",
        "-f", "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
        "--merge-output-format", "mp4",
        "-o", raw_tpl,
        f"https://www.youtube.com/shorts/{video_id}",
    ]
    res = subprocess.run(dl_cmd, capture_output=True, text=True, timeout=180)
    if res.returncode != 0:
        raise RuntimeError(f"yt-dlp download failed ({video_id}): {res.stderr.strip()[:300]}")

    candidates = list(STAGE_DIR.glob(f"{video_id}.*"))
    mp4s = [c for c in candidates if c.suffix.lower() == ".mp4"] or candidates
    if not mp4s:
        raise RuntimeError(f"Downloaded file missing for {video_id}")
    raw_file = mp4s[0]

    ready_path = STAGE_DIR / out_name
    remux_cmd = [ffmpeg_bin, "-y", "-i", str(raw_file), "-c", "copy", "-movflags", "+faststart", str(ready_path)]
    remux = subprocess.run(remux_cmd, capture_output=True, text=True, timeout=120)
    if remux.returncode != 0 or not ready_path.exists():
        raise RuntimeError(f"ffmpeg faststart remux failed ({video_id}): {remux.stderr.strip()[:300]}")

    if raw_file != ready_path and raw_file.exists():
        raw_file.unlink(missing_ok=True)
    return ready_path


def run_sync(dry_run: bool = False, skip_update: bool = False) -> int:
    if not skip_update and not dry_run:
        update_ytdlp()

    synced = load_json(SYNCED_PATH, dict(SEEDED_TEN_IDS))
    shorts = fetch_playlist_shorts()
    log(f"Fetched {len(shorts)} Shorts from {PLAYLIST_ID}.")

    drive_ids: set[str] = set()
    max_seq = 10
    access_token = None
    if not dry_run:
        access_token = get_drive_access_token()
        drive_ids, max_seq = list_drive_existing(access_token)
    else:
        for v in synced.values():
            m = re.match(r"NTS(\d+)", str(v), re.I)
            if m:
                max_seq = max(max_seq, int(m.group(1)))

    known = set(synced.keys()) | drive_ids
    pending = [s for s in reversed(shorts) if s["videoId"] not in known]
    log(f"New Shorts to sync: {len(pending)} (skipping {len(shorts) - len(pending)} already synced).")

    if dry_run:
        for s in pending:
            max_seq += 1
            log(f"[DRY-RUN] Would download & upload NTS{max_seq:03d}_{slugify(s['title'])}.mp4 ({s['videoId']})")
        return 0

    if not pending:
        return 0

    ffmpeg_bin = find_ffmpeg()
    failures = 0
    for s in pending:
        vid = s["videoId"]
        max_seq += 1
        code = f"NTS{max_seq:03d}"
        out_name = f"{code}_{slugify(s['title'])}.mp4"
        last_err = None
        for attempt in range(1, MAX_RETRIES + 1):
            try:
                log(f"[{code}] Downloading + remuxing {vid} (attempt {attempt}/{MAX_RETRIES})...")
                ready = download_and_remux(vid, s["title"], out_name, ffmpeg_bin)
                file_id = upload_to_drive(access_token, ready, out_name, vid)
                synced[vid] = code
                save_json(SYNCED_PATH, synced)
                ready.unlink(missing_ok=True)
                log(f"[{code}] Uploaded {out_name} -> Drive ID {file_id} (Anyone-with-link Viewer).")
                last_err = None
                break
            except Exception as exc:
                last_err = str(exc)
                log(f"[{code}] Attempt {attempt} failed: {last_err}")
                if attempt < MAX_RETRIES:
                    time.sleep(5 * attempt)

        if last_err:
            failures += 1
            send_telegram_alert(
                f"*NTS Shorts Sync Warning*\nCould not auto-download `{vid}` ({s['title']}) after {MAX_RETRIES} retries:\n`{last_err[:180]}`\n\nPlease upload `{out_name}` manually to `NTS_YT_Shorts/FINAL_VIDEOS`; Worker 16:00 IST cron will pick it up within 48h."
            )

    return 1 if failures else 0


def main() -> int:
    ap = argparse.ArgumentParser(description="NTS Shorts Sync -> Google Drive FINAL_VIDEOS")
    ap.add_argument("--auth", action="store_true", help="Run one-time Google Drive OAuth setup for ai.pranav09@gmail.com")
    ap.add_argument("--dry-run", action="store_true", help="List playlist and preview new downloads without uploading")
    ap.add_argument("--skip-update", action="store_true", help="Skip `pip install -U yt-dlp` check")
    args = ap.parse_args()

    if args.auth:
        interactive_oauth_setup()
        return 0
    return run_sync(dry_run=args.dry_run, skip_update=args.skip_update)


if __name__ == "__main__":
    sys.exit(main())
