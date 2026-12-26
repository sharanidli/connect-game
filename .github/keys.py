"""Writes keys.json for the site: the day keys for yesterday and today in India, plus
tomorrow's when run in the last half hour before midnight India time (so it is up when the
day opens). Same keys as the Apps Script doGet(?keys): HMAC-SHA256(DAY_SECRET,
"connect-day:" + date), base64url. Also copies the regulars' score bands ("dist") from the
web app, so phones never need the web app to start a day. DAY_SECRET comes from the repo's
Actions secrets; it is never in the site.

keys.py past: writes past_keys.json instead, the keys of every day from Day 1 to yesterday in
India. The game reads it only when a player opens an older puzzle they have earned."""
import base64, hashlib, hmac, json, os, sys, urllib.request
from datetime import date, datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
secret = base64.b64decode(os.environ["DAY_SECRET"])
now = datetime.now(IST)
days = [now.date() - timedelta(days=1), now.date()]
if now.hour == 23 and now.minute >= 30:
    days.append(now.date() + timedelta(days=1))


def key(d):
    mac = hmac.new(secret, ("connect-day:" + d.isoformat()).encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode()


if sys.argv[1:] == ["past"]:
    first, n = date(2026, 11, 13), (now.date() - date(2026, 11, 13)).days
    print(json.dumps({"keys": {(first + timedelta(days=i)).isoformat(): key(first + timedelta(days=i)) for i in range(n)}}))
    sys.exit(0)

out = {"keys": {d.isoformat(): key(d) for d in days}, "updated": now.isoformat(timespec="minutes")}
try:
    with urllib.request.urlopen(os.environ.get("LOG_URL", "") + "?keys=1", timeout=30) as r:
        dist = json.load(r).get("dist")
    if dist:
        out["dist"] = dist
except Exception:
    pass
print(json.dumps(out))
