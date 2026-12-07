// Importa los CSV exportados del sistema anterior: marcas, clasificaciones (con sus
// cuentas contables), articulos y personas (clientes / proveedores).
//
//   pnpm exec tsx prisma/import-legacy.ts <carpeta> [--company=1] [--dry-run]
//
// La carpeta debe tener: "Grilla Interactiva.csv", "Clasificacion de Articulos.csv",
// "Crear artículos.csv" y "Gestión de personas (FINM001_19).csv" (Latin-1, separados por ";").
//
// Todo corre en una transaccion: o se importa todo o nada. Es idempotente: solo
// CREA lo que falta (por nombre, codigo de articulo o nro de documento) y nunca
// modifica registros existentes, asi que se puede correr varias veces.
// --dry-run hace la importacion completa y la revierte, mostrando el resultado.
import fs from "node:fs";
import path from "node:path";
import { PrismaClient, type Prisma } from "@prisma/client";
import {
  parseCsv,
  splitExternalId,
  categoryName,
  normalizeAccountCode,
  mapPersonDoc,
  isYes,
  type CsvTable,
} from "../src/services/importLegacy.js";
import { calcularDV } from "../src/services/ruc.js";

const FILES = {
  marcas: "Grilla Interactiva.csv",
  clasificaciones: "Clasificacion de Articulos.csv",
  articulos: "Crear artículos.csv",
  personas: "Gestión de personas (FINM001_19).csv",
};

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
const dryRun = args.includes("--dry-run");
const companyId = Number(args.find((a) => a.startsWith("--company="))?.split("=")[1] ?? 1);

if (!dir) {
  console.error("Uso: tsx prisma/import-legacy.ts <carpeta> [--company=1] [--dry-run]");
  process.exit(1);
}

function load(file: string): CsvTable & { col: (row: string[], name: string) => string } {
  const full = path.join(dir!, file);
  if (!fs.existsSync(full)) throw new Error(`No existe ${full}`);
  const table = parseCsv(fs.readFileSync(full, "latin1"));
  const idx = new Map(table.header.map((h, i) => [h.trim(), i]));
  const col = (row: string[], name: string) => {
    const i = idx.get(name);
    if (i === undefined) throw new Error(`${file}: falta la columna "${name}"`);
    return row[i] ?? "";
  };
  return { ...table, col };
}

class DryRunRollback extends Error {}

const prisma = new PrismaClient();
const warnings: string[] = [];
const report: Record<string, number> = {};
const count = (k: string, n = 1) => (report[k] = (report[k] ?? 0) + n);

async function run(tx: Prisma.TransactionClient) {
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { id: true, razonSocial: true } });
  if (!company) throw new Error(`No existe la empresa ${companyId}`);
  console.log(`Empresa ${company.id}: ${company.razonSocial}`);

  const marcas = load(FILES.marcas);
  const clasif = load(FILES.clasificaciones);
  const arts = load(FILES.articulos);
  const pers = load(FILES.personas);

  // ---- 1) Marcas (match por nombre sin distinguir mayusculas)
  const brandId = new Map((await tx.brand.findMany()).map((b) => [b.nombre.toLowerCase(), b.id]));
  const ensureBrand = async (nombre: string, activo = true): Promise<number | null> => {
    if (!nombre) return null;
    const key = nombre.toLowerCase();
    const found = brandId.get(key);
    if (found) return found;
    const b = await tx.brand.create({ data: { nombre, activo } });
    brandId.set(key, b.id);
    count("marcas creadas");
    return b.id;
  };
  for (const r of marcas.rows) {
    await ensureBrand(marcas.col(r, "Descripción"), marcas.col(r, "Estado").toUpperCase() === "ACTIVO");
  }

  // ---- 2) Rubros (los que usan los articulos)
  const rubroId = new Map((await tx.rubro.findMany()).map((r) => [r.nombre.toLowerCase(), r.id]));
  const ensureRubro = async (nombre: string): Promise<number | null> => {
    if (!nombre) return null;
    const key = nombre.toLowerCase();
    const found = rubroId.get(key);
    if (found) return found;
    const r = await tx.rubro.create({ data: { nombre } });
    rubroId.set(key, r.id);
    count("rubros creados");
    return r.id;
  };

  // ---- 3) Categorias (clasificaciones) y sus cuentas contables por empresa
  const catByName = new Map((await tx.category.findMany()).map((c) => [c.nombre.toLowerCase(), c.id]));
  const catByExternal = new Map<string, number>();
  const ensureCategory = async (raw: string): Promise<number | null> => {
    const { name, externalId } = categoryName(raw);
    if (externalId && catByExternal.has(externalId)) return catByExternal.get(externalId)!;
    if (!name) return null;
    let id = catByName.get(name.toLowerCase());
    if (!id) {
      id = (await tx.category.create({ data: { nombre: name } })).id;
      catByName.set(name.toLowerCase(), id);
      count("categorias creadas");
    }
    if (externalId) catByExternal.set(externalId, id);
    return id;
  };

  const accounts = await tx.chartOfAccount.findMany({
    where: { companyId },
    select: { id: true, codigo: true, imputable: true, activo: true },
  });
  const accountByCode = new Map(accounts.map((a) => [a.codigo, a]));
  const resolveAccount = (raw: string, etiqueta: string, categoria: string): number | null => {
    const codigo = normalizeAccountCode(raw);
    if (!codigo) return null;
    const acc = accountByCode.get(codigo);
    if (!acc) warnings.push(`Categoria "${categoria}": cuenta de ${etiqueta} ${codigo} no existe en el plan de cuentas`);
    else if (!acc.imputable || !acc.activo)
      warnings.push(`Categoria "${categoria}": cuenta de ${etiqueta} ${codigo} no es imputable/activa, se omite`);
    else return acc.id;
    return null;
  };
  const existingCfg = new Set(
    (await tx.categoryAccountConfig.findMany({ where: { companyId }, select: { categoryId: true } })).map((c) => c.categoryId)
  );

  for (const r of clasif.rows) {
    const raw = clasif.col(r, "Clasificación");
    const categoryId = await ensureCategory(raw);
    if (!categoryId) continue;
    const nombre = categoryName(raw).name;
    const cuentaCompraId = resolveAccount(clasif.col(r, "Mercadería"), "compra (mercaderia)", nombre);
    const cuentaVentaId = resolveAccount(clasif.col(r, "Venta"), "venta", nombre);
    const cuentaDevolucionId = resolveAccount(clasif.col(r, "Devolución"), "devolucion", nombre);
    if (existingCfg.has(categoryId) || (cuentaCompraId == null && cuentaVentaId == null && cuentaDevolucionId == null)) continue;
    await tx.categoryAccountConfig.create({
      data: { companyId, categoryId, cuentaCompraId, cuentaVentaId, cuentaDevolucionId },
    });
    existingCfg.add(categoryId);
    count("cuentas por categoria creadas");
  }

  // ---- 4) Articulos (codigo = Cod Alfanumerico). Sin precio, costo ni stock: no vienen en el archivo.
  const unit = await tx.unitOfMeasure.findUnique({ where: { codigo: "UN" } });
  const existingArticles = new Set((await tx.article.findMany({ select: { codigo: true } })).map((a) => a.codigo));
  const toCreate: Prisma.ArticleCreateManyInput[] = [];
  for (const r of arts.rows) {
    const codigo = arts.col(r, "Cod Alfanumerico");
    const descripcion = arts.col(r, "Descripción");
    if (!codigo || !descripcion) {
      warnings.push(`Articulo sin codigo o descripcion (Código ${arts.col(r, "Código")}), se omite`);
      continue;
    }
    if (existingArticles.has(codigo)) {
      count("articulos ya existentes");
      continue;
    }
    existingArticles.add(codigo);
    toCreate.push({
      codigo,
      descripcion,
      brandId: await ensureBrand(splitExternalId(arts.col(r, "Marca")).name),
      categoryId: await ensureCategory(arts.col(r, "Clasificacion")),
      rubroId: await ensureRubro(splitExternalId(arts.col(r, "Rubro")).name),
      unitId: unit?.id ?? null,
    });
  }
  for (let i = 0; i < toCreate.length; i += 500) {
    count("articulos creados", (await tx.article.createMany({ data: toCreate.slice(i, i + 500) })).count);
  }

  // ---- 5) Personas, clientes y proveedores. Una persona existente (mismo nro de
  // documento, cualquier tipo) no se modifica: solo se le agregan los roles que falten.
  const personByDoc = new Map((await tx.person.findMany({ select: { id: true, nroDoc: true } })).map((p) => [p.nroDoc, p.id]));
  const newPersons: Prisma.PersonCreateManyInput[] = [];
  const roles: { nroDoc: string; cliente: boolean; proveedor: boolean }[] = [];
  let dvDistinto = 0;
  for (const r of pers.rows) {
    const nombre = pers.col(r, "Razon Social").replace(/\s+/g, " ");
    const docRaw = pers.col(r, "Doc. de Identidad");
    const rucRaw = pers.col(r, "RUC");
    const doc = mapPersonDoc(docRaw, rucRaw);
    if (!doc || !nombre) {
      warnings.push(`Persona sin documento o nombre (Código ${pers.col(r, "Código")}), se omite`);
      continue;
    }
    if (/^\d+-\d$/.test(rucRaw) && calcularDV(rucRaw.split("-")[0]) !== Number(rucRaw.split("-")[1])) dvDistinto++;
    if (/^\d+$/.test(docRaw) && /^\d+(-\d)?$/.test(rucRaw) && rucRaw.split("-")[0] !== docRaw)
      warnings.push(`Persona "${nombre}": cedula ${docRaw} y RUC ${rucRaw} no coinciden (se guarda el RUC ${doc.ruc})`);
    if (doc.tipoDoc === "OTRO") warnings.push(`Persona "${nombre}": documento "${doc.nroDoc}" no numerico, se carga como OTRO`);

    roles.push({ nroDoc: doc.nroDoc, cliente: isYes(pers.col(r, "Ind. Cliente")), proveedor: isYes(pers.col(r, "Ind. Proveedor")) });
    if (personByDoc.has(doc.nroDoc) || newPersons.some((p) => p.nroDoc === doc.nroDoc)) {
      count("personas ya existentes");
      continue;
    }
    newPersons.push({ ...doc, razonSocial: nombre, direccion: pers.col(r, "Dirección") || null });
  }
  for (let i = 0; i < newPersons.length; i += 500) {
    count("personas creadas", (await tx.person.createMany({ data: newPersons.slice(i, i + 500) })).count);
  }
  const allPersons = await tx.person.findMany({
    select: { id: true, nroDoc: true, customer: { select: { id: true } }, supplier: { select: { id: true } } },
  });
  const byDoc = new Map(allPersons.map((p) => [p.nroDoc, p]));
  const customers = new Set<number>();
  const suppliers = new Set<number>();
  for (const r of roles) {
    const p = byDoc.get(r.nroDoc);
    if (!p) continue;
    if (r.cliente && !p.customer) customers.add(p.id);
    if (r.proveedor && !p.supplier) suppliers.add(p.id);
  }
  count("clientes creados", (await tx.customer.createMany({ data: [...customers].map((personId) => ({ personId })) })).count);
  count("proveedores creados", (await tx.supplier.createMany({ data: [...suppliers].map((personId) => ({ personId })) })).count);
  if (dvDistinto) warnings.push(`${dvDistinto} RUC del archivo tienen un DV distinto al calculado (se guardan tal cual)`);

  console.log("\nResultado:");
  for (const [k, v] of Object.entries(report)) console.log(`  ${k}: ${v}`);
  if (warnings.length) {
    console.log(`\nAvisos (${warnings.length}):`);
    for (const w of warnings) console.log(`  - ${w}`);
  }
  if (dryRun) throw new DryRunRollback();
}

try {
  await prisma.$transaction(run, { timeout: 15 * 60_000, maxWait: 60_000 });
  console.log("\nImportacion confirmada.");
} catch (e) {
  if (e instanceof DryRunRollback) console.log("\n--dry-run: no se guardo nada (transaccion revertida).");
  else {
    console.error("\nError, no se importo nada:", e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
} finally {
  await prisma.$disconnect();
}
