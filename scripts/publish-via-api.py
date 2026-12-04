#!/usr/bin/env python3
"""Publish the working tree to GitHub through the REST API (no git push needed).

Usage: GH_TOKEN=... python3 scripts/publish-via-api.py <repo-dir> <owner/repo> <tag> "<message>"

Uploads every file of <repo-dir> (respecting a small ignore list) as one commit on main,
then creates the tag, which starts the Release workflow. Files not in <repo-dir> are removed
from the commit's tree, so the repository mirrors the directory exactly.
"""
import base64, json, os, sys, urllib.request, urllib.error

IGNORE_DIRS = {".git", "dist", "node_modules", "__pycache__"}
IGNORE_SUFFIX = (".pem", ".pyc")

def api(method, path, token, body=None):
    req = urllib.request.Request("https://api.github.com" + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
                 "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "lumo-publisher"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        raise SystemExit(f"GitHub API {method} {path} failed: {e.code} {e.read().decode()[:400]}")

def files(root):
    for d, dirs, names in os.walk(root):
        dirs[:] = [x for x in dirs if x not in IGNORE_DIRS]
        for n in names:
            if n.endswith(IGNORE_SUFFIX) or n == ".DS_Store":
                continue
            p = os.path.join(d, n)
            yield os.path.relpath(p, root).replace(os.sep, "/"), p

def main():
    root, repo, tag, message = sys.argv[1:5]
    token = os.environ["GH_TOKEN"]
    ref = api("GET", f"/repos/{repo}/git/ref/heads/main", token)
    parent = ref["object"]["sha"]
    tree = []
    for rel, p in sorted(files(root)):
        data = open(p, "rb").read()
        blob = api("POST", f"/repos/{repo}/git/blobs", token, {"content": base64.b64encode(data).decode(), "encoding": "base64"})
        mode = "100755" if os.access(p, os.X_OK) and (rel.endswith(".sh") or rel.endswith(".command")) else "100644"
        tree.append({"path": rel, "mode": mode, "type": "blob", "sha": blob["sha"]})
    new_tree = api("POST", f"/repos/{repo}/git/trees", token, {"tree": tree})
    commit = api("POST", f"/repos/{repo}/git/commits", token, {"message": message, "tree": new_tree["sha"], "parents": [parent]})
    api("PATCH", f"/repos/{repo}/git/refs/heads/main", token, {"sha": commit["sha"], "force": False})
    if tag:
        api("POST", f"/repos/{repo}/git/refs", token, {"ref": f"refs/tags/{tag}", "sha": commit["sha"]})
    print(f"published {len(tree)} files as {commit['sha'][:7]}" + (f", tagged {tag}" if tag else ""))

if __name__ == "__main__":
    main()
