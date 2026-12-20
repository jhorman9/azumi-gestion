# CRM gerencial para restaurante

Aplicación privada para registrar cierres diarios del POS, gastos, proveedores,
cuentas por pagar y reportes. No reemplaza el POS ni crea una web pública de
pedidos.

El MVP gerencial incluye autenticación privada, cierres diarios auditables,
registro de gastos, directorio de proveedores, facturas con pagos parciales y
reportes por período, además de nómina con colaboradores, horas extra y
descuentos automáticos. Los reportes separan ventas, gastos incurridos, pagos y
obligaciones; no calculan utilidad neta.

## Apertura, conciliación y tesorería

Antes de desplegar, aplica las migraciones 011 y 012 después de la 010.
Usa un respaldo y verifica los cierres anteriores con los reportes del POS.
Los informes históricos ahora muestran cobros brutos antes de salidas.
Los importes guardados anteriormente se conservan.

1. En Cierres, registra fecha y fondo inicial. Guarda la apertura y continúa
   desde el borrador del historial. Hay un cierre por día.
2. Usa Gasto de proveedor para una compra nueva pagada desde caja. Selecciona
   proveedor, descripción e importe. El gasto aparece al confirmar el cierre.
   Corrígelo desde el mismo cierre. Para un pago que ya ingresaste en Gastos,
   Facturas o Nómina usa Pago ya registrado y anota su referencia. Esta opción
   solo ajusta el arqueo y depende de que el registro original exista.
3. Al cerrar, registra ventas en efectivo antes de salidas, banco, Pedidos Ya
   y Reporte Z del POS con el mismo alcance. Excluye propinas. Cuenta el dinero
   físico con el fondo. Justifica cualquier diferencia y guarda para revisión.
   El rol admin puede aprobarla. Los borradores quedan fuera de ventas.
4. Registra las liquidaciones electrónicas en Bancos y cobros cuando se
   acrediten. Anota el bruto y la comisión una sola vez. Para transferencias
   entre cuentas propias, actualiza los saldos al cierre sin crear un cobro.
5. Registra cada saldo bancario al final del día, usando siempre el mismo
   alias. El resumen suma los saldos de la última fecha informada y la caja
   solo si coinciden las fechas. No hay conexión automática con los bancos.

Ejemplo de control con fondo 100, efectivo de ventas 500, cobros electrónicos
850, Pedidos Ya 150, POS 1500 y gasto de hielo 30. El efectivo esperado es
570 y las ventas son 1500. Contar 550 produce un faltante de 20.

Las ventas menos gastos son un indicador parcial. El flujo usa ventas en
efectivo, abonos acreditados y salidas registradas por fecha de pago.
Las salidas históricas sin clasificar quedan fuera del flujo. Revisa posibles
duplicados previos. La utilidad requiere costos de inventario y personal.

Las nóminas sin fecha real de pago no aparecen en los totales por período.
No se admiten pagos nuevos para un colaborador y fecha real ya registrados;
ni para una quincena trabajada ya pagada, aun con otra fecha de pago.
Los importes se corrigen desde el historial y quedan auditados. Los duplicados
anteriores se señalan para su revisión sin modificarlos automáticamente.

## Desarrollo local

Requisitos: Node.js compatible con Next.js 16 y una instancia MySQL/MariaDB
accesible desde el servidor de desarrollo.

1. Instala dependencias: `npm install`
2. Copia `.env.example` a `.env` y configura la conexión MySQL.
3. Genera un valor aleatorio para `SESSION_SECRET` en PowerShell:

   ```powershell
   $bytes = New-Object byte[] 48
   $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
   $rng.GetBytes($bytes)
   [Convert]::ToBase64String($bytes)
   $rng.Dispose()
   ```

   Copia el resultado en `.env`, reemplazando el marcador:
   `SESSION_SECRET=valor_generado`. No agregues comillas ni compartas el valor.
   Reinicia el servidor si ya estaba iniciado. En producción, configura un
   secreto distinto en las variables de entorno del proveedor; no subas `.env`
   a Git. Cambiarlo invalida las sesiones existentes.
4. Aplica en orden las migraciones de `database/migrations/` desde phpMyAdmin.
5. Crea la primera cuenta administradora con `npm run admin:create` desde una
   terminal interactiva y con `.env` configurado.
6. Inicia el servidor: `npm run dev` y entra en `/login`.

Scripts disponibles: `npm run dev`, `npm run build`, `npm run lint`,
`npm run typecheck` y `npm run admin:create`.

Para verificar los totales de nómina con MySQL/MariaDB, usa tablas temporales
aisladas con `$env:PAYROLL_TEST_DB='1'` y luego ejecuta
`node --env-file=.env --experimental-strip-types --test tests\payroll-report.test.mjs`
en PowerShell. La cuenta debe tener permiso para crear tablas temporales.

## Documentación

- [Manual completo del Mini CRM](./docs/mini-crm.md): módulos, reglas
  financieras, procedimientos de uso, instalación, despliegue y resolución de
  problemas.
- [Arquitectura y plan inicial](./docs/architecture.md): contexto técnico e
  histórico; para el comportamiento vigente, consulta el manual completo.

## Decisiones y alcance

- Next.js App Router, TypeScript estricto, CSS estándar y MySQL/MariaDB mediante
  `mysql2/promise`; no se usa ORM.
- La autenticación y autorización se validan en el servidor. No hay registro
  público.
- La aplicación administra una sola empresa. El POS y la web pública del menú
  permanecen externos y no se sincronizan automáticamente.
- El primer administrador se crea por CLI; luego los administradores gestionan
  usuarios desde el panel.
- Las migraciones SQL están versionadas en `database/migrations/` y deben
  aplicarse en orden a la base de datos.

## Despliegue

El usuario confirmó que su plan de Hostinger ofrece Node.js 22.x. Next.js
16.4.6 requiere Node.js 20.9 o posterior, así que 22.x cumple ese requisito.
Antes de desplegar, verifica que el plan permita Next.js SSR, la versión de
MySQL/MariaDB y los límites de recursos.

## Despliegue de pruebas independiente

Configura APP_ORIGIN con el origen HTTPS de la aplicación de pruebas, sin ruta.
En el sitio principal se mantiene el origen predeterminado https://admin.azumipty.com.
Las compilaciones de producción rechazan otros hosts antes de iniciar sesión.
Usa un sitio independiente con DB_NAME y DB_USER terminados en _azumiprev,
contraseña propia y SESSION_SECRET independiente. No reutilices el entorno
automático de un PR si comparte las variables de la aplicación principal.
