// Costeo FIFO por capas (reemplaza al costo promedio ponderado).
//
// Cada ingreso con costo crea una capa (CostLayer); cada egreso consume las capas
// mas antiguas primero y deja registro de que consumio (CostLayerConsumption), para
// poder revertirlo exacto al anular. Las capas son GLOBALES por articulo: no
// dependen del deposito, asi que las transferencias no las tocan.
//
// Todas las funciones con `tx` deben correr dentro de una transaccion: el consumo
// bloquea las capas (SELECT ... FOR UPDATE) para que dos egresos simultaneos no
// tomen las mismas unidades.
import type { Prisma } from "@prisma/client";

/**
 * Rechazo de negocio del costeo FIFO (sin stock suficiente, compra ya vendida).
 * Su mensaje es para el usuario; cualquier otro error no se le muestra tal cual.
 */
export class FifoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FifoError";
  }
}

export type LayerSlice = { id: number; cantidadRestante: number; costoUnitario: number };
export type ConsumptionPart = { layerId: number; cantidad: number; costoUnitario: number };
export type ConsumptionPlan = { parts: ConsumptionPart[]; faltante: number; costoTotal: number };

// Cantidades y costos son Decimal(18,4): redondeo determinista a 4 decimales.
export const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** Reparte `cantidad` sobre las capas en el orden dado (la mas antigua primero). */
export function planConsumption(layers: LayerSlice[], cantidad: number): ConsumptionPlan {
  const parts: ConsumptionPart[] = [];
  let pendiente = round4(cantidad);
  for (const l of layers) {
    if (pendiente <= 0) break;
    if (l.cantidadRestante <= 0) continue;
    const toma = round4(Math.min(l.cantidadRestante, pendiente));
    parts.push({ layerId: l.id, cantidad: toma, costoUnitario: l.costoUnitario });
    pendiente = round4(pendiente - toma);
  }
  const costoTotal = round4(parts.reduce((s, p) => s + p.cantidad * p.costoUnitario, 0));
  return { parts, faltante: Math.max(0, pendiente), costoTotal };
}

/** Costo unitario ponderado de lo consumido (0 si no se consumio nada). */
export function costoUnitarioDe(plan: ConsumptionPlan): number {
  const cant = plan.parts.reduce((s, p) => s + p.cantidad, 0);
  return cant > 0 ? round4(plan.costoTotal / cant) : 0;
}

export interface AddLayerInput {
  articleId: number;
  cantidad: number; // positiva
  costoUnitario: number; // neto
  origenTipo: string;
  origenId?: number | null;
}

/** Crea una capa de costo y actualiza el costo de referencia del articulo. */
export async function addLayer(tx: Prisma.TransactionClient, input: AddLayerInput) {
  if (input.cantidad <= 0) return;
  const costo = round4(Math.max(0, input.costoUnitario));
  await tx.costLayer.create({
    data: {
      articleId: input.articleId,
      cantidadInicial: round4(input.cantidad),
      cantidadRestante: round4(input.cantidad),
      costoUnitario: costo,
      origenTipo: input.origenTipo,
      origenId: input.origenId ?? null,
    },
  });
  await refreshCostoActual(tx, input.articleId);
}

export interface ConsumeInput {
  articleId: number;
  cantidad: number; // positiva
  origenTipo: string;
  origenId?: number | null;
  /** Consumir primero las capas de este documento (ej. NC de compra -> su compra). */
  preferir?: { origenTipo: string; origenId: number };
}

/**
 * Consume capas FIFO. Si no alcanzan, rechaza la operacion (no se permite
 * egresar mas de lo que cubren las capas). Devuelve el costo de la salida.
 */
export async function consumeLayers(tx: Prisma.TransactionClient, input: ConsumeInput) {
  if (input.cantidad <= 0) return { costoUnitario: 0, costoTotal: 0, consumptionIds: [] as number[] };
  const pref = input.preferir;
  const rows = await tx.$queryRaw<{ id: number; cantidadRestante: number; costoUnitario: number }[]>`
    SELECT id, "cantidadRestante"::float8 AS "cantidadRestante", "costoUnitario"::float8 AS "costoUnitario"
      FROM cost_layers
     WHERE "articleId" = ${input.articleId} AND "cantidadRestante" > 0
     ORDER BY (CASE WHEN "origenTipo" = ${pref?.origenTipo ?? ""} AND "origenId" = ${pref?.origenId ?? -1} THEN 0 ELSE 1 END),
              fecha, id
       FOR UPDATE`;
  const plan = planConsumption(rows, input.cantidad);
  if (plan.faltante > 0) {
    const art = await tx.article.findUnique({ where: { id: input.articleId }, select: { codigo: true, descripcion: true } });
    const disponible = round4(input.cantidad - plan.faltante);
    const nombre = art ? `${art.codigo} ${art.descripcion}` : `articulo ${input.articleId}`;
    throw new FifoError(`Stock insuficiente para "${nombre}": se piden ${round4(input.cantidad)} y hay ${disponible} disponibles`);
  }
  const consumptionIds: number[] = [];
  for (const p of plan.parts) {
    await tx.costLayer.update({ where: { id: p.layerId }, data: { cantidadRestante: { decrement: p.cantidad } } });
    const cons = await tx.costLayerConsumption.create({
      data: {
        layerId: p.layerId,
        articleId: input.articleId,
        cantidad: p.cantidad,
        costoUnitario: p.costoUnitario,
        origenTipo: input.origenTipo,
        origenId: input.origenId ?? null,
      },
      select: { id: true },
    });
    consumptionIds.push(cons.id);
  }
  await refreshCostoActual(tx, input.articleId);
  return { costoUnitario: costoUnitarioDe(plan), costoTotal: plan.costoTotal, consumptionIds };
}

/**
 * Revierte los consumos de un documento (anulacion): devuelve las cantidades a
 * las mismas capas de las que salieron. Opcionalmente solo de un articulo.
 */
export async function revertConsumptions(
  tx: Prisma.TransactionClient,
  input: { origenTipo: string; origenId: number; articleId?: number }
) {
  const cons = await tx.costLayerConsumption.findMany({
    where: { origenTipo: input.origenTipo, origenId: input.origenId, revertido: false, ...(input.articleId ? { articleId: input.articleId } : {}) },
    orderBy: { id: "asc" },
  });
  const articles = new Set<number>();
  for (const c of cons) {
    await tx.costLayer.update({ where: { id: c.layerId }, data: { cantidadRestante: { increment: c.cantidad } } });
    await tx.costLayerConsumption.update({ where: { id: c.id }, data: { revertido: true } });
    articles.add(c.articleId);
  }
  for (const a of articles) await refreshCostoActual(tx, a);
  // 0 = el documento no tiene consumos FIFO (anterior al costeo FIFO).
  return cons.length;
}

/**
 * Retira las capas creadas por un documento (anulacion de compra). Solo se
 * permite si ninguna de sus unidades salio todavia; si no, se rechaza.
 */
export async function removeLayersOf(tx: Prisma.TransactionClient, input: { origenTipo: string; origenId: number }) {
  const rows = await tx.$queryRaw<{ id: number; articleId: number; inicial: number; restante: number }[]>`
    SELECT id, "articleId", "cantidadInicial"::float8 AS inicial, "cantidadRestante"::float8 AS restante
      FROM cost_layers
     WHERE "origenTipo" = ${input.origenTipo} AND "origenId" = ${input.origenId}
       FOR UPDATE`;
  const usada = rows.find((r) => round4(r.restante) !== round4(r.inicial));
  if (usada) {
    const art = await tx.article.findUnique({ where: { id: usada.articleId }, select: { codigo: true } });
    throw new FifoError(
      `No se puede anular: ya salieron unidades de esta compra (articulo ${art?.codigo ?? usada.articleId}). ` +
        `Corregila con una nota de credito de compra.`
    );
  }
  for (const r of rows) await tx.costLayer.update({ where: { id: r.id }, data: { cantidadRestante: 0 } });
  for (const a of new Set(rows.map((r) => r.articleId))) await refreshCostoActual(tx, a);
  // 0 = el documento no creo capas (anterior al costeo FIFO).
  return rows.length;
}

/**
 * Bloquea de entrada todas las capas de los articulos, en orden ascendente de
 * articulo. Llamarlo al inicio de una operacion que toca capas de varios
 * articulos evita deadlocks entre dos operaciones que los recorren en distinto
 * orden: la segunda espera completa a la primera en vez de cruzarse.
 */
export async function lockLayers(tx: Prisma.TransactionClient, articleIds: number[]) {
  const ids = [...new Set(articleIds)].sort((a, b) => a - b);
  if (!ids.length) return;
  await tx.$queryRaw`
    SELECT id FROM cost_layers WHERE "articleId" = ANY(${ids}) ORDER BY "articleId", id FOR UPDATE`;
}

/**
 * Costo de referencia del articulo (costoActual) = costo de la capa mas antigua
 * con saldo, es decir, el de la proxima unidad que va a salir. Sin capas con
 * saldo se conserva el ultimo valor conocido.
 */
export async function refreshCostoActual(tx: Prisma.TransactionClient, articleId: number) {
  const next = await tx.costLayer.findFirst({
    where: { articleId, cantidadRestante: { gt: 0 } },
    orderBy: [{ fecha: "asc" }, { id: "asc" }],
    select: { costoUnitario: true },
  });
  if (next) await tx.article.update({ where: { id: articleId }, data: { costoActual: next.costoUnitario } });
}

/**
 * Costo por defecto para un ingreso sin costo indicado (ajuste positivo): el de
 * la capa mas reciente del articulo; sin capas, su costo de referencia.
 */
export async function costoParaIngreso(tx: Prisma.TransactionClient, articleId: number): Promise<number> {
  const last = await tx.costLayer.findFirst({
    where: { articleId },
    orderBy: [{ fecha: "desc" }, { id: "desc" }],
    select: { costoUnitario: true },
  });
  if (last) return Number(last.costoUnitario);
  const art = await tx.article.findUnique({ where: { id: articleId }, select: { costoActual: true } });
  return Number(art?.costoActual ?? 0);
}

/**
 * Valor unitario FIFO del stock de cada articulo: valor de sus capas con saldo
 * dividido su cantidad (sum restante x costo / sum restante). Multiplicado por la
 * existencia da el valorizado. Los articulos sin capas no figuran en el mapa (el
 * llamador cae al costo de referencia).
 */
export async function valorUnitarioFifo(db: Prisma.TransactionClient, articleIds: number[]): Promise<Map<number, number>> {
  if (!articleIds.length) return new Map();
  const rows = await db.$queryRaw<{ articleId: number; cu: number }[]>`
    SELECT "articleId", (SUM("cantidadRestante" * "costoUnitario") / SUM("cantidadRestante"))::float8 AS cu
      FROM cost_layers
     WHERE "cantidadRestante" > 0 AND "articleId" = ANY(${articleIds})
     GROUP BY "articleId"`;
  return new Map(rows.map((r) => [r.articleId, round4(r.cu)]));
}
