# One image for every KEYN process (render.yaml runs it three ways; any Docker host can):
#   web     default CMD (gunicorn), KEYN_ROLE=web, or all for a single process doing everything
#   worker  python worker.py
#   jobs    python -m jobs.run nightly
# Settings come from the environment (docs/setup/hosting.md); nothing secret is baked in.
# It lives in deploy/ (not the repo root) so Railway keeps its current build until the move.
# Build from the repo root: docker build -f deploy/Dockerfile .  (ignore list: Dockerfile.dockerignore)
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# Dependencies first, so a code-only change reuses this layer
COPY requirements.txt .
RUN pip install -r requirements.txt

# Code stays owned by root: the app never writes to its own folder, so its user can't either
RUN useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin keyn
COPY . .
USER keyn

# Hosts set PORT (Render: 10000). One gunicorn worker with many threads keeps one shared
# in-memory cache per instance (as on Railway); scale with instances, or WEB_CONCURRENCY.
ENV PORT=5000
EXPOSE 5000
CMD ["sh", "-c", "exec gunicorn app:app --workers ${WEB_CONCURRENCY:-1} --threads ${WEB_THREADS:-32} --timeout ${WEB_TIMEOUT:-30} --graceful-timeout 20 --bind 0.0.0.0:${PORT}"]

# Probes /healthz only where gunicorn is the main process; worker and job containers pass.
# (Render checks healthCheckPath itself; this serves plain Docker, Compose and similar.)
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD python -c "import os,sys,urllib.request; b'gunicorn' in open('/proc/1/cmdline','rb').read() or sys.exit(0); urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ.get('PORT', '5000'), timeout=4)"
