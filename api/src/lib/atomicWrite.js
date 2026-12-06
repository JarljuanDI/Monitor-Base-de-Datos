import { randomBytes } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * Guardar un JSON sin dejarlo a medias.
 *
 * Se escribe a un temporal y se renombra encima, porque `rename` es atómico:
 * un corte de luz a mitad deja el archivo anterior intacto en vez de uno
 * truncado. Con secretos y usuarios dentro, un archivo truncado significa
 * quedarse fuera del sistema.
 *
 * En Linux eso basta. **En Windows no**: el renombrado choca con EPERM
 * cuando el antivirus, el indexador o la sincronización de OneDrive tienen
 * el archivo abierto un instante — y este proyecto vive justo dentro de una
 * carpeta de OneDrive. Es un fallo transitorio de milisegundos, así que se
 * reintenta antes de rendirse.
 */

const REINTENTABLES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'])
const INTENTOS = 6

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function writeJsonAtomic(file, data, { mode = 0o600, log } = {}) {
  await mkdir(dirname(file), { recursive: true })

  /* El pid y unos bytes al azar en el nombre: dos procesos que guarden a la
     vez no pueden pisarse el temporal. */
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  const texto = JSON.stringify(data, null, 2)

  await writeFile(tmp, texto, { mode })

  for (let intento = 0; intento < INTENTOS; intento++) {
    try {
      await rename(tmp, file)
      return
    } catch (err) {
      if (!REINTENTABLES.has(err.code) || intento === INTENTOS - 1) {
        /* Último recurso: escribir encima. Se pierde la atomicidad, pero no
           poder guardar en absoluto es peor que una ventana de riesgo de
           milisegundos — y queda dicho en el log, no en silencio. */
        log?.warn(
          `no se pudo renombrar ${file} (${err.code}): se escribe directamente, ` +
            'sin la garantía de atomicidad',
        )
        await writeFile(file, texto, { mode })
        return
      }
      await sleep(20 * 2 ** intento) // 20, 40, 80, 160, 320 ms
    }
  }
}
