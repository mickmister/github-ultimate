"""Build a read-only search snapshot from committed Git blobs, never the working tree."""
import argparse
import hashlib
import json
import pathlib
import sqlite3
import subprocess


def build(repo, revision, output):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(repo), *args])

    commit = git("rev-parse", "--verify", revision + "^{commit}").decode().strip()
    output.mkdir(parents=True, exist_ok=False)
    database = output / "source.sqlite"
    db = sqlite3.connect(database)
    db.execute("PRAGMA page_size=4096")
    db.execute("CREATE TABLE source(id INTEGER PRIMARY KEY, path TEXT UNIQUE, oid TEXT, body TEXT, nonascii INTEGER)")
    db.execute("CREATE VIRTUAL TABLE search USING fts5(body, folded, content='', detail=column, columnsize=0, tokenize='trigram case_sensitive 1')")
    skipped, files, source_bytes = [], 0, 0
    extensions = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".yml", ".yaml", ".md", ".css", ".html", ".py", ".sh"}
    ascii_fold = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")
    for record in git("ls-tree", "-rz", "--full-tree", commit).split(b"\0"):
        if not record:
            continue
        header, path_bytes = record.split(b"\t", 1)
        mode, kind, oid = header.decode().split()
        path = path_bytes.decode("utf-8", errors="strict")
        if kind != "blob" or mode not in {"100644", "100755"}:
            skipped.append({"path": path, "reason": "not-regular-blob"})
            continue
        if pathlib.PurePosixPath(path).suffix not in extensions or path.startswith(("vendor/", "experiments/")) or path.endswith(("lock.json", "lock.yaml")):
            skipped.append({"path": path, "reason": "prototype-corpus-policy"})
            continue
        size = int(git("cat-file", "-s", oid))
        if size > 1_000_000:
            skipped.append({"path": path, "reason": "over-1MB"})
            continue
        raw = git("cat-file", "blob", oid)
        try:
            text = raw.decode("utf-8")
            if "\0" in text:
                raise ValueError("binary")
        except (UnicodeError, ValueError):
            skipped.append({"path": path, "reason": "not-utf8-text"})
            continue
        row = db.execute("INSERT INTO source(path,oid,body,nonascii) VALUES(?,?,?,?)", (path, oid, text, int(not text.isascii())))
        db.execute("INSERT INTO search(rowid,body,folded) VALUES(?,?,?)", (row.lastrowid, text, text.translate(ascii_fold)))
        source_bytes += len(raw)
        files += 1
    db.execute("INSERT INTO search(search) VALUES('optimize')")
    db.commit()
    db.execute("VACUUM")
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    db.close()
    raw = database.read_bytes()
    block_size = 32768
    manifest = {"format": "static-source-sqlite-v1", "commit": commit, "database": "source.sqlite", "bytes": len(raw), "blockSize": block_size,
                "blocks": [hashlib.sha256(raw[i:i + block_size]).hexdigest() for i in range(0, len(raw), block_size)],
                "files": files, "sourceBytes": source_bytes, "skipped": skipped}
    (output / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return {k: manifest[k] for k in ("commit", "bytes", "files", "sourceBytes")}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", required=True, type=pathlib.Path)
    parser.add_argument("--revision", default="HEAD")
    parser.add_argument("--output", required=True, type=pathlib.Path)
    args = parser.parse_args()
    print(json.dumps(build(args.repo, args.revision, args.output)))
