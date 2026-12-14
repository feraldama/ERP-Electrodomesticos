// Integridad del plan de cuentas del cliente (prisma/data/chart-of-accounts.json).
// Correr con: pnpm --filter @erp/api test
import { test } from "node:test";
import assert from "node:assert/strict";
import { getChartData, DEFAULT_ACCOUNTING_CONFIG, tipoDe } from "../../prisma/chart-data.js";

const data = getChartData();
const byCodigo = new Map(data.map((a) => [a.codigo, a]));

test("plan de cuentas: codigos unicos y con formato N-NN-NN-NN-NN-NN", () => {
  assert.equal(byCodigo.size, data.length);
  for (const a of data) assert.match(a.codigo, /^\d{1,2}(-\d{2}){5}$/, a.codigo);
});

test("plan de cuentas: cada cuenta viene despues de su padre (la carga arma el arbol en orden)", () => {
  const vistos = new Set<string>();
  for (const a of data) {
    const segs = a.codigo.split("-");
    assert.ok(segs.slice(a.nivel).every((s) => s === "00"), `${a.codigo} nivel ${a.nivel}`);
    if (a.nivel > 1) {
      const padre = [...segs.slice(0, a.nivel - 1), ...Array(7 - a.nivel).fill("00")].join("-");
      assert.ok(vistos.has(padre), `${a.codigo} sin padre ${padre} antes`);
      assert.equal(byCodigo.get(padre)!.imputable, false, `padre ${padre} de ${a.codigo} debe ser mayorizador`);
    }
    vistos.add(a.codigo);
  }
});

test("plan de cuentas: las cuentas operativas por defecto existen y son imputables", () => {
  for (const [clave, codigo] of Object.entries(DEFAULT_ACCOUNTING_CONFIG)) {
    const a = byCodigo.get(codigo);
    assert.ok(a, `${clave}: ${codigo} no esta en el plan`);
    assert.equal(a.imputable, true, `${clave}: ${codigo} no es imputable`);
  }
});

test("plan de cuentas: informe del cliente del 14/12/2026 (355 cuentas)", () => {
  assert.equal(data.length, 355);
  assert.equal(byCodigo.get("1-01-01-04-00-00")?.nombre, "BANCOS");
  assert.equal(byCodigo.get("1-01-01-04-00-00")?.imputable, true);
  assert.equal(byCodigo.get("4-10-01-01-00-00")?.nombre, "VENTAS A EXTRANJEROS");
  assert.equal(tipoDe("4-10-01-01-00-00"), "INGRESO");
  assert.equal(byCodigo.has("1-01-01-02-02-00"), false); // CAJA - OTROS ya no esta
});
