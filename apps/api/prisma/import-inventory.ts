// Carga el stock inicial y los costos desde "Inventario con Costo.csv" del sistema
// anterior (columnas: Articulo; Total exist.; Costo prom. loc. — Latin-1, ";").
//
//   pnpm exec tsx prisma/import-inventory.ts <archivo.csv> [--company=1] [--warehouse=001] [--dry-run]
//
// - Articulo con existencia > 0: entra al deposito indicado como movimiento de
//   ajuste y crea su capa FIFO de APERTURA al costo del archivo (sin IVA).
// - Articulo con existencia 0 y costo > 0: solo se guarda el costo como costo de
//   referencia, si todavia esta en 0.
// - Solo crea: un articulo que ya tiene stock, capas o movimientos no se toca, asi
//   que se puede correr varias veces. No genera asientos contables.
// Todo corre en una transaccion; --dry-run hace la carga completa y la revierte.
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { PrismaClient, type Prisma } from "@prisma/client";
import { parseCsv, parseInventoryRow } from "../src/services/importLegacy.js";
import { addLayer, round4 } from "../src/services/fifo.js";
import { applyStockMovement } from "../src/services/stock.js";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const dryRun = args.includes("--dry-run");
const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const companyId = Number(opt("company") ?? 1);
const warehouseCodigo = opt("warehouse") ?? "001";

if (!file) {
  console.error("Uso: tsx prisma/import-inventory.ts <archivo.csv> [--company=1] [--warehouse=001] [--dry-run]");
  process.exit(1);
}

class DryRunRollback extends Error {}

const prisma = new PrismaClient();
const warnings: string[] = [];
const report: Record<string, number> = {};
const count = (k: string, n = 1) => (report[k] = (report[k] ?? 0) + n);

async function run(tx: Prisma.TransactionClient) {
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { razonSocial: true } });
  if (!company) throw new Error(`No existe la empresa ${companyId}`);
  const warehouse = await tx.warehouse.findFirst({ where: { companyId, codigo: warehouseCodigo } });
  if (!warehouse) throw new Error(`No existe el deposito ${warehouseCodigo} en la empresa ${companyId}`);
  console.log(`Empresa: ${company.razonSocial} — deposito ${warehouse.codigo} ${warehouse.nombre}`);

  const table = parseCsv(fs.readFileSync(file!, "latin1"));
  const [h0, h1, h2] = table.header;
  if (!h0?.startsWith("Art") || h1 !== "Total exist." || h2 !== "Costo prom. loc.") {
    throw new Error(`Encabezado inesperado: ${table.header.join(" | ")}`);
  }

  const articles = new Map(
    (await tx.article.findMany({ select: { id: true, codigo: true, costoActual: true } })).map((a) => [a.codigo, a])
  );
  // Articulos con algo de historia de stock: no se les carga inventario inicial.
  const conHistoria = new Set<number>([
    ...(await tx.costLayer.findMany({ select: { articleId: true }, distinct: ["articleId"] })).map((r) => r.articleId),
    ...(await tx.stockMovement.findMany({ select: { articleId: true }, distinct: ["articleId"] })).map((r) => r.articleId),
    ...(await tx.stockByWarehouse.findMany({ where: { cantidad: { not: 0 } }, select: { articleId: true } })).map(
      (r) => r.articleId
    ),
  ]);

  const loteId = randomUUID();
  const vistos = new Set<string>();
  let unidades = 0;
  let valor = 0;

  for (const [i, raw] of table.rows.entries()) {
    const row = parseInventoryRow(raw);
    if (!row) {
      warnings.push(`Linea ${i + 2}: formato no reconocido, se omite (${raw.join(" ; ")})`);
      continue;
    }
    if (vistos.has(row.codigo)) {
      warnings.push(`Articulo ${row.codigo} repetido en el archivo, se usa solo la primera fila`);
      continue;
    }
    vistos.add(row.codigo);
    const art = articles.get(row.codigo);
    if (!art) {
      warnings.push(`Articulo ${row.codigo} no existe en el sistema, se omite`);
      continue;
    }

    if (row.existencia > 0) {
      if (conHistoria.has(art.id)) {
        warnings.push(`Articulo ${row.codigo} ya tiene stock o movimientos, no se le carga inventario inicial`);
        continue;
      }
      await addLayer(tx, { articleId: art.id, cantidad: row.existencia, costoUnitario: row.costo, origenTipo: "APERTURA" });
      await applyStockMovement(tx, {
        companyId,
        articleId: art.id,
        warehouseId: warehouse.id,
        cantidad: row.existencia,
        tipo: "AJUSTE",
        costoUnitario: round4(row.costo),
        origenTipo: "APERTURA",
        loteId,
        observacion: "Inventario inicial (sistema anterior)",
      });
      count("articulos con stock cargado");
      if (row.costo === 0) count("  de ellos con costo 0");
      unidades += row.existencia;
      valor += row.existencia * round4(row.costo);
    } else if (row.costo > 0) {
      if (Number(art.costoActual) !== 0 || conHistoria.has(art.id)) {
        count("sin stock, costo ya cargado (no se toca)");
        continue;
      }
      await tx.article.update({ where: { id: art.id }, data: { costoActual: round4(row.costo) } });
      count("sin stock, costo de referencia cargado");
    } else {
      count("sin stock ni costo (nada que cargar)");
    }
  }

  console.log("\nResultado:");
  for (const [k, v] of Object.entries(report)) console.log(`  ${k}: ${v}`);
  console.log(`  unidades ingresadas: ${unidades}`);
  console.log(`  valor del stock cargado: ${Math.round(valor).toLocaleString("es-PY")}`);
  if (warnings.length) {
    console.log(`\nAvisos (${warnings.length}):`);
    for (const w of warnings) console.log(`  - ${w}`);
  }
  if (dryRun) throw new DryRunRollback();
}

try {
  await prisma.$transaction(run, { timeout: 15 * 60_000, maxWait: 60_000 });
  console.log("\nCarga confirmada.");
} catch (e) {
  if (e instanceof DryRunRollback) console.log("\n--dry-run: no se guardo nada (transaccion revertida).");
  else {
    console.error("\nError, no se cargo nada:", e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
} finally {
  await prisma.$disconnect();
}
