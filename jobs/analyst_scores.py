"""
Member and Wall Street analyst scores: measures every rating against the S&P 500 and ranks
everyone with enough calls (features/ratings.py). Runs after prices and analysts each night.
"""
from features import ratings


def run(conn, limit=None):
    return ratings.score_all(conn)
