import hashlib
import os
import sys

workspace = os.path.realpath(sys.argv[1])
assert os.path.isdir(workspace) and workspace == sys.argv[1]
h = hashlib.sha256(os.fsencode(workspace)).hexdigest()
print(f"{h[:8]}-{h[8:12]}-5{h[13:16]}-a{h[17:20]}-{h[20:32]}")
