"""
A saved copy of the screener table (screener_data.build), so a restarted site has one to show at once
instead of making its first visitors wait while the table is built again.

  save(conn, table)      keep this table as the last copy
  load(conn)             the last copy, or None when there is none from the past day; marked table["saved"]

One row in api_snapshots: a line of JSON for the table's facts, then one per column, compressed. Going
column by column keeps memory low and never holds up the site's other threads for long.
"""
import base64
import gzip
import io
import json

KEY = "screen_table"
MAX_AGE_H = 24        # an older copy is not shown: better to wait for today's


def dumps(table):
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", compresslevel=5) as z:
        for part in ({k: v for k, v in table.items() if k not in ("cols", "index", "saved")}, *table["cols"].items()):
            z.write(json.dumps(part, separators=(",", ":"), default=str).encode() + b"\n")
    return base64.b64encode(out.getvalue()).decode()


def loads(body):
    with gzip.GzipFile(fileobj=io.BytesIO(base64.b64decode(body))) as z:
        table = json.loads(z.readline())
        table["cols"] = dict(json.loads(line) for line in z)
    if not table["n"] or any(len(v) != table["n"] for v in table["cols"].values()):
        raise ValueError("saved screener table is incomplete")
    table["saved"] = True
    return table


def save(conn, table):
    conn.execute("""INSERT INTO api_snapshots (key, body, saved_at) VALUES (%s, %s, now())
                    ON CONFLICT (key) DO UPDATE SET body = EXCLUDED.body, saved_at = now()""", (KEY, dumps(table)))


def load(conn):
    row = conn.execute("SELECT body FROM api_snapshots WHERE key = %s AND saved_at > now() - make_interval(hours => %s)",
                       (KEY, MAX_AGE_H)).fetchone()
    return loads(row[0]) if row else None
