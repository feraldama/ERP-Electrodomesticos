# ERP Electrodomesticos

ERP modular para una empresa de venta de electrodomesticos, electronicos y muebles.
Inspirado en el estilo de Century Shift: modulos en tarjetas y, dentro de cada modulo,
"programas" (cada uno con su codigo, ej. `STKM009`).

## Stack

- **Frontend:** Next.js (App Router) + TypeScript + Tailwind CSS
- **Backend:** Node.js + Express + TypeScript
- **ORM / DB:** Prisma + PostgreSQL
- **Monorepo:** pnpm workspaces

## Modulos

1. **Control de Stock** — articulos, codigos de barra, movimientos entre depositos, costeo FIFO por capas (compras, ventas, devoluciones y ajustes; no se puede egresar mas de lo que cubren las capas), ultimas compras, series/IMEI.
2. **Compras** — carga de compras, notas de credito recibidas, devoluciones, cuenta corriente proveedor.
3. **Ventas** — facturacion contado y credito (pagare + cuotas), SIFEN (facturacion electronica Paraguay).
4. **Finanzas** — personas (cliente/proveedor/empleado), cobro de cuotas, pago a proveedores, cheques, caja.
5. **Contabilidad** (posterior) — asientos automaticos generados en background por el resto de los modulos. Cada boton de pago de Nueva venta, Cargar compra, Cobro de cuotas y Pago a proveedores puede tener su propia cuenta contable (programa "Botones y cuadros de pago"); sin ella se usa la cuenta general del medio o Caja.

## Caracteristicas transversales

- **Multi-empresa**: todas las operaciones se filtran por empresa.
- **Fiscal Paraguay**: IVA 10%/5%, Guaranies, timbrado DNIT, facturacion electronica SIFEN/e-Kuatia.
- **Auth**: usuarios, roles y permisos.

## Estructura

```
.
├── apps/
│   ├── api/        # Express + Prisma (backend)
│   └── web/        # Next.js (frontend)
├── packages/       # codigo compartido (a futuro)
├── docs/           # documentacion local (no se versiona)
└── docker-compose.yml
```

## Puesta en marcha

### 1. Base de datos

Ya existe un PostgreSQL 18 local (`D:\Archivos de programa\PostgreSQL\18`) y la base
`erp_electrodomesticos` ya fue creada. Credenciales por defecto: `postgres / 12345`.

> Alternativa: `pnpm db:up` levanta un Postgres en Docker (puerto **5433**).
> En ese caso ajusta el puerto en `apps/api/.env`.

### 2. Instalar dependencias

```bash
pnpm install
```

### 3. Configurar entorno

Copia `apps/api/.env.example` a `apps/api/.env` (ya viene apuntando al Postgres local).

### 4. Migrar y poblar

```bash
pnpm db:migrate    # crea las tablas
pnpm db:seed       # carga modulos, programas, roles y un usuario admin
```

### 5. Levantar todo

```bash
pnpm dev           # api (3009) + web (3012) en paralelo
```

- Web: http://localhost:3012
- API: http://localhost:3009/api/health

Usuario inicial (tras el seed): **admin / admin123**.

## Scripts utiles

| Script             | Que hace                                  |
|--------------------|-------------------------------------------|
| `pnpm dev`         | Levanta api + web                         |
| `pnpm dev:api`     | Solo el backend                           |
| `pnpm dev:web`     | Solo el frontend                          |
| `pnpm db:migrate`  | Aplica migraciones Prisma                 |
| `pnpm db:seed`     | Pobla datos iniciales                     |
| `pnpm db:studio`   | Abre Prisma Studio                        |
| `pnpm deploy:vps`  | Despliega en la VM el commit actual de master (ver abajo) |

## Despliegue en la VM

`pnpm deploy:vps` despliega el commit actual en un solo paso. Requiere:

- estar en `master`, sin cambios sin commitear y con el commit ya subido a GitHub;
- `scripts/deploy/deploy.env` con el servidor SSH (copiar de `deploy.env.example`; no se versiona) y la clave cargada en el ssh-agent.

El script `scripts/deploy/remote-deploy.sh`, que corre en la VM, hace en orden:

1. Respaldo de la base (`/var/backups/emiratos/pre-deploy-<sha>-<fecha>.dump`).
2. Release nuevo en `/opt/emiratos/releases` y build (`scripts/deploy/build.sh`). Si el build falla, se descarta y no cambia nada.
3. Migraciones (`prisma migrate deploy`) y alta de programas del menu (`prisma/register-*-programs.ts`).
4. Cambio de version y reinicio. Si la API o la web no responden, vuelve sola a la version anterior.
5. Limpieza: quedan la version activa y la anterior, y los dos ultimos respaldos `pre-deploy` (los respaldos diarios no se tocan).

La documentacion de arquitectura, modelo de datos y manuales vive en `docs/`, que es local y no se versiona.
