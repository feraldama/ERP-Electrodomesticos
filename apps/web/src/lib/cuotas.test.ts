// Pruebas del calculo de vencimientos de cuotas (sin dependencias de React).
// Correr con: pnpm --filter @erp/web test
import { test } from "node:test";
import assert from "node:assert/strict";
import { addMonthsStr, cronogramaVencimientos } from "./cuotas.ts";

test("addMonthsStr: suma meses manteniendo el dia", () => {
  assert.equal(addMonthsStr("2026-12-14", 1), "2027-01-14");
  assert.equal(addMonthsStr("2026-12-14", 10), "2027-10-14");
});

test("addMonthsStr: si el dia no existe en el mes destino, usa el ultimo dia del mes", () => {
  assert.equal(addMonthsStr("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonthsStr("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonthsStr("2027-01-31", 3), "2027-04-30");
  assert.equal(addMonthsStr("2027-01-31", 2), "2027-03-31");
});

test("cronogramaVencimientos: la cuota 1 vence en el primer vencimiento y cada una un mes despues", () => {
  assert.deepEqual(cronogramaVencimientos("2027-02-10", 3), ["2027-02-10", "2027-03-10", "2027-04-10"]);
});

test("cronogramaVencimientos: un primer vencimiento a fin de mes no se corre al mes siguiente", () => {
  assert.deepEqual(cronogramaVencimientos("2027-01-31", 3), ["2027-01-31", "2027-02-28", "2027-03-31"]);
});

test("cronogramaVencimientos: sin primer vencimiento o sin cuotas no hay cronograma", () => {
  assert.deepEqual(cronogramaVencimientos("", 3), []);
  assert.deepEqual(cronogramaVencimientos("2027-01-31", 0), []);
});
