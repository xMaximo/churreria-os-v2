# PIN de administración

El administrador existente da acceso por correo desde Administración → Equipo,
después de crear la cuenta de Firebase Authentication y obtener su UID.
Asignar rol administrador (todos los locales). Para permitir también editar
empleados por PIN, el propietario debe publicar las reglas de Firestore y crear
desde Firebase Console el documento `adminAccess/<UID>` con el campo booleano
`active: true`. No publicar UIDs adicionales, correos ni contraseñas en el repositorio.

Una vez desplegado el Worker y la interfaz, el nuevo administrador inicia sesión
con su correo, abre Administración → Equipo y elige Activar PIN en este dispositivo
(dentro de los diez minutos posteriores al inicio de sesión). El sistema muestra
un PIN aleatorio de ocho dígitos una sola vez. Conservá el PIN de forma privada.
El dispositivo guarda una clave aleatoria propia, no el PIN. Cada nuevo enrolamiento
revoca el anterior. La sesión por PIN dura ocho horas y necesita conexión para iniciarse.
Crear/editar usuarios y permisos requiere iniciar sesión por correo. Para revocar
el PIN, iniciar sesión por correo y usar Revocar mi PIN. Para revocar todo acceso,
desactivar el perfil en el sistema y quitar el documento adminAccess en Firebase
Console; las sesiones PIN previas ya no podrán autorizar operaciones.
No borrar datos del navegador cuando haya ventas sin sincronizar.
