"""Met à jour data/data.js à partir de la base d'OSINT Framework (licence MIT).

Usage :  python scripts/update_data.py
"""
import json
import pathlib
import urllib.request

SOURCES = [
    "https://raw.githubusercontent.com/lockfale/OSINT-Framework/master/public/arf.json",
    "https://osintframework.com/arf.json",
]
OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "data.js"


def main() -> None:
    for url in SOURCES:
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                data = json.load(r)
            break
        except Exception as e:  # noqa: BLE001
            print(f"Échec : {url} ({e})")
    else:
        raise SystemExit("Aucune source disponible.")

    OUT.write_text("window.OSINT_DATA = " + json.dumps(data, ensure_ascii=False, indent=1) + ";\n", encoding="utf-8")
    print(f"OK : {OUT} mis à jour depuis {url}")


if __name__ == "__main__":
    main()
