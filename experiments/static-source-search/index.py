"""Committed-blob publisher and offline semantic validator (policy/format v2).

Validation regenerates corpus and postings from Git, not manifest assertions.
No manifest or authority is emitted until the finalized database passes.
"""
import argparse
import hashlib
import json
import pathlib
import sqlite3
import subprocess

FORMAT = 'static-source-sqlite-v2'
SCHEMA = """CREATE TABLE source(id INTEGER PRIMARY KEY, path TEXT UNIQUE, oid TEXT, body TEXT, nonascii INTEGER);
CREATE VIRTUAL TABLE search USING fts5(body, folded, content='', detail=column, columnsize=0, tokenize='trigram case_sensitive 1');"""
FOLD = str.maketrans('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')


def corpus(repo, revision):
    def git(*args):
        return subprocess.check_output(['git', '-C', str(repo), *args])
    commit = git('rev-parse', '--verify', revision + '^{commit}').decode().strip()
    rows, skipped = [], []
    extensions = {'.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.md', '.css', '.html', '.py', '.sh'}
    for record in git('ls-tree', '-rz', '--full-tree', commit).split(b'\0'):
        if not record:
            continue
        header, path_bytes = record.split(b'\t', 1)
        mode, kind, oid = header.decode().split()
        path = path_bytes.decode('utf-8', errors='strict')
        assert 0 < len(path_bytes) <= 1024 and not path.startswith('/') and not any(ord(c) < 32 or ord(c) == 127 for c in path) and not any(p in {'.', '..'} for p in path.split('/')), 'invalid corpus path'
        reason = None
        if kind != 'blob' or mode not in {'100644', '100755'}:
            reason = 'not-regular-blob'
        elif pathlib.PurePosixPath(path).suffix not in extensions or path.startswith(('vendor/', 'experiments/')) or path.endswith(('lock.json', 'lock.yaml')):
            reason = 'prototype-corpus-policy'
        elif int(git('cat-file', '-s', oid)) > 1_000_000:
            reason = 'over-1MB'
        else:
            raw = git('cat-file', 'blob', oid)
            try:
                text = raw.decode('utf-8')
                if '\0' in text:
                    raise ValueError('binary')
            except (UnicodeError, ValueError):
                reason = 'not-utf8-text'
        if reason:
            skipped.append({'path': path, 'reason': reason})
        else:
            rows.append((len(rows) + 1, path, oid, text, int(not text.isascii())))
    assert len(rows) + len(skipped) <= 10000
    assert sum(len(r[3].encode()) for r in rows) <= 16 * 1024 * 1024
    return commit, rows, skipped


def populate(db, rows):
    db.executescript(SCHEMA)
    db.executemany('INSERT INTO source VALUES(?,?,?,?,?)', rows)
    db.executemany('INSERT INTO search(rowid,body,folded) VALUES(?,?,?)', [(r[0], r[3], r[3].translate(FOLD)) for r in rows])
    db.execute("INSERT INTO search(search) VALUES('optimize')")
    db.commit()


def validate(repo, revision, database, manifest):
    commit, rows, skipped = corpus(repo, revision)
    raw = database.read_bytes()
    block_size = 32768
    expected_manifest = {'format': FORMAT, 'commit': commit, 'database': 'source.sqlite', 'bytes': len(raw), 'blockSize': block_size,
                         'blocks': [hashlib.sha256(raw[i:i + block_size]).hexdigest() for i in range(0, len(raw), block_size)],
                         'files': len(rows), 'sourceBytes': sum(len(r[3].encode()) for r in rows), 'skipped': skipped}
    assert manifest == expected_manifest, 'publication coverage/hash mismatch'
    db = sqlite3.connect(f'{database.resolve().as_uri()}?mode=ro', uri=True)
    expected = sqlite3.connect(':memory:')
    try:
        populate(expected, rows)
        assert db.execute('PRAGMA integrity_check').fetchone() == ('ok',), 'database integrity'
        # Exact schema prevents a different tokenizer/view/trigger from changing candidate semantics.
        schema = "SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name"
        assert db.execute(schema).fetchall() == expected.execute(schema).fetchall(), 'publication schema mismatch'
        assert db.execute('SELECT id,path,oid,body,nonascii FROM source ORDER BY id').fetchall() == rows, 'publication source invariants mismatch'
        # Fresh trusted-tokenizer generation; vocab exposes every actual posting,
        # including column and rowid. A missing source/posting or false-negative
        # candidate cannot hide behind SQLite integrity_check or a summary count.
        for connection in (db, expected):
            connection.execute("CREATE VIRTUAL TABLE temp.postings USING fts5vocab(main, search, 'instance')")
        left = db.execute('SELECT term,doc,col FROM temp.postings ORDER BY term,doc,col')
        right = expected.execute('SELECT term,doc,col FROM temp.postings ORDER BY term,doc,col')
        import itertools
        for actual, wanted in itertools.zip_longest(left, right):
            assert actual == wanted, 'publication candidate posting mismatch'
    finally:
        db.close()
        expected.close()
    return expected_manifest


def build(repo, revision, output):
    commit, rows, skipped = corpus(repo, revision)
    output.mkdir(parents=True, exist_ok=False)
    database = output / 'source.sqlite'
    db = sqlite3.connect(database)
    db.execute('PRAGMA page_size=4096')
    populate(db, rows)
    db.execute('VACUUM')
    db.close()
    raw = database.read_bytes()
    manifest = {'format': FORMAT, 'commit': commit, 'database': 'source.sqlite', 'bytes': len(raw), 'blockSize': 32768,
                'blocks': [hashlib.sha256(raw[i:i + 32768]).hexdigest() for i in range(0, len(raw), 32768)],
                'files': len(rows), 'sourceBytes': sum(len(r[3].encode()) for r in rows), 'skipped': skipped}
    validate(repo, commit, database, manifest)
    manifest_raw = json.dumps(manifest).encode()
    (output / 'manifest.json').write_bytes(manifest_raw)
    # Local build authority, selected by the trusted host, not fetched from a query URL.
    authority = {'repository': 'github-ultimate', 'commit': commit, 'database': 'source.sqlite', 'bytes': len(raw), 'manifestDigest': hashlib.sha256(manifest_raw).hexdigest()}
    (output / 'authority.json').write_text(json.dumps(authority))
    (output / 'source-only.json').write_text(json.dumps([{'path': r[1], 'oid': r[2], 'body': r[3]} for r in rows]), encoding='utf-8')
    return {k: manifest[k] for k in ('commit', 'bytes', 'files', 'sourceBytes')}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo', required=True, type=pathlib.Path)
    parser.add_argument('--revision', default='HEAD')
    parser.add_argument('--output', required=True, type=pathlib.Path)
    parser.add_argument('--validate-only', action='store_true')
    args = parser.parse_args()
    if args.validate_only:
        validate(args.repo, args.revision, args.output / 'source.sqlite', json.loads((args.output / 'manifest.json').read_bytes()))
        print('{"validated":true}')
    else:
        print(json.dumps(build(args.repo, args.revision, args.output)))
