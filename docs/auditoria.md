# Runbook: el registro de auditoría

Qué se registra, cómo investigar un incidente con él y qué hay que configurar a
mano en Google Cloud.

Este repositorio es público: no anotes aquí el estado de producción, resultados
de una investigación ni datos de personas.

## Qué contiene

La colección `audit_log` guarda una fila por operación:

| Campo                     | Qué es                                                            |
| ------------------------- | ----------------------------------------------------------------- |
| `action`                  | del registro cerrado de `functions/src/utils/auditActions.ts`     |
| `performedBy` · `actor`   | uid, correo, rol con el que se actuó y alcance                    |
| `targetId` · `targetType` | sobre qué se actuó                                                |
| `outcome`                 | `success`, `denied` o `failure`                                   |
| `severity`                | `info`, `notice`, `warning`, `critical`                           |
| `category`                | `content`, `access`, `operations`, `minigame`, `read`, `security` |
| `context`                 | `requestId`, `method`, patrón de ruta, prefijo de red, user-agent |
| `details`                 | libre, propio de cada acción                                      |
| `synthesized`             | `true` si la escribió la red de seguridad, no un handler          |

**No contiene** la dirección IP completa ni DNI, nombre o correo de asistentes.
Los plazos y el motivo están en [retención de datos](./retencion-de-datos.md).

Los cambios de acceso escriben su fila en la misma transacción que la mutación.
Las demás acciones registran el fallo y siguen. Cada fila se copia en Cloud
Logging, que además guarda eventos que no llegan a Firestore: si el panel no
explica algo, busca ahí.

## Investigar un incidente

### 1. Empieza por lo notable

En `/admin/audit`, **Notable** (`?severity=notable`) trae todo lo `warning` y
`critical`, y **Seguridad** (`?category=security`) trae denegaciones, canjes
fallidos y límites alcanzados. Revisa primero:

- `security.account.suspended_access`: una cuenta suspendida que intenta operar.
- `security.invitation.redeem_failed`: el motivo está en `details.reason`.
- `user.role.change` o `user.grants.change` que no reconozcas.
- `security.audit.throttled`: lo que falta está en Cloud Logging.
- Filas con `synthesized: true`: código que escribe sin declarar qué hace. Es un
  hueco de instrumentación que hay que corregir.

### 2. Sigue la red y la persona

```
/admin/audit?context.ipPrefix=<prefijo>
/admin/audit?performedBy=<uid>
```

Solo se admite un filtro a la vez.

### 3. Cruza con Cloud Logging

Cada fila lleva un `requestId`, visible en el detalle del panel y devuelto en la
cabecera `X-Request-Id`:

```bash
gcloud logging read 'jsonPayload.requestId="<request-id>"' \
  --project=<proyecto> --limit=50 --freshness=30d
```

### 4. Si hay que cortar el acceso

Suspende la cuenta desde `/admin/users`. Quita todos los permisos en la siguiente
petición; no hace falta deshacer el rol y los permisos uno a uno. Los intentos
posteriores quedan como `security.account.suspended_access`.

## Alertas

`functions/src/triggers/auditAlerts.ts` corre cada hora y manda un solo correo
con lo notable desde el último aviso: lo `critical` en detalle y lo `warning`
agrupado por acción. El correo es un aviso; la fuente completa es el panel.

Si dejan de llegar:

```bash
gcloud logging read 'jsonPayload.message="audit.alert.failed"' \
  --project=<proyecto> --limit=20 --freshness=7d
```

## Configuración manual en Google Cloud

### Copia mensual

`functions/src/triggers/exportAudit.ts` exporta `audit_log` a Cloud Storage el
día 1 de cada mes. Necesita, una sola vez, el bucket destino y permiso para la
cuenta de servicio con la que corre la función:

```bash
gcloud storage buckets create gs://<proyecto>-audit-backups \
  --project=<proyecto> --location=<región>

gcloud functions describe exportAudit --project=<proyecto> --region=<región> \
  --format='value(serviceConfig.serviceAccountEmail)'

gcloud projects add-iam-policy-binding <proyecto> \
  --member="serviceAccount:<cuenta-de-servicio>" \
  --role="roles/datastore.importExportAdmin"

gcloud storage buckets add-iam-policy-binding gs://<proyecto>-audit-backups \
  --member="serviceAccount:<cuenta-de-servicio>" \
  --role="roles/storage.admin"
```

Para comprobar que funciona, busca `audit.export.started` en Cloud Logging
después del día 1.

### Bucket de logs con retención bloqueada

Es el control de inmutabilidad principal: una vez bloqueado, nadie puede acortar
el plazo ni borrar el bucket.

> **El bloqueo es irreversible**, y el almacenamiento se paga durante todo el
> plazo. Verifica que el bucket recibe datos antes de bloquearlo.

```bash
gcloud logging buckets create audit-locked \
  --location=global --retention-days=<días> --project=<proyecto>

gcloud logging sinks create audit-mirror \
  logging.googleapis.com/projects/<proyecto>/locations/global/buckets/audit-locked \
  --log-filter='jsonPayload.message="audit" OR jsonPayload.message=~"^security\."' \
  --project=<proyecto>

gcloud logging buckets update audit-locked \
  --location=global --locked --project=<proyecto>
```

### App Check

La exigencia se controla desde el documento `settings/appcheck` de Firestore, sin
desplegar: `enforce` es el valor general y `areas` lo ajusta por zona
(`credenciales`, `mural`).

Antes de activarla en una zona, revisa en Cloud Logging los eventos
`security.appcheck.missing` durante un periodo con tráfico real: si hay muchos,
se rechazaría a asistentes legítimos. Si algo falla en un evento, vuelve a poner
el valor en `false`.
