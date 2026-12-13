from pathlib import Path
import sys

ROOT_DIR = str(Path(__file__).resolve().parent.parent)
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from app.utils.encoding import force_utf8_output

force_utf8_output()

from app.db import get_connection

conn = get_connection()
print("✅ Connected successfully:", conn)
conn.close()
