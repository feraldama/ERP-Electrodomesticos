// Pruebas del planificador de consumo FIFO (puro: no toca la base).
// Correr con: pnpm --filter @erp/api test
import { test } from "node:test";
import assert from "node:assert/strict";
import { planConsumption, costoUnitarioDe } from "./fifo.js";

const capas = [
  { id: 1, cantidadRestante: 2, costoUnitario: 100 },
  { id: 2, cantidadRestante: 3, costoUnitario: 130 },
  { id: 3, cantidadRestante: 5, costoUnitario: 150 },
];

test("planConsumption: consume primero la capa mas antigua", () => {
  const plan = planConsumption(capas, 1);
  assert.deepEqual(plan.parts, [{ layerId: 1, cantidad: 1, costoUnitario: 100 }]);
  assert.equal(plan.faltante, 0);
  assert.equal(plan.costoTotal, 100);
});

test("planConsumption: una salida que cruza capas toma de varias en orden", () => {
  const plan = planConsumption(capas, 4);
  assert.deepEqual(plan.parts, [
    { layerId: 1, cantidad: 2, costoUnitario: 100 },
    { layerId: 2, cantidad: 2, costoUnitario: 130 },
  ]);
  assert.equal(plan.costoTotal, 460);
  assert.equal(costoUnitarioDe(plan), 115);
});

test("planConsumption: informa el faltante cuando las capas no alcanzan", () => {
  const plan = planConsumption(capas, 12);
  assert.equal(plan.faltante, 2);
  assert.equal(plan.parts.reduce((s, p) => s + p.cantidad, 0), 10);
});

test("planConsumption: ignora capas agotadas y cantidades decimales", () => {
  const plan = planConsumption([{ id: 9, cantidadRestante: 0, costoUnitario: 1 }, { id: 10, cantidadRestante: 1.5, costoUnitario: 10 }], 0.25);
  assert.deepEqual(plan.parts, [{ layerId: 10, cantidad: 0.25, costoUnitario: 10 }]);
  assert.equal(plan.faltante, 0);
});

test("costoUnitarioDe: sin partes el costo es 0", () => {
  assert.equal(costoUnitarioDe(planConsumption([], 0)), 0);
});
