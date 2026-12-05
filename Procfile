web: python db.py && gunicorn app:app --workers 1 --threads ${WEB_THREADS:-32} --timeout 30 --bind 0.0.0.0:${PORT:-5000}
