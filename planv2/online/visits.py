"""Local visit history tracker & loopback-only admin dashboard (127.0.0.1:18786)."""
from __future__ import annotations

import ipaddress
import json
import os
import queue
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCAL_DIR = ROOT / "local"
LOG_PATH = Path(os.getenv("CAMPUS_VISITS_LOG", str(LOCAL_DIR / "visits.jsonl")))
GEO_CACHE_PATH = Path(os.getenv("CAMPUS_GEO_CACHE", str(LOCAL_DIR / "geo_cache.json")))
GEO_TTL = 7 * 86400  # 7 days
GEO_LOOKUP_ENABLED = os.getenv("CAMPUS_GEO_LOOKUP", "1") != "0"

CHARACTER_LABELS = {
    "frog": "奶蛙",
    "niulai": "牛来",
}

EVENT_LABELS = {
    "page": "打开网页",
    "join": "进入房间",
    "rename": "改名/换装",
    "leave": "离开房间",
}


def _now_local() -> tuple[float, str, str]:
    ts = time.time()
    dt = datetime.fromtimestamp(ts)
    return ts, dt.strftime("%Y-%m-%d %H:%M:%S"), dt.strftime("%Y-%m-%d")


def _clean_ip(raw: str | None) -> str:
    if not raw:
        return "unknown"
    ip = raw.split(",")[0].strip()
    if ip.startswith("::ffff:"):
        ip = ip[7:]
    return ip or "unknown"


def _is_private_ip(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip)
        return addr.is_private or addr.is_loopback or addr.is_reserved or addr.is_multicast
    except ValueError:
        return True


def parse_device(ua: str) -> str:
    if not ua:
        return "未知设备"
    low = ua.lower()
    if "iphone" in low:
        os_name = "iPhone"
    elif "ipad" in low:
        os_name = "iPad"
    elif "android" in low:
        os_name = "Android"
    elif "windows" in low:
        os_name = "Windows"
    elif "mac os x" in low or "macintosh" in low:
        os_name = "macOS"
    elif "cros" in low:
        os_name = "ChromeOS"
    elif "linux" in low:
        os_name = "Linux"
    else:
        os_name = "其他"

    if "micromessenger" in low:
        browser = "微信内置"
    elif "qq/" in low or "mqqbrowser" in low:
        browser = "QQ内置"
    elif "edg/" in low or "edgios/" in low or "edga/" in low:
        browser = "Edge"
    elif "opr/" in low or "opera" in low:
        browser = "Opera"
    elif "chrome/" in low or "crios/" in low:
        browser = "Chrome"
    elif "firefox/" in low or "fxios/" in low:
        browser = "Firefox"
    elif "safari/" in low:
        browser = "Safari"
    else:
        browser = "浏览器"
    return f"{os_name} · {browser}"


def _format_duration(seconds: float | int | None) -> str:
    if seconds is None:
        return ""
    s = max(0, int(round(seconds)))
    if s < 60:
        return f"{s}秒"
    m, sec = divmod(s, 60)
    if m < 60:
        return f"{m}分{sec}秒"
    h, m = divmod(m, 60)
    return f"{h}小时{m}分"


class VisitTracker:
    def __init__(self, log_path: Path = LOG_PATH, geo_cache_path: Path = GEO_CACHE_PATH):
        self.log_path = log_path
        self.geo_cache_path = geo_cache_path
        self._lock = threading.Lock()
        self._geo_cache: dict[str, dict] = {}
        self._geo_pending: set[str] = set()
        self._geo_queue: queue.Queue[str] = queue.Queue()
        self._active: dict[int, dict] = {}
        self._worker_started = False
        self._load_geo_cache()

    def _ensure_parent(self) -> None:
        self.log_path.parent.mkdir(parents=True, exist_ok=True)

    def _load_geo_cache(self) -> None:
        if not self.geo_cache_path.is_file():
            return
        try:
            data = json.loads(self.geo_cache_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                self._geo_cache = data
        except (OSError, ValueError):
            self._geo_cache = {}

    def _save_geo_cache(self) -> None:
        try:
            self.geo_cache_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.geo_cache_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._geo_cache, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, self.geo_cache_path)
        except OSError:
            pass

    def _start_geo_worker(self) -> None:
        if not GEO_LOOKUP_ENABLED or self._worker_started:
            return
        self._worker_started = True
        t = threading.Thread(target=self._geo_loop, name="zhhf-geo-worker", daemon=True)
        t.start()

    def _geo_loop(self) -> None:
        while True:
            ip = self._geo_queue.get()
            try:
                info = self._fetch_geo(ip)
                if info:
                    with self._lock:
                        self._geo_cache[ip] = info
                        self._save_geo_cache()
            finally:
                with self._lock:
                    self._geo_pending.discard(ip)
                time.sleep(0.35)

    def _fetch_geo(self, ip: str) -> dict | None:
        url = f"http://ip-api.com/json/{urllib.parse.quote(ip)}?lang=zh-CN&fields=status,country,countryCode,regionName,city,isp"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ZHHF-Campus-Stats/1.0"})
            with urllib.request.urlopen(req, timeout=4) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace"))
        except Exception:
            return None
        if not isinstance(data, dict) or data.get("status") != "success":
            return None
        parts = []
        for field in ("country", "regionName", "city"):
            val = (data.get(field) or "").strip()
            if val and val not in parts:
                parts.append(val)
        return {
            "country": data.get("countryCode") or data.get("country") or "",
            "location": " · ".join(parts) or "未知地区",
            "isp": (data.get("isp") or "").strip(),
            "ts": int(time.time()),
        }

    def _resolve_geo(self, ip: str, cf_country: str = "") -> tuple[str, str, str]:
        if _is_private_ip(ip):
            return "LOCAL", "本地 / 内网", ""
        now = time.time()
        with self._lock:
            cached = self._geo_cache.get(ip)
            if cached and now - cached.get("ts", 0) < GEO_TTL:
                return (
                    cached.get("country") or cf_country or "",
                    cached.get("location") or (cf_country or "未知地区"),
                    cached.get("isp") or "",
                )
            if GEO_LOOKUP_ENABLED and ip not in self._geo_pending:
                self._geo_pending.add(ip)
                self._start_geo_worker()
                self._geo_queue.put(ip)
        fallback = f"地区 {cf_country}" if cf_country else "解析中…"
        return cf_country, fallback, ""

    def _append(self, entry: dict) -> None:
        self._ensure_parent()
        line = json.dumps(entry, ensure_ascii=False, separators=(",", ":")) + "\n"
        with self._lock:
            with self.log_path.open("a", encoding="utf-8") as fp:
                fp.write(line)

    def _header(self, headers, key: str) -> str:
        if not headers:
            return ""
        try:
            return str(headers.get(key) or "").strip()
        except Exception:
            return ""

    def record_page(self, headers, client_ip: str, path: str = "/") -> None:
        ip = _clean_ip(self._header(headers, "CF-Connecting-IP") or self._header(headers, "X-Real-IP") or client_ip)
        cf_country = self._header(headers, "CF-IPCountry")
        ua = self._header(headers, "User-Agent")[:240]
        referer = self._header(headers, "Referer")[:160]
        country, location, isp = self._resolve_geo(ip, cf_country)
        ts, time_str, _ = _now_local()
        self._append({
            "ts": round(ts, 2),
            "time": time_str,
            "event": "page",
            "ip": ip,
            "country": country,
            "location": location,
            "isp": isp,
            "device": parse_device(ua),
            "path": path,
            "referer": referer,
            "ua": ua,
        })

    def record_join(self, uid: int, nick: str, character: str, headers, client_ip: str) -> None:
        ip = _clean_ip(self._header(headers, "CF-Connecting-IP") or self._header(headers, "X-Real-IP") or client_ip)
        cf_country = self._header(headers, "CF-IPCountry")
        ua = self._header(headers, "User-Agent")[:240]
        country, location, isp = self._resolve_geo(ip, cf_country)
        ts, time_str, _ = _now_local()
        device = parse_device(ua)
        session = {
            "uid": uid,
            "nick": nick,
            "character": character,
            "ip": ip,
            "country": country,
            "location": location,
            "isp": isp,
            "device": device,
            "joined_ts": ts,
            "joined_time": time_str,
        }
        with self._lock:
            self._active[uid] = session
        self._append({
            "ts": round(ts, 2),
            "time": time_str,
            "event": "join",
            "uid": uid,
            "nick": nick,
            "character": character,
            "ip": ip,
            "country": country,
            "location": location,
            "isp": isp,
            "device": device,
            "ua": ua,
        })

    def record_rename(self, uid: int, old_nick: str, new_nick: str, character: str) -> None:
        with self._lock:
            session = self._active.get(uid)
            if not session:
                return
            if session["nick"] == new_nick and session["character"] == character:
                return
            session["nick"] = new_nick
            session["character"] = character
            snapshot = dict(session)
        ts, time_str, _ = _now_local()
        self._append({
            "ts": round(ts, 2),
            "time": time_str,
            "event": "rename",
            "uid": uid,
            "old_nick": old_nick,
            "nick": new_nick,
            "character": character,
            "ip": snapshot["ip"],
            "country": snapshot["country"],
            "location": snapshot["location"],
            "isp": snapshot["isp"],
            "device": snapshot["device"],
        })

    def record_leave(self, uid: int) -> None:
        with self._lock:
            session = self._active.pop(uid, None)
        if not session:
            return
        ts, time_str, _ = _now_local()
        duration = round(max(0.0, ts - session["joined_ts"]), 1)
        self._append({
            "ts": round(ts, 2),
            "time": time_str,
            "event": "leave",
            "uid": uid,
            "nick": session["nick"],
            "character": session["character"],
            "ip": session["ip"],
            "country": session["country"],
            "location": session["location"],
            "isp": session["isp"],
            "device": session["device"],
            "duration_s": duration,
        })

    def _read_all(self) -> list[dict]:
        if not self.log_path.is_file():
            return []
        items = []
        try:
            with self.log_path.open("r", encoding="utf-8") as fp:
                for line in fp:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                        if isinstance(obj, dict):
                            items.append(obj)
                    except ValueError:
                        continue
        except OSError:
            return []
        return items

    def _enrich_geo(self, row: dict) -> dict:
        ip = row.get("ip", "")
        if _is_private_ip(ip):
            row["location"] = "本地 / 内网"
            return row
        cached = self._geo_cache.get(ip)
        if cached:
            row["location"] = cached.get("location") or row.get("location") or ""
            row["isp"] = cached.get("isp") or row.get("isp") or ""
            if cached.get("country"):
                row["country"] = cached["country"]
        return row

    def summary(self, q: str = "", event_type: str = "all", limit: int = 300) -> dict:
        now, _, today = _now_local()
        rows = self._read_all()
        with self._lock:
            active_list = []
            for s in self._active.values():
                item = dict(s)
                item["duration_s"] = round(max(0.0, now - s["joined_ts"]), 1)
                item["duration_text"] = _format_duration(item["duration_s"])
                item["character_label"] = CHARACTER_LABELS.get(item.get("character", ""), item.get("character", ""))
                self._enrich_geo(item)
                active_list.append(item)

        total_pages = 0
        today_pages = 0
        total_joins = 0
        unique_ips: set[str] = set()
        today_ips: set[str] = set()
        ip_stats: dict[str, dict] = {}

        for row in rows:
            self._enrich_geo(row)
            ev = row.get("event", "")
            ip = row.get("ip", "unknown")
            t_str = row.get("time", "")
            is_today = t_str.startswith(today)
            unique_ips.add(ip)
            if is_today:
                today_ips.add(ip)
            if ev == "page":
                total_pages += 1
                if is_today:
                    today_pages += 1
            elif ev == "join":
                total_joins += 1

            st = ip_stats.get(ip)
            if not st:
                st = ip_stats[ip] = {
                    "ip": ip,
                    "location": row.get("location") or "未知地区",
                    "isp": row.get("isp") or "",
                    "country": row.get("country") or "",
                    "device": row.get("device") or "",
                    "pages": 0,
                    "joins": 0,
                    "total_duration_s": 0.0,
                    "nicks": [],
                    "first_seen": t_str,
                    "last_seen": t_str,
                }
            if row.get("location") and row["location"] not in ("解析中…", "未知地区"):
                st["location"] = row["location"]
            if row.get("isp"):
                st["isp"] = row["isp"]
            if row.get("device"):
                st["device"] = row["device"]
            if ev == "page":
                st["pages"] += 1
            elif ev == "join":
                st["joins"] += 1
            elif ev == "leave":
                st["total_duration_s"] += float(row.get("duration_s") or 0)
            nick = row.get("nick")
            if nick and nick not in st["nicks"]:
                st["nicks"].append(nick)
            if t_str >= st["last_seen"]:
                st["last_seen"] = t_str

        needle = q.strip().lower()
        filtered = []
        for row in reversed(rows):
            ev = row.get("event", "")
            if event_type == "live" and ev not in ("join", "rename", "leave"):
                continue
            if event_type == "page" and ev != "page":
                continue
            if needle:
                hay = " ".join(str(row.get(k, "")) for k in ("ip", "location", "isp", "nick", "old_nick", "device", "time", "path")).lower()
                if needle not in hay:
                    continue
            out = dict(row)
            out["event_label"] = EVENT_LABELS.get(ev, ev)
            out["character_label"] = CHARACTER_LABELS.get(out.get("character", ""), out.get("character", ""))
            out["duration_text"] = _format_duration(out.get("duration_s"))
            filtered.append(out)
            if len(filtered) >= limit:
                break

        ip_ranking = sorted(ip_stats.values(), key=lambda x: x["last_seen"], reverse=True)
        for st in ip_ranking:
            st["duration_text"] = _format_duration(st["total_duration_s"]) if st["total_duration_s"] > 0 else "—"
            st["nicks"] = st["nicks"][-6:]

        return {
            "generated_at": _now_local()[1],
            "log_path": str(self.log_path),
            "stats": {
                "online_now": len(active_list),
                "total_pages": total_pages,
                "today_pages": today_pages,
                "total_joins": total_joins,
                "unique_ips": len(unique_ips),
                "today_ips": len(today_ips),
                "total_events": len(rows),
            },
            "active": sorted(active_list, key=lambda x: x["joined_ts"], reverse=True),
            "ip_summary": ip_ranking[:100],
            "events": filtered,
        }


tracker = VisitTracker()


DASHBOARD_HTML = r"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>华师珠海附中 · 访问历史面板（仅本机）</title>
<style>
  :root {
    --bg: #f4f7f7;
    --card: #ffffff;
    --ink: #17343e;
    --muted: #5a727b;
    --line: #dbe5e5;
    --teal: #006c60;
    --teal-soft: #e3f2ef;
    --blue: #1e62a0;
    --amber: #9c6210;
    --gray: #61747c;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 "Microsoft YaHei UI", "PingFang SC", sans-serif; background: var(--bg); color: var(--ink); }
  header { background: var(--card); border-bottom: 1px solid var(--line); padding: 16px 24px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
  header h1 { margin: 0; font-size: 19px; letter-spacing: .3px; }
  header .sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; background: var(--teal-soft); color: var(--teal); font-size: 12px; font-weight: 600; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #0f9d78; }
  main { max-width: 1220px; margin: 0 auto; padding: 20px 24px 40px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 18px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; }
  .card .label { font-size: 12px; color: var(--muted); }
  .card .value { font-size: 26px; font-weight: 700; margin-top: 4px; color: var(--ink); }
  .card .hint { font-size: 11px; color: var(--muted); margin-top: 2px; }
  section { background: var(--card); border: 1px solid var(--line); border-radius: 12px; margin-bottom: 18px; overflow: hidden; }
  .sec-head { padding: 12px 16px; border-bottom: 1px solid var(--line); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
  .sec-head h2 { margin: 0; font-size: 15px; }
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  input, select, button { font: inherit; font-size: 13px; padding: 6px 10px; border: 1px solid var(--line); border-radius: 8px; background: #fff; color: var(--ink); }
  input { min-width: 220px; }
  button { cursor: pointer; background: #f8fbfb; }
  button:hover { background: var(--teal-soft); border-color: #a9d1ca; }
  button.primary { background: var(--teal); color: #fff; border-color: var(--teal); }
  .wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 9px 12px; text-align: left; border-bottom: 1px solid #edf2f2; white-space: nowrap; }
  th { background: #f8fbfb; color: var(--muted); font-weight: 600; position: sticky; top: 0; }
  tr:last-child td { border-bottom: 0; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .ev-page { background: #eef3f7; color: var(--blue); }
  .ev-join { background: #e3f5ef; color: var(--teal); }
  .ev-rename { background: #fff3de; color: var(--amber); }
  .ev-leave { background: #f1f3f4; color: var(--gray); }
  .mono { font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
  .empty { padding: 24px; text-align: center; color: var(--muted); font-size: 13px; }
  .tabs { display: flex; gap: 6px; }
  .tabs button.active { background: var(--teal); color: #fff; border-color: var(--teal); }
  .meta { font-size: 12px; color: var(--muted); }
  footer { text-align: center; font-size: 12px; color: var(--muted); padding-top: 8px; }
</style>
</head>
<body>
<header>
  <div>
    <h1>华师珠海附中 · 访问历史面板</h1>
    <div class="sub">仅监听本机 127.0.0.1，外网无法访问 · 日志位置：<span class="mono" id="logPath">-</span></div>
  </div>
  <div class="controls">
    <span class="pill"><span class="dot"></span><span id="updatedAt">加载中…</span></span>
    <label class="meta"><input type="checkbox" id="autoRefresh" checked style="min-width:0;vertical-align:middle"> 自动刷新(10s)</label>
    <button id="refreshBtn" class="primary">立即刷新</button>
    <a href="/api/export"><button type="button">导出 JSONL</button></a>
  </div>
</header>
<main>
  <div class="cards">
    <div class="card"><div class="label">当前在线人数</div><div class="value" id="stOnline">0</div><div class="hint">实时联机房间</div></div>
    <div class="card"><div class="label">今日网页访问</div><div class="value" id="stTodayPages">0</div><div class="hint">累计 <span id="stTotalPages">0</span> 次打开</div></div>
    <div class="card"><div class="label">独立访客 IP</div><div class="value" id="stUniqueIps">0</div><div class="hint">今日 <span id="stTodayIps">0</span> 个 IP</div></div>
    <div class="card"><div class="label">累计进房人次</div><div class="value" id="stJoins">0</div><div class="hint">总记录 <span id="stEvents">0</span> 条</div></div>
  </div>

  <section>
    <div class="sec-head">
      <h2>当前在线玩家</h2>
      <span class="meta" id="activeCount">0 人</span>
    </div>
    <div class="wrap" id="activeWrap"></div>
  </section>

  <section>
    <div class="sec-head">
      <div class="tabs">
        <button id="tabEvents" class="active">访问时间线</button>
        <button id="tabIps">按访客 IP 汇总</button>
      </div>
      <div class="controls">
        <select id="typeFilter">
          <option value="all">全部事件</option>
          <option value="live">仅联机（进/改/离）</option>
          <option value="page">仅网页打开</option>
        </select>
        <input id="searchInput" placeholder="搜索昵称 / IP / 城市 / 设备…">
      </div>
    </div>
    <div class="wrap" id="tableWrap"></div>
  </section>
  <footer>提示：归属地为 IP 级大致位置（非 GPS），内网/本机测试显示“本地 / 内网”。</footer>
</main>
<script>
const $ = id => document.getElementById(id);
let tab = 'events';
let lastData = null;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function renderActive(list) {
  $('activeCount').textContent = `${list.length} 人`;
  if (!list.length) {
    $('activeWrap').innerHTML = '<div class="empty">当前暂无玩家在线</div>';
    return;
  }
  const rows = list.map(r => `<tr>
    <td><b>${esc(r.nick)}</b></td>
    <td>${esc(r.character_label)}</td>
    <td class="mono">${esc(r.ip)}</td>
    <td>${esc(r.location)}${r.isp ? ` <span class="meta">(${esc(r.isp)})</span>` : ''}</td>
    <td>${esc(r.device)}</td>
    <td>${esc(r.joined_time)}</td>
    <td>${esc(r.duration_text)}</td>
  </tr>`).join('');
  $('activeWrap').innerHTML = `<table><thead><tr>
    <th>昵称</th><th>角色</th><th>IP</th><th>归属地 / 运营商</th><th>设备</th><th>进房时间</th><th>已在线</th>
  </tr></thead><tbody>${rows}</tbody></table>`;
}

function renderEvents(list) {
  if (!list.length) {
    $('tableWrap').innerHTML = '<div class="empty">暂无匹配的访问记录</div>';
    return;
  }
  const rows = list.map(r => {
    let detail = '';
    if (r.event === 'page') detail = esc(r.path || '/');
    else if (r.event === 'join') detail = `<b>${esc(r.nick)}</b> (${esc(r.character_label)})`;
    else if (r.event === 'rename') detail = `${esc(r.old_nick)} → <b>${esc(r.nick)}</b> (${esc(r.character_label)})`;
    else if (r.event === 'leave') detail = `<b>${esc(r.nick)}</b> · 停留 ${esc(r.duration_text || '0秒')}`;
    return `<tr>
      <td class="mono">${esc(r.time)}</td>
      <td><span class="badge ev-${esc(r.event)}">${esc(r.event_label)}</span></td>
      <td>${detail}</td>
      <td class="mono">${esc(r.ip)}</td>
      <td>${esc(r.location)}${r.isp ? ` <span class="meta">(${esc(r.isp)})</span>` : ''}</td>
      <td>${esc(r.device)}</td>
    </tr>`;
  }).join('');
  $('tableWrap').innerHTML = `<table><thead><tr>
    <th>时间</th><th>事件</th><th>详情（昵称 / 路径 / 时长）</th><th>IP</th><th>归属地 / 运营商</th><th>设备</th>
  </tr></thead><tbody>${rows}</tbody></table>`;
}

function renderIps(list) {
  if (!list.length) {
    $('tableWrap').innerHTML = '<div class="empty">暂无访客记录</div>';
    return;
  }
  const rows = list.map(r => `<tr>
    <td class="mono">${esc(r.ip)}</td>
    <td>${esc(r.location)}${r.isp ? ` <span class="meta">(${esc(r.isp)})</span>` : ''}</td>
    <td>${esc((r.nicks || []).join('、') || '—')}</td>
    <td>${esc(r.device)}</td>
    <td>${r.pages}</td>
    <td>${r.joins}</td>
    <td>${esc(r.duration_text)}</td>
    <td class="mono">${esc(r.last_seen)}</td>
  </tr>`).join('');
  $('tableWrap').innerHTML = `<table><thead><tr>
    <th>IP</th><th>归属地 / 运营商</th><th>用过的昵称</th><th>最近设备</th><th>打开次数</th><th>进房次数</th><th>累计时长</th><th>最近访问</th>
  </tr></thead><tbody>${rows}</tbody></table>`;
}

function render(data) {
  lastData = data;
  $('logPath').textContent = data.log_path;
  $('updatedAt').textContent = `更新于 ${data.generated_at}`;
  $('stOnline').textContent = data.stats.online_now;
  $('stTodayPages').textContent = data.stats.today_pages;
  $('stTotalPages').textContent = data.stats.total_pages;
  $('stUniqueIps').textContent = data.stats.unique_ips;
  $('stTodayIps').textContent = data.stats.today_ips;
  $('stJoins').textContent = data.stats.total_joins;
  $('stEvents').textContent = data.stats.total_events;
  renderActive(data.active || []);
  if (tab === 'events') renderEvents(data.events || []);
  else renderIps(data.ip_summary || []);
}

async function load() {
  const q = encodeURIComponent($('searchInput').value.trim());
  const type = encodeURIComponent($('typeFilter').value);
  try {
    const res = await fetch(`/api/visits?q=${q}&type=${type}&limit=300`, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    render(await res.json());
  } catch (e) {
    $('updatedAt').textContent = '刷新失败';
  }
}

$('tabEvents').onclick = () => {
  tab = 'events';
  $('tabEvents').classList.add('active');
  $('tabIps').classList.remove('active');
  $('typeFilter').hidden = false;
  if (lastData) renderEvents(lastData.events || []);
};
$('tabIps').onclick = () => {
  tab = 'ips';
  $('tabIps').classList.add('active');
  $('tabEvents').classList.remove('active');
  $('typeFilter').hidden = true;
  if (lastData) renderIps(lastData.ip_summary || []);
};
$('refreshBtn').onclick = load;
$('typeFilter').onchange = load;
let timer;
$('searchInput').oninput = () => { clearTimeout(timer); timer = setTimeout(load, 180); };
setInterval(() => { if ($('autoRefresh').checked && !document.hidden) load(); }, 10000);
load();
</script>
</body>
</html>
"""


class _AdminHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path in ("/", "/index.html"):
            body = DASHBOARD_HTML.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif parsed.path == "/api/visits":
            qs = urllib.parse.parse_qs(parsed.query)
            q = (qs.get("q") or [""])[0]
            event_type = (qs.get("type") or ["all"])[0]
            try:
                limit = max(1, min(1000, int((qs.get("limit") or ["300"])[0])))
            except ValueError:
                limit = 300
            data = tracker.summary(q=q, event_type=event_type, limit=limit)
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif parsed.path == "/api/export":
            raw = tracker.log_path.read_bytes() if tracker.log_path.is_file() else b""
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="zhhf-visits.jsonl"')
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        else:
            self.send_error(404)

    def log_message(self, *args):
        pass


def start_admin_server(port: int = 18786) -> ThreadingHTTPServer:
    httpd = ThreadingHTTPServer(("127.0.0.1", port), _AdminHandler)
    threading.Thread(target=httpd.serve_forever, name="zhhf-admin-http", daemon=True).start()
    return httpd
