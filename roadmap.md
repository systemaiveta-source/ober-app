# Tareas actuales
- Pendiente: el propietario debe habilitar Google en Authentication → Providers del Supabase externo, configurar su cliente OAuth y autorizar las URLs de Ober. Google está deshabilitado según la consulta real a Auth settings; sin acceso de administración no se puede activar desde aquí.
- Pendiente: validar el seguimiento con cuentas reales de usuario y chofer, en dos dispositivos, desde la app publicada autorizada para Google Maps. Requiere permisos de ubicación y confirmar que el Supabase externo tenga habilitadas las tablas, permisos y actualizaciones en vivo de Ober.

# Comprobado
- Mapa integrado por servicio en las vistas compartidas de usuario y chofer.
- Pruebas de publicación de ubicación durante servicios asignados y cierre del seguimiento: 10 pruebas aprobadas.
- Comprobación de tipos sin errores y pantalla de acceso revisada en navegador.


# Auditoría y avances — 2026-12-08

## Implementado en la rama de trabajo
- Registro e inicio de sesión con correo y contraseña mediante Supabase Auth.
- Recuperación y actualización de contraseña por enlace de correo, con confirmación de contraseña nueva.
- Redirección de confirmación de correo al origen actual de Ober.
- Cancelación de solicitudes pendientes desde la cuenta del cliente.
- Consola administrativa para asignar roles y aprobar/revocar conductores.
- Protección de base de datos contra autoasignación del rol admin y autoaprobación de conductores.
- Políticas RLS consolidadas para evitar permisos permisivos duplicados.

## Verificación pendiente antes de publicar
- La rama requiere compilación y pruebas automatizadas. GitHub Actions está fallando antes de asignar un runner: los trabajos terminan sin pasos ejecutados (runner_id=0). Esto no demuestra un error de compilación ni permite certificar el build.
- El proyecto Supabase tiene un solo perfil, ningún administrador, ningún conductor, ningún servicio y ninguna suscripción push. Falta designar el correo que recibirá el primer rol admin y probar flujos con cuentas reales.
- Google OAuth permanece deshabilitado en la configuración externa comprobada anteriormente; el acceso por correo debe seguir disponible.
- Supabase reporta desactivada la protección de contraseñas filtradas.
- Las claves y secretos de Google Maps y VAPID no se leen ni se guardan en Git; falta verificar su configuración de despliegue y probarlos desde el dominio publicado.
- Pagos, almacenamiento de documentos de conductores, calificaciones y operación de despacho requieren pruebas e implementación adicional antes de afirmar que toda la plataforma está terminada.
