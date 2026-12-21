"""
gunicorn settings for a start command that gives none: Railway's service runs plain
`gunicorn app:app`, which skips the Procfile and served one request at a time (sync worker), so a
page's API calls queued behind any slow one. gunicorn reads this file from the working directory
by default; flags on a command line (Procfile, deploy/Dockerfile) still win.

One process, many threads: the score, moat and screener caches live in the process (see
deploy/Dockerfile). threads > 1 makes gunicorn use its threaded worker (gthread).
"""
import os

workers = int(os.environ.get("WEB_CONCURRENCY", 1))
threads = int(os.environ.get("WEB_THREADS", 32))
timeout = int(os.environ.get("WEB_TIMEOUT", 30))
graceful_timeout = 20
