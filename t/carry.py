import json
import os
import sys

target, old, workspace = sys.argv[1:]
with open(target) as f:
    settings = json.load(f)
with open(old) as f:
    before = json.load(f)
groups = before.get("workspaces", {}).get(workspace, before)["writable"]
settings.setdefault("workspaces", {})[workspace] = {"read": False, "writable": groups}
new = target + ".new"
with os.fdopen(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
    json.dump(settings, f, ensure_ascii=False)
    f.write("\n")
    f.flush()
    os.fsync(f.fileno())
os.replace(new, target)
print(len(groups), "groups carried over")
