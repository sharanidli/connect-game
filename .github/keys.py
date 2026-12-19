"""Writes keys.json for the site: the day keys for yesterday and today in India, plus
tomorrow's when run in the last half hour before midnight India time (so it is up when the
day opens). Same keys as the Apps Script doGet(?keys): HMAC-SHA256(DAY_SECRET,
"connect-day:" + date), base64url. Also copies the regulars' score bands ("dist") from the
web app, so phones never need the web app to start a day. DAY_SECRET comes from the repo's
Actions secrets; it is never in the site."""
import base64, hashlib, hmac, json, os, urllib.request
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
secret = base64.b64decode(os.environ["DAY_SECRET"])
now = datetime.now(IST)
days = [now.date() - timedelta(days=1), now.date()]
if now.hour == 23 and now.minute >= 30:
    days.append(now.date() + timedelta(days=1))


def key(d):
    mac = hmac.new(secret, ("connect-day:" + d.isoformat()).encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode()


out = {"keys": {d.isoformat(): key(d) for d in days}, "updated": now.isoformat(timespec="minutes")}
try:
    with urllib.request.urlopen(os.environ.get("LOG_URL", "") + "?keys=1", timeout=30) as r:
        dist = json.load(r).get("dist")
    if dist:
        out["dist"] = dist
except Exception:
    pass
print(json.dumps(out))
