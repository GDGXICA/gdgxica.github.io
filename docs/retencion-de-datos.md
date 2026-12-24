# Runbook: retención de datos de credenciales y fotos

La [política de privacidad](../src/pages/privacy-policy/index.astro) promete
dos plazos concretos:

- **Datos de inscripción**: hasta **12 meses** después de la fecha del evento.
- **Fotografías**: hasta **90 días** después del evento, o antes si la persona
  lo solicita.

Las **fotos del mural** son otra cosa: las publicadas se conservan como memoria
del evento, sin plazo. Solo se borran las rechazadas, las retiradas y las que
alguien pida borrar.

Las imágenes de credenciales y los datos de inscripción se borran solos. Este
documento explica cómo comprobarlo y qué hacer cuando algo falla.

## Cuándo

| Momento                    | Acción                                        |
| -------------------------- | --------------------------------------------- |
| Evento + 90 días           | Automático: fotografías y tarjetas compuestas |
| Evento + 12 meses          | Automático: datos de inscripción y DNI        |
| Cuando alguien lo solicite | Borrado individual, sin esperar plazo         |

## Requisitos

- `gcloud` autenticado con una cuenta con acceso al proyecto `appgdgica`.
- Permisos de administrador en Firebase.

Trabaja siempre con el slug del evento a mano (`devfest-2026`, etc.).

## 1. Fotografías y tarjetas, a los 90 días (automático)

`functions/src/triggers/purgeCredentialImages.ts` corre todos los días a las
04:30 de Lima. Recorre las imágenes guardadas en Cloud Storage:

```
credentials/{slug}/{credentialId}/photo.jpg
credentials/{slug}/{credentialId}/credential.jpg
```

Cuando pasan 89 días desde el fin del evento, borra ambas y limpia sus
referencias en `events/<slug>/credentials`. Borra el día 89 para no pasar nunca
de los 90 prometidos. Una imagen subida después del evento cuenta sus 89 días
desde la subida: así una fecha de evento mal escrita no borra imágenes recientes,
y una imagen tardía no frena el borrado de las demás. No toca los datos de inscripción ni el mural.

**El borrado es definitivo.** Si hay que conservar alguna imagen con permiso de
la persona, cópiala antes.

### Cómo comprobarlo

En `/admin/audit` queda una fila `credential.images_purge` por evento, con
cuántas credenciales e imágenes se borraron. Si algo falla, la fila es de
severidad `warning` y llega en el correo de alertas:

| `details`                      | Qué pasó y qué hacer                                                     |
| ------------------------------ | ------------------------------------------------------------------------ |
| `failed` mayor que 0           | Algunas imágenes no se pudieron borrar. Se reintenta al día siguiente    |
| `skipped: event_unavailable`   | No se pudo leer el evento en GitHub. Se reintenta al día siguiente       |
| `skipped: event_not_found`     | El evento ya no está publicado, así que no hay fecha. Borra a mano       |
| `skipped: event_without_date`  | La fecha del evento no se entiende. Corrígela en el panel o borra a mano |
| `skipped: images_without_date` | No se sabe cuándo se subió alguna imagen. Revísala y bórrala a mano      |

Para ver qué queda guardado de un evento:

```bash
gcloud storage ls --recursive \
  "gs://appgdgica.firebasestorage.app/credentials/<slug>/**" \
  --project=appgdgica
```

Para borrarlo a mano, cuando el listado sea el esperado:

```bash
gcloud storage rm --recursive \
  "gs://appgdgica.firebasestorage.app/credentials/<slug>/" \
  --project=appgdgica
```

Después deja `photoPath` y `credentialImagePath` en `null` en cada documento de
`events/<slug>/credentials`, y `photoStatus` en `"removed"` si tenía foto.

## 2. Datos de inscripción, a los 12 meses (automático)

`functions/src/triggers/purgeRegistrationData.ts` corre todos los días a las
05:00 de Lima. Cuando pasan 364 días desde el fin del evento:

- borra los documentos de `events/<slug>/credentials`;
- en `events/<slug>/roster` deja en `null` `dni`, `dniNormalized` y
  `credentialId`, y rehace `searchTokens` sin el DNI.

**No borra** la lista de asistencia: el nombre, el correo y el check-in responden
a otro plazo. Tampoco `credentialMeta`, que solo guarda un contador.

**El borrado es definitivo.** Los respaldos diarios de Firestore se conservan 7
días, así que los datos desaparecen también de ahí una semana después.

### Cómo comprobarlo

En `/admin/audit` queda una fila `credential.data_purge` por evento. Si algo
falla, es de severidad `warning` y llega en el correo de alertas. Además de los
`skipped` de la tabla anterior que hablan del evento, puede aparecer:

| `details`                      | Qué pasó y qué hacer                                                                                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `skipped: records_after_event` | Hay registros creados más de 60 días después del evento. Revisa la fecha del evento; si es correcta, se borran solos al cumplir un año |

Para borrarlo a mano:

```bash
firebase firestore:delete "events/<slug>/credentials" \
  --recursive --project appgdgica
```

## 3. Borrado a solicitud (derechos ARCO)

Cualquier persona puede pedir la eliminación de sus datos escribiendo a
`aalvaropc@gmail.com`. La política promete respuesta en **20 días hábiles**.

1. Localiza la credencial en `/admin/credentials?slug=<slug>` buscando por
   correo o DNI.
2. Anota el `credentialId`.
3. Borra sus imágenes:
   ```bash
   gcloud storage rm --recursive \
     "gs://appgdgica.firebasestorage.app/credentials/<slug>/<credentialId>/" \
     --project=appgdgica
   ```
4. Borra el documento `events/<slug>/credentials/<credentialId>` desde la
   consola de Firebase.
5. Responde a la solicitud confirmando qué se borró y qué no.

**Qué no se puede borrar, y hay que decirlo:** la credencial se compone en el
dispositivo de la persona. Una vez descargada o publicada, esa copia está
fuera de nuestro alcance. La política ya lo dice con todas sus letras; la
respuesta a la solicitud debería repetirlo en vez de dar a entender un retiro
total.

Si lo que piden borrar es una **foto del mural**, retírala desde
`/admin/events/mural?slug=<slug>`: eso borra también el archivo guardado.

## Lo que este procedimiento deja fuera a propósito

- **`credential_email_budget`** solo cuenta envíos por día. No contiene
  ninguna referencia a personas.

## `audit_log`: qué guarda y por qué no sigue estos plazos

De la credencial en sí, `audit_log` conserva la acción `credential.create` con
el `credentialId`, el correlativo y la letra de grupo — **nunca DNI, nombre ni
correo**. Eso sigue siendo cierto y es deliberado: la colección la lee cualquiera
con el permiso `audit:read`, que es más amplio que el permiso para ver el roster
con datos personales, así que el handler los omite a propósito.

Lo que **sí** guarda de quien opera el panel, desde que se amplió la auditoría:

| Campo               | Qué es                                                        |
| ------------------- | ------------------------------------------------------------- |
| `performedBy`       | uid de Firebase de quien ejecutó la acción                    |
| `actor.email`       | correo de la cuenta con la que se actuó                       |
| `actor.role`        | rol con el que se actuó, congelado en ese momento             |
| `context.ipPrefix`  | **prefijo de red**, no la dirección: /24 en IPv4, /48 en IPv6 |
| `context.userAgent` | cadena del navegador, saneada y cortada a 200 caracteres      |
| `context.route`     | patrón de la ruta (`/api/users/:uid/role`)                    |
| `context.requestId` | identificador para correlacionar con Cloud Logging            |

Esto es un cambio respecto a lo que este documento decía antes. `audit_log` ya
no es "trazabilidad sin datos personales": el correo identifica a una persona, y
una dirección IP es dato personal bajo la Ley N.º 29733. Se guarda solo el
prefijo de red precisamente para quedarse en lo que hace falta —correlacionar
"desde esta red se hicieron estas cuarenta cosas"— sin conservar un dato que
señale a un individuo concreto. La dirección completa existe únicamente en Cloud
Logging, que tiene su propio control de acceso y su propia retención.

**Plazo: 24 meses.** Más largo que los 12 de los datos de inscripción, y a
propósito: un registro de auditoría sirve para reconstruir qué pasó cuando el
problema se descubre tarde, y los abusos de permisos se descubren tarde por
definición. Borrarlo al año dejaría sin rastro justo el caso que justifica
tenerlo.

**Qué contiene sobre asistentes**: nada más que el `credentialId`. Las personas
que sacan una credencial no operan el panel, así que no generan entradas con
correo ni IP. Una solicitud de borrado de un asistente **no** requiere tocar
`audit_log`; el procedimiento de arriba está completo tal y como está.

**Qué contiene sobre quien opera el panel**: lo de la tabla. Si una de esas
personas pide el borrado de sus datos, hay que decirle con claridad que el
registro de auditoría no se borra a petición mientras esté dentro de su plazo:
es la constancia de decisiones que afectaron a otras personas —conceder
permisos, publicar contenido, exportar respuestas de formularios— y borrarlo a
petición del sujeto lo convertiría en un registro que sus propios sujetos
pueden editar, que es lo mismo que no tener registro. Ese es el argumento que
hay que dar, no un "no se puede".

## Después de ejecutarlo

Anota en el canal del equipo qué evento se limpió, con qué fecha y quién lo
hizo. Sin ese registro no hay forma de demostrar que el plazo se cumplió, que
es justo lo que un requerimiento bajo la Ley N.º 29733 pediría.
