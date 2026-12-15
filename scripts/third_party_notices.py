"""Genera THIRD_PARTY_NOTICES.md con las licencias de lo que Clipito distribuye.

Web: license-checker-rseidelsohn sobre las dependencias de producción de web/.
API: pip-licenses sobre el entorno con api/requirements.txt instalado.

Desde la raíz, con el entorno de la API activo (pip install -r api/requirements.txt pip-licenses, en un entorno limpio):

    python scripts/third_party_notices.py            # escribe THIRD_PARTY_NOTICES.md
    python scripts/third_party_notices.py --check    # falla si el fichero no está al día

La salida no lleva fechas ni rutas locales, así que dos ejecuciones dan el mismo fichero.
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
OUT = ROOT / "THIRD_PARTY_NOTICES.md"

# Paquetes de producción de web/ que son solo del build (lo que cuelga de vite y de nadie más)
# o de otra plataforma. No llegan al navegador.
NODE_ONLY_PREFIXES = ("@napi-rs/",)
# Paquetes de la API que no están en api/requirements.txt: los trae el entorno de quien genera el fichero.
PY_IGNORE = {"pip", "ruff", "pip-licenses", "prettytable", "wcwidth", "setuptools"}

TEXT_FILE_SKIP = re.compile(r"readme", re.IGNORECASE)

STATIC_TOP = """# Avisos de terceros

Clipito es software libre bajo la [licencia MIT](LICENSE). Este fichero reúne las licencias del software y de los datos de terceros que Clipito distribuye o carga, para cumplir sus condiciones. La licencia MIT cubre el código de este repositorio; no cubre el nombre Clipito ni sus logotipos, que son de la autora.

Las listas de paquetes salen de `scripts/third_party_notices.py` (`license-checker-rseidelsohn` para la web y `pip-licenses` para la API). No lo edites a mano: vuelve a generarlo con `python scripts/third_party_notices.py`.

## Casos que piden más que un nombre

### heic-to (LGPL-3.0), en el navegador

[heic-to](https://github.com/hoppergee/heic-to) 1.6.7 decodifica las fotos `.heic` que el navegador no sabe leer. Es software libre bajo la **GNU Lesser General Public License v3.0**. Lleva dentro libheif y libde265 compilados a WebAssembly, también bajo LGPL-3.0.

- **Texto de la licencia:** al final de este fichero (licencia de `heic-to`) y en <https://www.gnu.org/licenses/lgpl-3.0.html>, que remite a la [GPL-3.0](https://www.gnu.org/licenses/gpl-3.0.html).
- **Código fuente:** heic-to en <https://github.com/hoppergee/heic-to> (etiqueta de la versión 1.6.7), libheif en <https://github.com/strukturag/libheif> y libde265 en <https://github.com/strukturag/libde265>. La versión exacta está fijada en `web/package-lock.json`.
- **Se puede sustituir:** `web/src/ocr/photo.js` lo carga con `import('heic-to/csp')` solo la primera vez que hace falta una `.heic`, y Vite lo saca a un fichero propio (`assets/heic-to-*.js`) que no se mezcla con el código de Clipito. Quien quiera usar otra versión de la biblioteca cambia la versión en `web/package.json`, ejecuta `npm install` y `npm run build`; ese fichero es lo único que cambia. Un test (`web/src/notices.test.js`) comprueba que sigue siendo una importación diferida.
- **Sin modificar:** Clipito usa heic-to tal como se publica, sin cambios.

### node-forge (BSD-3-Clause)

[node-forge](https://github.com/digitalbazaar/forge) 1.4.5 se publica con doble licencia, BSD-3-Clause o GPL-2.0. Clipito lo usa **bajo la licencia BSD-3-Clause**. Lee el certificado `.p12`/`.pfx` en `web/src/certificate/`. Su texto va al final.

### lightningcss (MPL-2.0), solo del build

[lightningcss](https://github.com/parcel-bundler/lightningcss) (MPL-2.0) lo usa Vite para procesar el CSS al construir la web. Es una herramienta de compilación: no entra en el paquete que se sirve, no se modifica y no se distribuye con Clipito. Se nombra aquí por transparencia. Lo mismo vale para el resto de paquetes de la sección «Solo del build».

### Fuentes (SIL OFL 1.1)

La web sirve sus fuentes desde su propio origen, empaquetadas por Vite desde `@fontsource/inter`, `@fontsource/caveat` y `@fontsource/allura`: Inter y Caveat en la landing y las páginas legales, y Allura en la app y en la pantalla de quien firma (`/firmar/`). Ninguna página las pide a Google Fonts.

- **Inter**, de Rasmus Andersson y el proyecto Inter, bajo la [SIL Open Font License 1.1](https://openfontlicense.org/). Landing y páginas legales, por `@fontsource/inter`, desde la propia web.
- **Caveat**, de Impallari Type, bajo la [SIL Open Font License 1.1](https://openfontlicense.org/). Nota adhesiva de la landing, por `@fontsource/caveat`, desde la propia web.
- **Allura**, de TypeSETit (Robert Leuschke), bajo la [SIL Open Font License 1.1](https://openfontlicense.org/). Firma manuscrita de la app y de `/firmar/`, por `@fontsource/allura`, desde la propia web.

El resto del texto usa las fuentes del sistema (San Francisco, Helvetica, Arial).

### Datos de Tesseract (Apache-2.0)

`web/scripts/copy-ocr-assets.mjs` copia a `/ocr/` los datos de idioma `eng` y `spa` (paquetes `@tesseract.js-data/eng` y `@tesseract.js-data/spa`, versión `4.0.0_best_int`). Son los modelos `tessdata_best` del proyecto [Tesseract](https://github.com/tesseract-ocr/tessdata_best), bajo la **Apache License 2.0** (<https://www.apache.org/licenses/LICENSE-2.0>). El motor, `tesseract.js` y `tesseract.js-core`, también es Apache-2.0 y figura en la lista de la web.

### pdf.js (Apache-2.0)

[pdf.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist` 6.5.438), de Mozilla, bajo la **Apache License 2.0**. Clipito sirve su worker desde su propio origen. Su texto va al final. `web/scripts/copy-ocr-assets.mjs` copia además a `/pdfjs/` sus cmaps, de Adobe con licencia BSD de 3 cláusulas, y sus fuentes estándar: las Foxit, de PDFium con licencia BSD de 3 cláusulas, y las Liberation, de Red Hat con la GPL v2 y su excepción para documentos que incrustan la fuente. Cada carpeta lleva su licencia (`LICENSE`, `LICENSE_FOXIT` y `LICENSE_LIBERATION`).

### Modelo `qwen2.5:1.5b` (Apache-2.0)

La caja de peticiones usa, sin clave de Anthropic, el modelo local `qwen2.5:1.5b` de Ollama (`docker-compose.yml`). Es [Qwen2.5-1.5B](https://huggingface.co/Qwen/Qwen2.5-1.5B), de Alibaba Cloud, bajo la **Apache License 2.0**; solo los modelos de 3B y de 72B de esa familia llevan la licencia Qwen. Ollama (MIT) lo descarga al arrancar: Clipito no lo incluye en el repositorio ni en ninguna imagen propia. Fuente de la licencia: <https://ollama.com/library/qwen2.5:1.5b> y <https://huggingface.co/Qwen/Qwen2.5-1.5B/blob/main/LICENSE>.

### Modelo de spaCy `es_core_news_sm` (GPL-3.0)

El enmascarado de datos personales de la API usa el modelo `es_core_news_sm` 3.8.0 de spaCy, que se publica bajo **GPL-3.0**. Es un fichero de datos que `pip` instala en el entorno de la API; no se incluye en este repositorio. Quien redistribuya una imagen o un paquete que lo lleve dentro debe cumplir la GPL-3.0 para ese modelo (texto en <https://www.gnu.org/licenses/gpl-3.0.html>; fuente en <https://github.com/explosion/spacy-models>). El código de Clipito se comunica con él solo a través de spaCy.

### Servicios del `docker-compose.yml`

Ollama (MIT) y Gotenberg (MIT) se ejecutan como servicios aparte, con sus imágenes oficiales. Clipito no los redistribuye.
"""


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw).stdout


def read_text(path):
    return Path(path).read_text(encoding="utf-8", errors="replace").strip()


def web_packages():
    if not shutil.which("npx"):
        sys.exit("falta npx (Node 24)")
    raw = run(
        [
            "npx",
            "-y",
            "license-checker-rseidelsohn",
            "--production",
            "--json",
            "--excludePrivatePackages",
        ],
        cwd=WEB,
    )
    data = json.loads(raw)
    build_only = build_only_names()
    pkgs = []
    for key, v in data.items():
        name, version = key.rsplit("@", 1)
        text = ""
        lf = v.get("licenseFile")
        if lf and not TEXT_FILE_SKIP.search(Path(lf).name):
            text = read_text(WEB / lf)
        pkgs.append(
            {
                "name": name,
                "version": version,
                "license": normalize_spdx(v.get("licenses", "desconocida")),
                "url": v.get("repository", ""),
                "text": text,
                "build_only": name in build_only or name.startswith(NODE_ONLY_PREFIXES),
            }
        )
    return sorted(pkgs, key=lambda p: p["name"].lower())


def normalize_spdx(lic):
    if isinstance(lic, list):
        lic = " OR ".join(lic)
    return lic.replace("*", "").strip()


def manifest(name):
    p = WEB / "node_modules" / name / "package.json"
    return json.loads(p.read_text()) if p.exists() else {}


def reachable(roots):
    seen, stack = set(), list(roots)
    while stack:
        n = stack.pop()
        if n in seen:
            continue
        seen.add(n)
        m = manifest(n)
        stack.extend((m.get("dependencies") or {}).keys())
        stack.extend((m.get("optionalDependencies") or {}).keys())
    return seen


def build_only_names():
    """Lo que alcanza vite y no alcanza ninguna otra dependencia de producción."""
    deps = set(json.loads((WEB / "package.json").read_text())["dependencies"])
    others = reachable(deps - {"vite"})
    return reachable({"vite"}) - others


def py_packages():
    if not shutil.which("pip-licenses"):
        sys.exit("falta pip-licenses (pip install pip-licenses)")
    raw = run(
        [
            "pip-licenses",
            "--format=json",
            "--from=mixed",
            "--with-urls",
            "--with-license-files",
            "--no-file-paths",
            "--with-notices",
        ],
        env={
            **os.environ,
            "PYTHONHASHSEED": "0",
        },  # pip-licenses itera sets: sin esto el orden de los textos cambia
    )
    pkgs = []
    for p in json.loads(raw):
        if p["Name"].lower() in PY_IGNORE:
            continue
        lic = p["License"]
        parts = []
        for part in re.split(r";\s*", lic):
            if part and part not in parts:
                parts.append(part)
        texts = [
            t for t in p.get("LicenseTexts", []) if t.strip() and t.strip() != "UNKNOWN"
        ]
        notice = p.get("Notices")
        if isinstance(notice, str) and notice.strip():
            texts.append(notice)
        text = "\n\n".join(sorted({t.strip() for t in texts}))
        pkgs.append(
            {
                "name": p["Name"],
                "version": p["Version"],
                "license": "; ".join(parts),
                "url": p.get("URL", ""),
                "text": text.strip(),
            }
        )
    return sorted(pkgs, key=lambda p: p["name"].lower())


def table(pkgs):
    rows = ["| Paquete | Versión | Licencia |", "| --- | --- | --- |"]
    for p in pkgs:
        name = (
            f"[{p['name']}]({p['url']})" if p["url"].startswith("http") else p["name"]
        )
        rows.append(f"| {name} | {p['version']} | {p['license']} |")
    return "\n".join(rows)


def texts_section(groups):
    """Un bloque por texto distinto, con los paquetes que lo comparten."""
    by_text = {}
    for title, pkgs in groups:
        for p in pkgs:
            if not p["text"]:
                continue
            by_text.setdefault(p["text"], []).append(f"{p['name']} {p['version']}")
    out = []
    for text, names in sorted(by_text.items(), key=lambda kv: kv[1][0].lower()):
        out.append("### " + ", ".join(names))
        out.append("")
        fence = "~~~~" if "```" in text else "```"
        out.append(fence + "text")
        out.append(text)
        out.append(fence)
        out.append("")
    return "\n".join(out)


def build():
    web = web_packages()
    py = py_packages()
    shipped = [p for p in web if not p["build_only"]]
    tools = [p for p in web if p["build_only"]]
    parts = [
        STATIC_TOP,
        "## Paquetes de la web (en el navegador)\n\n" + table(shipped),
        "## Paquetes de la API\n\nSalen de `api/requirements.txt`. La API se ejecuta en un servidor; no se envía al navegador.\n\n"
        + table(py),
        "## Solo del build (no se distribuyen)\n\nDependencias de Vite y paquetes de otra plataforma que `npm` instala al construir la web. No acaban en el paquete que se sirve.\n\n"
        + table(tools),
        "## Textos de las licencias\n\nCada bloque lleva el texto tal como lo publica el paquete, con su aviso de derechos de autor. Los paquetes solo del build no se distribuyen y no llevan texto aquí.\n\n"
        + texts_section([("web", shipped), ("api", py)]),
    ]
    return "\n\n".join(p.strip("\n") for p in parts) + "\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--check",
        action="store_true",
        help="falla si THIRD_PARTY_NOTICES.md no está al día",
    )
    args = ap.parse_args()
    content = build()
    if args.check:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != content:
            sys.exit(
                "THIRD_PARTY_NOTICES.md no está al día: python scripts/third_party_notices.py"
            )
        print("THIRD_PARTY_NOTICES.md al día")
        return
    OUT.write_text(content, encoding="utf-8")
    print(f"escrito {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
