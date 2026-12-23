# NullBeat para ArchiveTune

Puerto no oficial de [NullBeat](https://nullbeat.thevolecitor.qzz.io/docs) (addon de BeatBoss/8SPINE) al formato de módulos nativos de [ArchiveTune](https://github.com/rukamori/ArchiveTune). El módulo busca tracks con el catálogo de Tidal que expone NullBeat y resuelve cada stream con tu propia clave de TorBox a través de `https://nullbeat.thevolecitor.qzz.io`.

No está afiliado a NullBeat, TorBox ni ArchiveTune.

## Opción rápida: instalar desde GitHub con un enlace

Repositorio: <https://github.com/Djjamonconqueso/nullbeat-archivetune>

En ArchiveTune, **Settings → Modules → Añadir**:

- **Add module URL** (instalación directa del paquete):
  ```text
  https://raw.githubusercontent.com/Djjamonconqueso/nullbeat-archivetune/main/dist/nullbeat.arch
  ```
- **Add catalog URL** (catálogo con el módulo y su checksum):
  ```text
  https://raw.githubusercontent.com/Djjamonconqueso/nullbeat-archivetune/main/registry.json
  ```
  También se puede pegar la URL del repositorio `https://github.com/Djjamonconqueso/nullbeat-archivetune` como catálogo; ArchiveTune lee `registry.json` de la rama principal. Después instala **NullBeat** desde el catálogo.

Tras instalarlo, configura tu clave de TorBox o enlace de NullBeat como se explica en la Opción A. El paquete publicado no contiene credenciales.

## Contenido del proyecto

| Ruta | Qué es |
| --- | --- |
| `dist/nullbeat.arch` | Paquete estándar listo para importar en ArchiveTune. **No contiene claves.** |
| `extension/nullbeat/` | Código fuente del módulo: `manifest.json`, `provider.js`, `icon.png`. |
| `convert_nullbeat.py` | Convertidor de un enlace/token/`nullbeat.8spine.js` de NullBeat a un `.arch` personal con el token incrustado. |
| `scripts/package_module.py` | Empaquetador oficial de ArchiveTune Modules (GPL-3.0, sin modificar). |
| `test/` | Pruebas automatizadas del provider y del convertidor. |
| `dist/nullbeat-personal.arch` | Se crea al usar el convertidor. **Contiene tu clave: no lo compartas.** |

## Opción A (recomendada): importar `dist/nullbeat.arch` y poner tus datos en Ajustes

1. Consigue tu clave API de TorBox (UUID) en `https://torbox.app/settings`, o genera un enlace de NullBeat en `https://nullbeat.thevolecitor.qzz.io/`. El enlace tiene la forma `https://nullbeat.thevolecitor.qzz.io/<token>/manifest.json` (también sirve `.../<token>/nullbeat.8spine.js`).
2. Copia `dist/nullbeat.arch` al dispositivo.
3. En ArchiveTune: **Settings → Modules → botón de añadir → Import file** (Ajustes → Módulos → Añadir → Importar archivo). Revisa la información e instala.
4. Abre la configuración del módulo NullBeat:
   - **TorBox API key or NullBeat link**: pega tu clave UUID de TorBox **o** el enlace de NullBeat. Si pegas el enlace, el módulo extrae la clave del token. El campo es de tipo contraseña y se guarda con el almacenamiento cifrado de ArchiveTune.
   - **Audio quality**: `MAX` (recomendado; NullBeat elige la mejor calidad disponible), `HIRES` (FLAC Hi-Res), `LOSSLESS` (FLAC CD 16/44.1), `HIGH` (AAC 320 kbps), `LOW` (AAC 96 kbps).
   - **Dolby Atmos**: actívalo solo si quieres pedir Atmos cuando el track tenga máster Atmos. Si no existe, NullBeat responde con la calidad seleccionada.
5. Guarda, activa el módulo y activa el interruptor general **Modules** (ArchiveTune prueba los módulos activados en orden antes de YouTube).
6. Busca una canción y reprodúcela. Si quieres comprobar el estado, usa la comprobación de diagnóstico del módulo en la misma pantalla.

La configuración de calidad/Atmos en el módulo manda sobre la que estuviera dentro del enlace pegado; el enlace solo aporta la clave (y el host oficial de NullBeat).

## Opción B: generar un paquete personal con el convertidor

El convertidor acepta:

- La URL del manifest generado por NullBeat.
- La URL del `nullbeat.8spine.js` generado por NullBeat.
- El archivo `nullbeat.8spine.js` descargado.
- El token base64url que aparece en esas URLs.
- Una clave UUID de TorBox (se combina con `-q`, por defecto `MAX`).

```bash
python3 convert_nullbeat.py "https://nullbeat.thevolecitor.qzz.io/<token>/manifest.json"
# o
python3 convert_nullbeat.py ./nullbeat.8spine.js
# o
python3 convert_nullbeat.py <tu-uuid-de-torbox> -q HIRES --atmos
# opciones: -o archivo.arch, -q MAX|HIRES|LOSSLESS|HIGH|LOW, --atmos, --no-atmos
```

Por defecto crea `dist/nullbeat-personal.arch`. El paquete lleva el token incrustado y preselecciona la calidad y Atmos del token, así que funciona al importarlo sin escribir nada más:

1. Importa `dist/nullbeat-personal.arch` con **Settings → Modules → Add → Import file**.
2. Actívalo y activa **Modules**.
3. El campo de clave queda como opcional: si algún día pegas otra clave o enlace, se usa en lugar del token incluido.

> **Aviso de seguridad:** `nullbeat-personal.arch` contiene tu token, que se decodifica trivialmente y equivale a tu clave de TorBox. No lo compartas, no lo publiques y no lo subas a repositorios públicos. El paquete estándar `dist/nullbeat.arch` sí se puede compartir porque no incluye credenciales.

## Cómo funciona internamente

- El token se construye igual que en el generador de NullBeat: base64url sin `=` de `<claveTorBox>|||<calidad>` o `<claveTorBox>|||<calidad>|||atmos`.
- Búsqueda: `GET https://nullbeat.thevolecitor.qzz.io/<token>/search?q=<consulta>&limit=<n>&type=track`. Se mapean `tracks[]` (`id`, `title`, `artist`, `album`, `duration`, `isrc`) al resultado de `searchTracks` de ArchiveTune. El artista se conserva tal cual (sin partir por comas) para no romper nombres como “Tyler, The Creator”. Se descartan pistas con título/artista vacío o literalmente `Unknown`.
- Stream: `GET https://nullbeat.thevolecitor.qzz.io/<token>/stream/<id>?quality=<calidad>&atmos=<true|false>`. La respuesta JSON de NullBeat (`url`, `format`, `quality`, `codec`, `container`, `sampleRate`, `isrc`, `expiresAt`) se convierte al objeto de `getTrackStreamUrl` de ArchiveTune:
  - FLAC → `audio/flac`, codec `flac`.
  - AAC/M4A → `audio/mp4`, codec `mp4a.40.2`; bitrate según la etiqueta devuelta (`320kbps` → 320000, `96kbps` → 96000).
  - Atmos (`Dolby Atmos` / `eac3_joc`) → `audio/mp4`, codec `ec-3`, 48 kHz.
- En la URL se usa `quality` del ajuste de calidad de ArchiveTune (el runtime lo pasa como segundo argumento de `getTrackStreamUrl` y también en `context.settings.quality`).
- Errores HTTP 400/401/403 de NullBeat (clave inválida, formato inválido, acceso restringido) se lanzan con código `VERIFY_REQUIRED`, que ArchiveTune muestra como error de configuración. Los 429 u otros errores se lanzan como error de ejecución con el mensaje de NullBeat.

## Limitaciones y avisos

- **Hace falta una clave de TorBox válida y aceptada por NullBeat.** Sin ella la búsqueda puede funcionar, pero `/stream` responde 401 (`Invalid Torbox API Key`) o 403.
- **Timeout en tracks no cacheados:** NullBeat advierte que el primer caché puede tardar 15–20 s. ArchiveTune limita cada petición del módulo (lectura ~15 s, total ~20 s), así que el primer intento de un track no cacheado puede fallar por tiempo agotado. Si ocurre, espera unos 20 s y vuelve a reproducir el mismo track (ya cacheado en TorBox). Según el sitio de NullBeat, la suscripción Plus inicia los tracks no cacheados al instante. Este límite es del runtime de ArchiveTune y no se puede evitar desde el provider.
- Solo se implementan `searchTracks` y `getTrackStreamUrl` (búsqueda de canciones y reproducción). No hay álbumes, artistas, playlists, letras, descargas ni canvas.
- La búsqueda pasa por NullBeat, que a su vez consulta Tidal; la disponibilidad y las calidades reales dependen de NullBeat, TorBox y tu cuenta.
- El campo de calidad `LOW` (AAC 96 kbps) está incluido porque NullBeat lo admite, aunque el generador web solo muestra cuatro opciones.
- **Verificación realizada:** el paquete pasa el validador oficial de ArchiveTune; las pruebas unitarias cubren tokens, búsqueda, mapeo de streams/errores y el convertidor; se probó la búsqueda real contra NullBeat con una clave UUID ficticia y se comprobó que el stream devuelve el error de configuración esperado. No se pudo probar la reproducción real de audio ni la importación en un dispositivo Android/ArchiveTune desde este entorno, ni resolver un stream real porque hace falta una clave TorBox válida.

## Reconstruir y probar

```bash
# Validar el manifiesto y el paquete
python3 scripts/package_module.py extension/nullbeat --check

# Regenerar el paquete estándar
python3 scripts/package_module.py extension/nullbeat dist/nullbeat.arch

# Inspeccionar el .arch generado
python3 scripts/package_module.py --inspect dist/nullbeat.arch

# Pruebas (provider + convertidor)
node --test test/

# Prueba en vivo contra NullBeat (búsqueda con clave ficticia y error 401 esperado en /stream)
NULLBEAT_LIVE=1 node --test --test-name-pattern="live NullBeat" test/provider.test.js
```

Las pruebas del provider usan un `fetch` simulado; la prueba en vivo solo necesita conexión a Internet y no requiere clave real.
