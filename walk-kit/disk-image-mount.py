import plistlib
import sys
from pathlib import Path

wanted = Path(sys.argv[1]).resolve()
for entry in plistlib.loads(sys.stdin.buffer.read()).get("images", []):
    image_path = entry.get("image-path")
    if not image_path or Path(image_path).resolve() != wanted:
        continue
    for entity in entry.get("system-entities", []):
        mount = entity.get("mount-point")
        if mount and (Path(mount) / "BroCrew.app").is_dir():
            print(mount)
            sys.exit(0)
