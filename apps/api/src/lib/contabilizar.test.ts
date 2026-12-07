// Pruebas del reproceso de asientos pendientes despues de cambiar una cuenta.
// Correr con: pnpm --filter @erp/api test
import { test } from "node:test";
import assert from "node:assert/strict";
import { reprocesarPendientes } from "./contabilizar.js";

test("reprocesarPendientes: si el reproceso anda, no hay aviso", async () => {
  assert.equal(await reprocesarPendientes(1, async () => ({ errores: [] })), null);
});

test("reprocesarPendientes: si el reproceso falla, devuelve un aviso en vez de lanzar", async () => {
  const aviso = await reprocesarPendientes(1, async () => {
    throw new Error("timeout");
  });
  assert.match(aviso ?? "", /se guardo/i);
  assert.match(aviso ?? "", /Procesar eventos contables/);
});
