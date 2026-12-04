# Replace non-ASCII characters in ExtendScript files with \uXXXX escapes (ExtendScript reads files as Latin-1 unless BOM).
import sys, pathlib
for p in sys.argv[1:]:
    s = pathlib.Path(p).read_text(encoding='utf-8')
    out = ''.join(c if ord(c) < 128 else '\\u%04x' % ord(c) for c in s)
    pathlib.Path(p).write_text(out, encoding='ascii')
