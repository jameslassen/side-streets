"""Build an allowlisted Pages tree. No writes to tracked files or Git refs."""
import base64
from datetime import date, datetime, timedelta, timezone
import gzip
import io
import json
import os
from pathlib import Path
import re
import shutil
import sys
from zoneinfo import ZoneInfo

VENUES = {'ifc','flc','mg','cv','paris','modern','mom'}
MAX_AGE = timedelta(days=5)
NY = ZoneInfo('America/New_York')
CACHE = Path('.current')
FILES = ('books.json galleries.json leaflet.css leaflet.js listings.json museums.json '
         'music.json performance.json reviewed-week.json rooftops.png walk.json').split()


def validate(data, now):
    if set(data) != {'asof','rows'}:
        raise ValueError('Unexpected envelope')
    stamp = datetime.fromisoformat(data['asof'])
    first = stamp.astimezone(NY).date()
    end = first + timedelta(days=14-first.weekday())
    if stamp.tzinfo is None or stamp > now + timedelta(minutes=5):
        raise ValueError('Invalid refresh time')
    rows = data['rows']
    if not isinstance(rows,list) or not 1 <= len(rows) <= 1000:
        raise ValueError('Unexpected screening count')
    for row in rows:
        venue, day, clock, title, sold = row
        if not (venue in VENUES and first <= date.fromisoformat(day) < end
                and date.fromisoformat(day).isoformat()==day
                and re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]',clock)
                and isinstance(title,str) and title.strip() and len(title)<=400
                and title.isprintable() and type(sold) is bool):
            raise ValueError('Invalid screening')
    return stamp


def receive(now):
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
    payload = event['client_payload']['schedule']
    if len(payload)>63000:
        raise ValueError('Oversized message')
    with gzip.GzipFile(fileobj=io.BytesIO(base64.b64decode(payload,validate=True))) as stream:
        raw = stream.read(400001)
    if len(raw)>400000:
        raise ValueError('Oversized schedule')
    data = json.loads(raw)
    stamp = validate(data,now)
    if now-stamp > timedelta(hours=1):
        raise ValueError('Stale dispatch')
    CACHE.write_bytes(raw)
    with open(os.environ['GITHUB_OUTPUT'],'a') as out:
        print('day='+str(stamp.astimezone(timezone.utc).date()),file=out)


def recent(now):
    # Old keys stop being read, so routine site builds cannot prolong their lifetime.
    with open(os.environ['GITHUB_OUTPUT'],'a') as out:
        print('keys<<END',file=out)
        for i in range(MAX_AGE.days+1):
            print('cinema-v1-'+str(now.date()-timedelta(days=i))+'-',file=out)
        print('END',file=out)


def additions(rows, feed):
    # Never send a second copy of a verified schedule to readers. Only pass a
    # sold-out update if it identifies one specific, otherwise unmarked film.
    verified = {}
    for row in feed['rows']+feed.get('rollover',[]):
        slot = row['adapter'],row['date'],row['time']
        verified.setdefault(slot,[]).append(row)
    for item in rows:
        v,d,t,title,sold = item
        matches = verified.get((v,d,t),[])
        if not matches or (sold and len(matches)==1 and matches[0]['title']==title
                           and not matches[0].get('availability')):
            yield item


def build(now):
    html = Path('index.html').read_text()
    marker = '<script id="cinema-current" type="application/json">{}</script>'
    if html.count(marker)!=1:
        raise ValueError('Missing insertion point')
    data = {}
    if CACHE.is_file():
        snapshot = json.loads(CACHE.read_bytes())
        stamp = validate(snapshot,now)
        day = str(now.astimezone(NY).date())
        if stamp+MAX_AGE > now:
            rows = [r for r in snapshot['rows'] if r[1]>=day]
            if rows:
                feed = json.loads(Path('listings.json').read_text())
                data = dict(until=int((stamp+MAX_AGE).timestamp()*1000),
                            rows=list(additions(rows,feed)))
    if os.getenv('GITHUB_EVENT_NAME')=='repository_dispatch' and not data:
        raise ValueError('Refresh absent')
    blob = json.dumps(data,separators=(',',':')).replace('<',r'\u003c')
    html = html.replace(marker,marker.replace('{}',blob))
    out = Path('_site')
    out.mkdir()
    for name in FILES:
        shutil.copyfile(name,out/name)
    (out/'index.html').write_text(html)
    print('Supplemental screenings and availability changes:',len(data.get('rows',[])))


if __name__=='__main__':
    globals()[sys.argv[1]](datetime.now(timezone.utc))
