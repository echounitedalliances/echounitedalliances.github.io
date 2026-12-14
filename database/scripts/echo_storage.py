"""Supabase Storage for Echo's local tools, over its S3 protocol.

The keys live in .env at the repository root (git-ignored; .env.example
lists them). They are read here and nowhere else, and never printed: an S3
access key can write anything in the project's Storage, so it stays on the
machine that runs the weekly build.

The bucket the site reads is public -- anyone may GET a file by its URL,
which is what lets the departure boards and timetables load without a key --
and only these keys may write to it.
"""
from __future__ import annotations

import gzip
import os
import re
from pathlib import Path

import boto3
from botocore.config import Config

REPO = Path(__file__).resolve().parents[2]
PROJECT_REF = 'ehthjudmsptplumafglo'
BUCKET = 'schedule'
PUBLIC_BASE = f'https://{PROJECT_REF}.supabase.co/storage/v1/object/public/{BUCKET}/'


REQUIRED = ('SUPABASE_S3_ENDPOINT', 'SUPABASE_S3_REGION',
            'SUPABASE_S3_ACCESS_KEY_ID', 'SUPABASE_S3_SECRET_ACCESS_KEY')


def _env() -> dict[str, str]:
    values: dict[str, str] = {}
    path = REPO / '.env'
    if path.exists():
        for line in path.read_text(encoding='utf-8').splitlines():
            m = re.match(r'^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$', line)
            if m:
                values[m[1]] = m[2].strip('\'"')
    # The process environment wins, so a CI runner can supply them instead.
    # ALL of them: this once took from the environment only the keys .env
    # already had plus the two secret ones, so a runner -- which has no .env --
    # never saw the endpoint or the region, and the first weekly on GitHub
    # (10 December 2026) stopped at the upload with both "missing".
    for k in set(values) | set(REQUIRED):
        if os.environ.get(k):
            values[k] = os.environ[k]
    return values


def client():
    env = _env()
    missing = [k for k in REQUIRED if not env.get(k)]
    if missing:
        raise SystemExit(f'.env is missing {", ".join(missing)} (see .env.example).')
    return boto3.client(
        's3',
        endpoint_url=env['SUPABASE_S3_ENDPOINT'],
        region_name=env['SUPABASE_S3_REGION'],
        aws_access_key_id=env['SUPABASE_S3_ACCESS_KEY_ID'],
        aws_secret_access_key=env['SUPABASE_S3_SECRET_ACCESS_KEY'],
        config=Config(s3={'addressing_style': 'path'}, retries={'max_attempts': 10, 'mode': 'adaptive'},
                      max_pool_connections=16),
    )


def _put_json_once(s3, key: str, body: bytes, *, compress: bool = True, max_age: int = 1800) -> None:
    """One file, gzip-compressed, cacheable for half an hour by default."""
    extra = {'ContentType': 'application/json', 'CacheControl': f'public, max-age={max_age}'}
    if compress:
        body = gzip.compress(body, compresslevel=9, mtime=0)
        extra['ContentEncoding'] = 'gzip'
    s3.put_object(Bucket=BUCKET, Key=key, Body=body, **extra)


def put_json(s3, key: str, body: bytes, *, compress: bool = True, max_age: int = 1800) -> None:
    """put_json with patience for Supabase's "SlowDown": botocore's own
    retries (adaptive, 10 tries) wait seconds; a pool that is out of
    database connections needs tens of seconds to free up."""
    import time
    from botocore.exceptions import ClientError
    for wait in (15, 30, 60, 120, None):
        try:
            return _put_json_once(s3, key, body, compress=compress, max_age=max_age)
        except ClientError as e:
            if wait is None or e.response.get('Error', {}).get('Code') not in ('SlowDown', '503', 'ServiceUnavailable'):
                raise
            print(f'    storage busy on {key}; waiting {wait}s', flush=True)
            time.sleep(wait)
