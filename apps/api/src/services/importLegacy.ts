// Reglas puras para importar los CSV exportados del sistema anterior (marcas,
// clasificaciones, articulos y personas). No tocan la base: las usa el script
// prisma/import-legacy.ts y se prueban en importLegacy.test.ts.
import { rucDesdeCedula } from "./ruc.js";

export type CsvTable = { header: string[]; rows: string[][] };

// CSV separado por ";" con comillas dobles (y "" como comilla escapada).
// Las celdas se devuelven recortadas y se descartan las lineas vacias.
export function parseCsv(text: string): CsvTable {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (quoted && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = !quoted;
      } else if (c === ";" && !quoted) {
        out.push(cur.trim());
        cur = "";
      } else cur += c;
    }
    out.push(cur.trim());
    return out;
  };
  const [first = "", ...rest] = lines;
  return { header: parseLine(first), rows: rest.map(parseLine) };
}

// "Tokyo - 8238" -> { name: "Tokyo", externalId: "8238" }. "-" o vacio -> nombre vacio.
export function splitExternalId(value: string): { name: string; externalId: string | null } {
  const v = value.trim();
  const m = v.match(/^(.*?)\s*-\s*(\d+)$/);
  if (m) return { name: m[1].trim(), externalId: m[2] };
  return { name: v === "-" ? "" : v, externalId: null };
}

// Clasificacion del sistema anterior, en sus dos formatos:
//   "  7 - Estufa - 10801" (archivo de clasificaciones) y "24 Neumatico - 10924" (articulos).
// Se quita el prefijo numerico de orden y el id externo.
export function categoryName(value: string): { name: string; externalId: string | null } {
  const { name, externalId } = splitExternalId(value);
  return { name: name.replace(/^\s*\d*\s*-?\s*/, "").trim(), externalId };
}

// "1-0-1-04-01-01-00 - NOMBRE - Nivel: 5 - 42437" -> "1-01-04-01-01-00".
// El sistema anterior separa en dos el segundo nivel del plan; el ERP lo guarda junto.
export function normalizeAccountCode(value: string): string | null {
  const code = value.trim().split(/\s+-\s+/)[0]?.trim();
  if (!code) return null;
  const seg = code.split("-");
  if (seg.length < 3) return code;
  return [seg[0], seg[1] + seg[2], ...seg.slice(3)].join("-");
}

export type PersonDoc = { tipoDoc: "CI" | "RUC" | "OTRO"; nroDoc: string; ruc: string | null };

const RUC_COMPLETO = /^\d+-\d$/;

// Documento y RUC de una persona. Cedulas numericas -> CI con RUC (se calcula el
// DV si falta, como hace el alta de personas). Solo RUC -> tipo RUC. Documentos
// no numericos (pasaportes, basura) -> OTRO, sin calcular RUC.
export function mapPersonDoc(docRaw: string, rucRaw: string): PersonDoc | null {
  const doc = docRaw.trim();
  const ruc = rucRaw.trim();
  const rucValido = RUC_COMPLETO.test(ruc) ? ruc : null;

  if (RUC_COMPLETO.test(doc)) return { tipoDoc: "CI", nroDoc: doc.split("-")[0], ruc: rucValido ?? doc };
  if (/^\d+$/.test(doc)) return { tipoDoc: "CI", nroDoc: doc, ruc: rucValido ?? rucDesdeCedula(doc) };
  if (doc) return { tipoDoc: "OTRO", nroDoc: doc, ruc: rucValido };

  if (rucValido) return { tipoDoc: "RUC", nroDoc: rucValido.split("-")[0], ruc: rucValido };
  if (/^\d+$/.test(ruc)) return { tipoDoc: "RUC", nroDoc: ruc, ruc: rucDesdeCedula(ruc) };
  return null;
}

export function isYes(value: string | undefined): boolean {
  return (value ?? "").trim().toLowerCase() === "si";
}

// "1.107.423,50" -> 1107423.5 (punto de miles, coma decimal). Vacio o invalido -> null.
export function parseLocaleNumber(value: string): number | null {
  const v = value.trim().replace(/\./g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(v)) return null;
  return Number(v);
}

export type InventoryRow = { codigo: string; existencia: number; costo: number };

// Fila de "Inventario con Costo": [Articulo, Total exist., Costo prom. loc.].
// El articulo viene como "Descripcion - Cod. Alfa X [- Cod. Fabrica Y] - Cod N";
// X es el codigo con el que se importaron los articulos. Existencia o costo
// negativos o ilegibles -> null (la fila se informa y se omite).
export function parseInventoryRow(row: string[]): InventoryRow | null {
  const m = (row[0] ?? "").match(/ - Cod\. Alfa (.+?)(?: - Cod\. Fabrica .*?)? - Cod \d+$/);
  const existencia = parseLocaleNumber(row[1] ?? "");
  const costo = parseLocaleNumber(row[2] ?? "");
  if (!m || existencia === null || costo === null || existencia < 0 || costo < 0) return null;
  return { codigo: m[1].trim(), existencia, costo };
}
