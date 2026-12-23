#!/usr/bin/env python3
"""Genera un paquete .arch personal de ArchiveTune desde NullBeat.

Acepta como origen cualquiera de estos datos de NullBeat:
  - La URL del manifest generado: https://nullbeat.thevolecitor.qzz.io/<token>/manifest.json
  - La URL del 8SPINE: https://nullbeat.thevolecitor.qzz.io/<token>/nullbeat.8spine.js
  - El token (base64url) que aparece en esas URLs
  - El archivo nullbeat.8spine.js descargado del sitio
  - Una clave API de TorBox (UUID), que se combina con la calidad indicada

El paquete resultante lleva el token incrustado para funcionar sin configurar
nada en ArchiveTune. Contiene tu clave de TorBox (codificada, no cifrada):
NO compartas ni publiques el archivo generado.
"""

import argparse
import base64
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
BASE_DIR = ROOT / "extension" / "nullbeat"
PACKAGER = ROOT / "scripts" / "package_module.py"
QUALITIES = ("MAX", "HIRES", "LOSSLESS", "HIGH", "LOW")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
TOKEN_RE = re.compile(r"^[A-Za-z0-9_+/=-]+$")
PRESET_RE = re.compile(r"const PRESET_TOKEN = '';")


def fail(message):
    print("Error: " + message, file=sys.stderr)
    raise SystemExit(1)


def normalize_quality(value, fallback="MAX"):
    upper = str(value or "").strip().upper()
    if upper in ("MAX", "AUTO"):
        return "MAX"
    if upper in ("HIRES", "HI-RES", "HI_RES", "HI_RES_LOSSLESS"):
        return "HIRES"
    if upper in ("LOSSLESS", "HIFI", "CD", "FLAC"):
        return "LOSSLESS"
    if upper in ("HIGH", "320", "320KBPS", "NORMAL", "160"):
        return "HIGH"
    if upper in ("LOW", "96", "96KBPS"):
        return "LOW"
    return fallback


def b64url_encode(text):
    return base64.urlsafe_b64encode(text.encode("utf-8")).decode("ascii").rstrip("=")


def b64url_decode(value):
    text = str(value or "").strip().replace("+", "-").replace("/", "_").rstrip("=")
    text += "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text.encode("ascii")).decode("utf-8")


def decode_token(value):
    try:
        parts = b64url_decode(value).split("|||")
    except Exception:
        return None
    key = (parts[0] or "").strip()
    if not UUID_RE.match(key):
        return None
    quality = normalize_quality(parts[1], "MAX") if parts[1] else "MAX"
    atmos_part = (parts[2] or "").strip().lower() if len(parts) > 2 else ""
    atmos = atmos_part in ("atmos", "true", "1")
    return {"key": key, "quality": quality, "atmos": atmos}


def token_from_url(url):
    path = urlsplit(url).path
    segments = [segment for segment in path.split("/") if segment]
    for index, segment in enumerate(segments):
        if segment in ("manifest.json", "nullbeat.8spine.js") and index > 0:
            token = decode_token(segments[index - 1])
            if token:
                return token
    for segment in reversed(segments):
        token = decode_token(segment)
        if token:
            return token
    return None


def token_from_file(path):
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError as error:
        fail(f"no se pudo leer {path}: {error}")
    if len(text) > 512 * 1024:
        fail("el archivo es demasiado grande para ser un nullbeat.8spine.js o manifest")
    enc_match = re.search(r"_NB_ENC\s*=\s*['\"]([A-Za-z0-9_+/=-]+)['\"]", text)
    if enc_match:
        token = decode_token(enc_match.group(1))
        if token:
            return token
    url_match = re.search(r"https?://[^\s'\"`]+", text)
    if url_match:
        token = token_from_url(url_match.group(0))
        if token:
            return token
    candidate = text.strip()
    if TOKEN_RE.match(candidate):
        token = decode_token(candidate)
        if token:
            return token
    return None


def extract_token(source):
    value = source.strip()
    if not value:
        fail("indica la URL, el token o la clave de TorBox de NullBeat")
    if UUID_RE.match(value):
        return {"key": value, "quality": "MAX", "atmos": False}
    if value.lower().startswith(("http://", "https://")):
        token = token_from_url(value)
        if token:
            return token
        fail("la URL no contiene un token de NullBeat válido (debe ser .../<token>/manifest.json o .../<token>/nullbeat.8spine.js)")
    path = Path(value).expanduser()
    if path.is_file():
        token = token_from_file(path)
        if token:
            return token
        fail("no se encontró un token de NullBeat dentro del archivo")
    token = decode_token(value)
    if token:
        return token
    fail("no se reconoce el origen. Usa una URL de NullBeat, un token base64url, un nullbeat.8spine.js o una clave UUID de TorBox")


def mask(value):
    if not value:
        return ""
    return value[:8] + "…"


def main():
    parser = argparse.ArgumentParser(
        description="Convierte un enlace/token de NullBeat en un módulo .arch personal para ArchiveTune.",
    )
    parser.add_argument("source", help="URL del manifest/8spine de NullBeat, token, archivo nullbeat.8spine.js o clave UUID de TorBox")
    parser.add_argument("-o", "--output", default=str(ROOT / "dist" / "nullbeat-personal.arch"), help="archivo .arch de salida (por defecto: dist/nullbeat-personal.arch)")
    parser.add_argument("-q", "--quality", choices=QUALITIES, help="sobrescribe la calidad guardada en el token")
    parser.add_argument("--atmos", action="store_true", help="activa Dolby Atmos en el paquete")
    parser.add_argument("--no-atmos", action="store_true", help="desactiva Dolby Atmos en el paquete")
    args = parser.parse_args()

    if args.atmos and args.no_atmos:
        fail("usa solo una de las opciones --atmos o --no-atmos")
    if not BASE_DIR.is_dir() or not PACKAGER.is_file():
        fail("faltan extension/nullbeat o scripts/package_module.py en el proyecto")

    token = extract_token(args.source)
    if args.quality:
        token["quality"] = args.quality
    if args.atmos:
        token["atmos"] = True
    if args.no_atmos:
        token["atmos"] = False

    payload = f"{token['key']}|||{token['quality']}" + ("|||atmos" if token["atmos"] else "")
    enc = b64url_encode(payload)

    manifest_path = BASE_DIR / "manifest.json"
    provider_path = BASE_DIR / "provider.js"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    provider = provider_path.read_text(encoding="utf-8")
    if not PRESET_RE.search(provider):
        fail("provider.js no contiene el marcador PRESET_TOKEN esperado")
    provider = PRESET_RE.sub("const PRESET_TOKEN = '" + enc + "';", provider, count=1)

    module = manifest["module"]
    module["defaultQuality"] = token["quality"]
    torbox = module["settings"]["torboxKey"]
    torbox["required"] = False
    torbox["label"] = "TorBox API key or NullBeat link (optional)"
    torbox["description"] = (
        "This personal package already embeds your NullBeat token, so you can leave this field empty. "
        "If you enter a TorBox API key UUID or a NullBeat link, it overrides the embedded token."
    )
    module["settings"]["atmos"]["defaultValue"] = bool(token["atmos"])
    module["settings"]["atmos"]["description"] = (
        "Request Dolby Atmos when the track has an Atmos master. "
        + ("Enabled by default from your NullBeat configuration. " if token["atmos"] else "Disabled by default from your NullBeat configuration. ")
        + "NullBeat falls back to the selected quality otherwise."
    )

    output = Path(args.output).expanduser().resolve()
    output.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="nullbeat-arch-") as tmp:
        stage = Path(tmp)
        (stage / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        (stage / "provider.js").write_text(provider, encoding="utf-8")
        icon = BASE_DIR / "icon.png"
        if icon.is_file():
            (stage / "icon.png").write_bytes(icon.read_bytes())
        result = subprocess.run(
            [sys.executable, str(PACKAGER), str(stage), str(output)],
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            sys.stdout.write(result.stdout)
            sys.stderr.write(result.stderr)
            fail("el empaquetador de ArchiveTune rechazó el paquete")

    print("Paquete personal de NullBeat para ArchiveTune creado:")
    print(f"  Archivo   : {output}")
    print(f"  TorBox    : {mask(token['key'])} (incluido en el paquete)")
    print(f"  Calidad   : {token['quality']}")
    print(f"  Atmos     : {'sí' if token['atmos'] else 'no'}")
    print()
    print("Importa este .arch en ArchiveTune → Ajustes → Módulos → Añadir → Importar archivo.")
    print("AVISO: el paquete contiene tu token de NullBeat, que equivale a tu clave de TorBox.")
    print("No lo compartas, no lo publiques y no lo subas a repositorios públicos.")


if __name__ == "__main__":
    main()
