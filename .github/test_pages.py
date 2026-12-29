import base64
from datetime import datetime, timedelta, timezone
import gzip
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import pages

NOW=datetime(2026,12,29,20,tzinfo=timezone.utc)
SAMPLE=['mg','2026-12-30','19:00','Movie </script> & Friends',False]


class Pages(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir,os.getcwd())
        os.chdir(temp.name)
        Path('index.html').write_text('<script id="cinema-current" type="application/json">{}</script>')
        for name in pages.FILES:
            Path(name).write_text('{"rows":[]}' if name=='listings.json' else '{}')

    def build(self,age):
        data=dict(asof=NOW.isoformat(),rows=[SAMPLE])
        payload=base64.b64encode(gzip.compress(json.dumps(data).encode())).decode()
        Path('event').write_text(json.dumps(dict(client_payload=dict(schedule=payload))))
        with patch.dict(os.environ,GITHUB_EVENT_PATH='event',GITHUB_OUTPUT='out',GITHUB_EVENT_NAME='push'):
            pages.receive(NOW)
            pages.build(NOW+age)
        self.assertEqual(Path('_site/listings.json').read_text(),Path('listings.json').read_text())
        self.assertEqual({p.name for p in Path('_site').iterdir()},set(pages.FILES)|{'index.html'})
        return Path('_site/index.html').read_text()

    def test_transfer(self):
        html=self.build(timedelta())
        self.assertEqual(html.count('</script>'),1)
        self.assertIn('Friends',html)

    def test_elapsed(self):
        self.assertNotIn('Friends',self.build(timedelta(days=2)))

    def test_expiry(self):
        with patch.object(pages,'MAX_AGE',timedelta(hours=1)):
            self.assertNotIn('Friends',self.build(timedelta(hours=1)))

    def test_minimal_delivery(self):
        row=dict(adapter=SAMPLE[0],date=SAMPLE[1],time=SAMPLE[2],title=SAMPLE[3])
        sold=SAMPLE[:4]+[True]
        def added(*verified):
            return list(pages.additions([SAMPLE,sold],dict(rows=list(verified))))
        self.assertEqual(added(row),[sold])
        self.assertFalse(added(dict(row,availability='Sold out')))
        self.assertFalse(added(dict(row,title='Another film')))
        self.assertFalse(added(row,row))
        self.assertEqual(added(),[SAMPLE,sold])

    def test_strict_schema(self):
        for i,bad in enumerate(['ff','2027-01-11','24:00','',1]):
            row=SAMPLE.copy()
            row[i]=bad
            with self.assertRaises(ValueError):
                pages.validate(dict(asof=NOW.isoformat(),rows=[row]),NOW)


if __name__=='__main__':
    unittest.main()
