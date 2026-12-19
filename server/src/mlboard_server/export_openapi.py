"""Write the OpenAPI schema to a file without starting the server.

Usage: uv run python -m mlboard_server.export_openapi web/openapi.json
"""

import json
import sys
from pathlib import Path

from mlboard_server.main import create_app


def main() -> None:
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("openapi.json")
    schema = create_app().openapi()
    out.write_text(json.dumps(schema, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
