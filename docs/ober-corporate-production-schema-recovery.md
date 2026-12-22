# Ober Corporativo — snapshot de esquema en producción

> **Tipo de archivo:** documentación de recuperación / auditoría, no migración SQL.
>
> **Fuente:** consultas de solo lectura al proyecto Supabase de producción `xttnnyykvhbajfkqjuxx`, realizadas el 22 de diciembre de 2026.
>
> **Regla de seguridad:** no ejecutar este documento como SQL, no aplicar DDL y no modificar la base de producción a partir de este snapshot. Su objetivo es preservar evidencia del estado actual y permitir una comparación posterior con las migraciones originales.

## Estado observado

La base contiene estas tres tablas:

- `public.ober_corporate_companies`
- `public.ober_corporate_driver_memberships`
- `public.ober_corporate_company_vehicles`

Las tres tienen Row Level Security habilitado y `FORCE ROW LEVEL SECURITY` deshabilitado. Las concesiones visibles para `authenticated` son SELECT; `service_role` y `postgres` conservan privilegios administrativos.

## Columnas

### `ober_corporate_companies`

| Columna | Tipo | Nulo | Default |
|---|---|---:|---|
| id | uuid | No | gen_random_uuid() |
| company_name | text | No | — |
| legal_name | text | Sí | — |
| tax_id | text | Sí | — |
| country_code | character (bpchar; longitud no confirmada en la consulta) | No | — |
| admin_user_id | uuid | No | — |
| admin_email | text | No | — |
| admin_name | text | Sí | — |
| status | text | No | 'active' |
| created_by | uuid | No | — |
| created_at | timestamptz | No | now() |
| updated_at | timestamptz | No | now() |

### `ober_corporate_driver_memberships`

| Columna | Tipo | Nulo | Default |
|---|---|---:|---|
| id | uuid | No | gen_random_uuid() |
| company_id | uuid | No | — |
| driver_user_id | uuid | No | — |
| invited_by | uuid | No | — |
| status | text | No | 'pending' |
| invited_at | timestamptz | No | now() |
| responded_at | timestamptz | Sí | — |
| updated_at | timestamptz | No | now() |

### `ober_corporate_company_vehicles`

| Columna | Tipo | Nulo | Default |
|---|---|---:|---|
| id | uuid | No | gen_random_uuid() |
| company_id | uuid | No | — |
| driver_user_id | uuid | No | — |
| vehicle_id | uuid | No | — |
| assigned_by | uuid | No | — |
| status | text | No | 'active' |
| assigned_at | timestamptz | No | now() |
| revoked_at | timestamptz | Sí | — |

## Índices observados

### Empresas

- `ober_corporate_companies_pkey`: UNIQUE btree (`id`).
- `ober_corporate_companies_admin_user_id_key`: UNIQUE btree (`admin_user_id`).
- `ober_corporate_companies_admin_email_idx`: UNIQUE btree (`lower(admin_email)`).
- `ober_corporate_companies_country_status_idx`: btree (`country_code, status, created_at DESC`).

### Membresías

- `ober_corporate_driver_memberships_pkey`: UNIQUE btree (`id`).
- `ober_corporate_driver_company_status_idx`: btree (`company_id, status, invited_at DESC`).
- `ober_corporate_driver_one_open_membership_idx`: UNIQUE btree (`driver_user_id`) WHERE `status IN ('pending','active')`.

### Asignaciones de vehículos

- `ober_corporate_company_vehicles_pkey`: UNIQUE btree (`id`).
- `ober_corporate_company_vehicle_company_idx`: btree (`company_id, status, assigned_at DESC`).
- `ober_corporate_company_vehicle_one_active_idx`: UNIQUE btree (`vehicle_id`) WHERE `status = 'active'`.

## Restricciones observadas

### Empresas

- PK `id`.
- FK `admin_user_id` → `auth.users(id)`, ON DELETE RESTRICT.
- FK `created_by` → `auth.users(id)`, ON DELETE RESTRICT.
- FK `country_code` → `countries(code)`.
- UNIQUE `admin_user_id`.
- `company_name`: longitud recortada entre 2 y 160.
- `legal_name`: NULL o longitud recortada entre 2 y 200.
- `tax_id`: NULL o longitud recortada entre 3 y 80.
- `admin_email`: longitud recortada entre 5 y 254.
- `admin_name`: NULL o longitud recortada entre 2 y 160.
- `status` limitado a `active` o `suspended`.

### Membresías de conductores

- PK `id`.
- FK `company_id` → `ober_corporate_companies(id)`, ON DELETE RESTRICT.
- FK `driver_user_id` → `auth.users(id)`, ON DELETE RESTRICT.
- FK `invited_by` → `auth.users(id)`, ON DELETE RESTRICT.
- `status` limitado a `pending`, `active`, `rejected` o `revoked`.
- Coherencia de respuesta: `pending` exige `responded_at IS NULL`; cualquier otro estado exige `responded_at IS NOT NULL`.
- Índice parcial único: un conductor no puede tener más de una membresía abierta (`pending` o `active`).

### Asignaciones de vehículos

- PK `id`.
- FK `company_id` → `ober_corporate_companies(id)`, ON DELETE RESTRICT.
- FK `driver_user_id` → `auth.users(id)`, ON DELETE RESTRICT.
- FK `vehicle_id` → `driver_vehicles(id)`, ON DELETE RESTRICT.
- FK `assigned_by` → `auth.users(id)`, ON DELETE RESTRICT.
- `status` limitado a `active` o `revoked`.
- Coherencia de revocación: `active` exige `revoked_at IS NULL`; `revoked` exige `revoked_at IS NOT NULL`.
- Índice parcial único: un vehículo solo puede tener una asignación activa.

## Políticas RLS observadas

Las siguientes son las políticas presentes en `pg_policies` al momento de la consulta:

| Tabla | Política | Comando | Regla |
|---|---|---|---|
| companies | corporate admins read only assigned company | SELECT | `admin_user_id = auth.uid()` |
| companies | ober global admins read corporate companies | SELECT | `ober_is_admin()` |
| memberships | corporate drivers and company admins read own memberships | SELECT | Conductor propio, administrador de su empresa u Ober admin |
| memberships | drivers respond to their own pending corporate invitation | UPDATE | Conductor autenticado solo actualiza su invitación pendiente; el resultado debe ser active/rejected y tener responded_at |
| memberships | company admins revoke pending corporate invitations | UPDATE | Administrador de empresa activa solo revoca invitaciones pendientes y establece responded_at |
| company_vehicles | corporate admins and drivers read own company vehicle assignments | SELECT | Conductor propio, administrador de su empresa u Ober admin |

No se observó una política INSERT para clientes `authenticated`; las operaciones de escritura se realizan por las rutas privilegiadas/funciones de backend existentes. No se deben inferir permisos adicionales.

## Trigger observado

La tabla `ober_corporate_company_vehicles` tiene el trigger `ober_validate_corporate_company_vehicle` BEFORE INSERT y BEFORE UPDATE, que ejecuta `public.ober_validate_corporate_company_vehicle()`.

Comportamiento observado en la definición de la función:

1. Para una asignación `active`, verifica que el vehículo exista en `driver_vehicles`, esté activo y aprobado.
2. Verifica que el vehículo pertenezca al mismo conductor indicado en la asignación.
3. Verifica que el conductor tenga membresía `active` en esa misma empresa y que la empresa esté `active`.
4. Rechaza la operación con excepción si cualquiera de esas condiciones falla.
5. Si el estado pasa a `revoked` y `revoked_at` está vacío, lo establece a `now()`.

## Funciones SQL observadas

- `ober_is_corporate_admin(uuid)`: función SQL STABLE SECURITY DEFINER; comprueba si `auth.uid()` es administrador de la empresa indicada (o de alguna empresa si el argumento es NULL).
- `ober_get_my_corporate_invitations()`: función SQL STABLE SECURITY DEFINER; devuelve las invitaciones pendientes del conductor autenticado para empresas activas, ordenadas por fecha descendente.
- `ober_corporate_revoke_driver_membership(uuid)`: función PL/pgSQL SECURITY DEFINER; exige autenticación, bloquea la membresía pendiente/activa que pertenece a una empresa activa administrada por el usuario, cambia la membresía a `revoked` y revoca las asignaciones activas de vehículos de ese conductor en esa empresa.
- `ober_validate_corporate_company_vehicle()`: función PL/pgSQL de validación descrita arriba.

Las funciones fueron consultadas con `pg_get_functiondef`; este resumen documenta su comportamiento, pero no sustituye la definición SQL exacta ni el historial de migraciones.

## Recuperación del historial

En la revisión del repositorio y de los PR corporativos se identificó la migración versionada en la rama de recuperación:

- `20261222054631_ober_corporate_companies.sql`

Supabase registra además estas seis migraciones aplicadas en producción, cuyos archivos originales no se localizaron en las ramas/PR revisados:

- `20261222055717_ober_corporate_driver_memberships.sql`
- `20261222055724_ober_corporate_driver_membership_response_permissions.sql`
- `20261222060002_ober_corporate_driver_allow_reinvitation_after_exit.sql`
- `20261222060215_ober_corporate_company_vehicle_assignments.sql`
- `20261222060322_ober_corporate_driver_invitation_preview.sql`
- `20261222060422_ober_corporate_atomic_driver_membership_revocation.sql`

**No recrear esos seis archivos como si fueran los originales.** Cualquier migración de recuperación futura debe tener una nueva versión/identidad, ser revisada contra este snapshot y contra el estado de migraciones de Supabase, y probarse primero en un entorno no productivo. No se debe volver a aplicar DDL que ya está registrado en producción.

## Validación y despliegue

El PR #122 debe permanecer sin fusionar hasta que:

1. Se recupere el historial faltante o se apruebe explícitamente una estrategia de snapshot de recuperación claramente diferenciada.
2. Se verifique el código de aplicación y las Edge Functions contra el esquema real.
3. CI ejecute realmente instalación, pruebas y build.

El último job consultado para el PR #122 terminó sin pasos ejecutados, con `runner_id: 0`; esto indica un problema de asignación/disponibilidad del runner, no un fallo de compilación demostrado.

Las Edge Functions `manage-ober-corporate-companies` (producción versión 3) y `manage-ober-corporate-fleet` (producción versión 5) fueron comparadas byte por byte con los archivos de la rama de recuperación y coincidieron exactamente en esa revisión.

**Este archivo no autoriza ni realiza un despliegue, una migración ni cambios en producción.**
