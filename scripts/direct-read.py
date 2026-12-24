"""Read the disposable database with Windows file system buffering disabled."""
import ctypes as c
from ctypes import wintypes as w
import hashlib, json, os, sys, time

k = c.WinDLL("kernel32", use_last_error=True)
def api(name, result, *args):
    f = getattr(k, name)
    f.argtypes, f.restype = args, result
    def call(*a):
        v = f(*a)
        if not v or v == c.c_void_p(-1).value:
            raise c.WinError(c.get_last_error())
        return v
    return call

d, p = w.DWORD, c.c_void_p
open_file = api("CreateFileW", w.HANDLE, w.LPCWSTR, d, d, p, d, d, w.HANDLE)
alloc = api("VirtualAlloc", p, p, c.c_size_t, d, d)
read = api("ReadFile", w.BOOL, w.HANDLE, p, d, c.POINTER(d), p)
close = api("CloseHandle", w.BOOL, w.HANDLE)
path = sys.argv[1]
# Exclusive open also checks for a handle left by an earlier launch.
size = os.path.getsize(path)
handle = open_file(path, 0x80000000, 0, None, 3, 0x20000000, None)
chunk = 4 * 1024**2
buf = alloc(None, chunk, 0x3000, 4)
data = (c.c_ubyte * chunk).from_address(buf)
count = d()
assert size >= 3 * 1024**3 and size % 4096 == 0
def scan(length, digest=None):
    start = time.perf_counter()
    while length:
        n = min(chunk, length)
        read(handle, buf, n, c.byref(count), None)
        assert count.value == n
        if digest is not None:
            digest.update(memoryview(data).cast("B")[:n])
        length -= n
    return time.perf_counter() - start

if sys.argv[2] == "speed":
    length = 3 * 1024**3
    seconds = scan(length)
    print(json.dumps(dict(bytes=length, seconds=seconds, MBps=length / 1e6 / seconds)))
else:
    sha = hashlib.sha256()
    seconds = scan(size, sha)
    print(json.dumps(dict(bytes=size, seconds=seconds, sha256=sha.hexdigest())))
close(handle)
