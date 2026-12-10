# Votación JISIC 2027 en hosting estático (Google Sheets + Apps Script)

La página se sube al servidor tal cual (solo archivos). Los votos se guardan en una
**Hoja de Google** mediante un script de Google (JavaScript). No requiere Node, PHP ni base de datos en el servidor.

## 1. Crear el script (5 minutos)
La hoja de votos ya está definida en `Code.gs` (`SPREADSHEET_ID`):
https://docs.google.com/spreadsheets/d/13bDn2-9qUaw-69J6RLZ-QlI2aTT4zQLCl6aqa4cIs6Q/edit

1. Entra a Google con la **cuenta que puede editar esa hoja** y abre https://script.google.com → **Proyecto nuevo**.
   (También sirve abrir la hoja y usar **Extensiones → Apps Script**.)
2. Borra lo que aparezca, **pega todo el contenido de `Code.gs`** y guarda (Ctrl+S).
3. Botón **Implementar → Nueva implementación**:
   - Tipo: **Aplicación web**
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier persona**
4. **Implementar** y autoriza los permisos cuando Google lo pida
   (Avanzado → "Ir a ... (no seguro)" → Permitir; es tu propio script).
5. Copia la **URL de la aplicación web** (termina en `/exec`).

Prueba: abre `URL/exec?action=estado` en el navegador. Debe mostrar un JSON con `"status":"open"`.
La hoja **Votos** se crea sola dentro del archivo la primera vez.

> La hoja **no necesita estar compartida públicamente**: el script se ejecuta con tu cuenta.
> Se recomienda dejarla privada (solo tú y quienes deban ver los resultados).

## 2. Conectar la página
Abre `frontend/src/js/votacion-config.js` y pega la URL:

    window.JISIC_VOTE_API = "https://script.google.com/macros/s/XXXXXXXX/exec";

Sube al servidor los archivos de `frontend/` (sin la carpeta `backend`):
`src/js/votacion.js`, `src/js/votacion-config.js`, `src/css/votacion.css`,
`src/pages/evento/2027_01_15_XIV_VotacionTematica/index.html` y `src/js/main.js`.

## 3. Ver y exportar resultados
Los votos quedan en la hoja **Votos** (se crea sola): `id | fecha_ms | opcion | huella_token`.
Opciones: a, b, c, d. La huella es un hash; no se guarda el token ni datos personales.
Reiniciar la votación = borrar las filas 2 en adelante de la hoja.

## 4. Cambiar fechas u opciones
Edita las variables del inicio de `Code.gs` (`OPENS`, `CLOSES`, `OPTIONS`) y vuelve a
**Implementar → Administrar implementaciones → editar → Versión nueva**. (La URL no cambia.)

## Limitaciones a conocer
- Voto único por navegador (token en localStorage + cookie). Quien borre ambos o use otro
  navegador/dispositivo podría votar de nuevo; Apps Script no ve la IP del visitante.
- Freno anti-abuso: máx. 8 intentos por token/minuto y 60 votos/minuto en total (`MAX_VOTES_PER_MINUTE`).
- Los resultados se refrescan cada ~15 s (la caché del script dura 10 s).
- Si la cuenta de Google es institucional y su administrador bloquea el acceso "Cualquier persona",
  crea el script con una cuenta personal de Google.
