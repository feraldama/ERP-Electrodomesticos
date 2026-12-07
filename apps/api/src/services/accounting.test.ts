// Pruebas del armado de asientos (computeEntryLines es puro: no toca la base).
// Correr con: pnpm --filter @erp/api test
import { test } from "node:test";
import assert from "node:assert/strict";
import { agruparPorCategoria, botonesDeAnulacion, computeEntryLines, origenOriginal, type CategoryMoment } from "./accounting.js";

// Cuentas ficticias por clave operativa.
const ID: Record<string, number> = {
  CAJA: 1,
  MEDIO_EFECTIVO: 2,
  MEDIO_TRANSFERENCIA: 3,
  MEDIO_CHEQUE: 4,
  CLIENTES: 10,
  PROVEEDORES: 20,
  IVA_CREDITO_10: 30,
  IVA_CREDITO_5: 31,
  IVA_DEBITO_10: 40,
  IVA_DEBITO_5: 41,
  COMPRAS_GRAV: 50,
  COMPRAS_EXENTA: 51,
  VENTAS_10: 60,
  VENTAS_5: 61,
  VENTAS_EXENTA: 62,
};
const CUENTA_PROVEEDOR = 99; // cuenta propia de un proveedor (SupplierAccountConfig)
const CUENTA_CATEGORIA = 77; // cuenta de compra de una categoria

const resolveClave = (clave: string) => {
  const id = ID[clave];
  if (!id) throw new Error(`clave sin cuenta: ${clave}`);
  return id;
};
const resolveCategoria = (categoryId: number | null | undefined, moments: CategoryMoment[]) =>
  categoryId === 5 && moments.includes("compra") ? CUENTA_CATEGORIA : null;

const asiento = (tipo: string, payload: Record<string, unknown>) => {
  const lineas = computeEntryLines(tipo, payload, resolveClave, resolveCategoria);
  // Toda partida doble debe cuadrar.
  const debe = lineas.reduce((s, l) => s + l.debe, 0);
  const haber = lineas.reduce((s, l) => s + l.haber, 0);
  assert.equal(debe, haber, `${tipo} descuadrado: debe ${debe} / haber ${haber}`);
  return Object.fromEntries(lineas.map((l) => [l.accountId, l.debe - l.haber]));
};

// Compra de 1.100.000 gravada 10% (1.000.000 + IVA 100.000).
const compra = { subtotalExenta: 0, subtotal5: 0, subtotal10: 1_000_000, iva5: 0, iva10: 100_000, total: 1_100_000 };

test("compra credito sin cuenta propia: la deuda va a PROVEEDORES", () => {
  assert.deepEqual(asiento("COMPRA", { ...compra, condicion: "CREDITO" }), {
    [ID.COMPRAS_GRAV]: 1_000_000,
    [ID.IVA_CREDITO_10]: 100_000,
    [ID.PROVEEDORES]: -1_100_000,
  });
});

test("compra credito con cuenta del proveedor: la deuda va a esa cuenta", () => {
  const a = asiento("COMPRA", { ...compra, condicion: "CREDITO", cuentaProveedorId: CUENTA_PROVEEDOR });
  assert.equal(a[CUENTA_PROVEEDOR], -1_100_000);
  assert.equal(a[ID.PROVEEDORES], undefined);
});

test("compra contado repartida por medio de pago", () => {
  const a = asiento("COMPRA", {
    ...compra,
    condicion: "CONTADO",
    pagos: [
      { medio: "EFECTIVO", monto: 600_000 },
      { medio: "TRANSFERENCIA", monto: 300_000 },
      { medio: "CHEQUE", monto: 200_000 },
    ],
  });
  assert.equal(a[ID.MEDIO_EFECTIVO], -600_000);
  assert.equal(a[ID.MEDIO_TRANSFERENCIA], -300_000);
  assert.equal(a[ID.MEDIO_CHEQUE], -200_000);
});

test("compra contado sin desglose (eventos viejos) sale de CAJA", () => {
  assert.equal(asiento("COMPRA", { ...compra, condicion: "CONTADO" })[ID.CAJA], -1_100_000);
});

test("la compra contado ignora la cuenta del proveedor (no genera deuda)", () => {
  const a = asiento("COMPRA", { ...compra, condicion: "CONTADO", cuentaProveedorId: CUENTA_PROVEEDOR });
  assert.equal(a[CUENTA_PROVEEDOR], undefined);
});

test("la anulacion de compra es el espejo exacto de la compra", () => {
  for (const extra of [
    { condicion: "CREDITO", cuentaProveedorId: CUENTA_PROVEEDOR },
    { condicion: "CONTADO", pagos: [{ medio: "EFECTIVO", monto: 500_000 }, { medio: "CHEQUE", monto: 600_000 }] },
  ]) {
    const original = asiento("COMPRA", { ...compra, ...extra });
    const reversa = asiento("COMPRA_ANULADA", { ...compra, ...extra });
    for (const [cuenta, saldo] of Object.entries(original)) assert.equal(reversa[cuenta], -saldo, `cuenta ${cuenta}`);
  }
});

test("compra imputada a la cuenta de su categoria", () => {
  const categorias = agruparPorCategoria([
    { categoryId: 5, ivaTipo: "IVA10", total: 550_000 },
    { categoryId: null, ivaTipo: "IVA10", total: 550_000 },
  ]);
  const a = asiento("COMPRA", { ...compra, condicion: "CREDITO", categorias });
  assert.equal(a[CUENTA_CATEGORIA], 500_000);
  assert.equal(a[ID.COMPRAS_GRAV], 500_000);
});

test("pago al proveedor cancela la deuda en su cuenta y sale por el medio", () => {
  assert.deepEqual(asiento("PAGO", { montoTotal: 300_000, metodo: "TRANSFERENCIA", cuentaProveedorId: CUENTA_PROVEEDOR }), {
    [CUENTA_PROVEEDOR]: 300_000,
    [ID.MEDIO_TRANSFERENCIA]: -300_000,
  });
});

test("cheque rechazado repone la deuda en la cuenta del proveedor", () => {
  assert.deepEqual(asiento("PAGO_ANULADO", { montoTotal: 300_000, cuentaProveedorId: CUENTA_PROVEEDOR }), {
    [ID.MEDIO_CHEQUE]: 300_000,
    [CUENTA_PROVEEDOR]: -300_000,
  });
});

test("nota de credito de compra rebaja la deuda en la cuenta del proveedor", () => {
  const a = asiento("NOTA_CREDITO_COMPRA", { ...compra, cuentaProveedorId: CUENTA_PROVEEDOR });
  assert.equal(a[CUENTA_PROVEEDOR], 1_100_000);
  assert.equal(a[ID.IVA_CREDITO_10], -100_000);
});

test("venta contado repartida por medio de pago", () => {
  const a = asiento("VENTA_CONTADO", {
    ...compra,
    pagos: [{ medio: "EFECTIVO", monto: 1_000_000 }, { medio: "TRANSFERENCIA", monto: 100_000 }],
  });
  assert.equal(a[ID.MEDIO_EFECTIVO], 1_000_000);
  assert.equal(a[ID.MEDIO_TRANSFERENCIA], 100_000);
  assert.equal(a[ID.VENTAS_10], -1_000_000);
  assert.equal(a[ID.IVA_DEBITO_10], -100_000);
});

test("el reparto entre medios no pierde guaranies por redondeo", () => {
  // 1.000.001 repartido en tercios: la suma debe seguir siendo exacta (asiento cuadra).
  const a = asiento("COMPRA", {
    subtotalExenta: 1_000_001, subtotal5: 0, subtotal10: 0, iva5: 0, iva10: 0, total: 1_000_001,
    condicion: "CONTADO",
    pagos: [{ medio: "EFECTIVO", monto: 1 }, { medio: "TRANSFERENCIA", monto: 1 }, { medio: "CHEQUE", monto: 1 }],
  });
  assert.equal(a[ID.MEDIO_EFECTIVO] + a[ID.MEDIO_TRANSFERENCIA] + a[ID.MEDIO_CHEQUE], -1_000_001);
});

// --- Cuentas por boton de pago de cada programa (CONM013) ---
// Cuentas asignadas: en Nueva venta (VENI001) el efectivo va a 201; en Cargar compra
// (COMI001) la transferencia a 202; en Cobro de cuotas (FINI005) el efectivo a 203;
// en Pago a proveedores (FINI006) el cheque a 204.
const BOTON: Record<string, number> = {
  "VENI001:EFECTIVO": 201,
  "COMI001:TRANSFERENCIA": 202,
  "FINI005:EFECTIVO": 203,
  "FINI006:CHEQUE": 204,
};
const resolveBoton = (programa: string, medio: string) => BOTON[`${programa}:${medio}`] ?? null;
const asientoBotones = (tipo: string, payload: Record<string, unknown>) => {
  const lineas = computeEntryLines(tipo, payload, resolveClave, resolveCategoria, { resolveBoton });
  const debe = lineas.reduce((s, l) => s + l.debe, 0);
  const haber = lineas.reduce((s, l) => s + l.haber, 0);
  assert.equal(debe, haber, `${tipo} descuadrado: debe ${debe} / haber ${haber}`);
  return Object.fromEntries(lineas.map((l) => [l.accountId, l.debe - l.haber]));
};
const venta = { subtotalExenta: 0, subtotal5: 0, subtotal10: 1_000_000, iva5: 0, iva10: 100_000, total: 1_100_000 };

test("botones: la venta usa la cuenta del boton de Nueva venta y, sin cuenta, la general del medio", () => {
  const a = asientoBotones("VENTA_CONTADO", {
    ...venta,
    pagos: [
      { medio: "EFECTIVO", monto: 800_000 },
      { medio: "TRANSFERENCIA", monto: 300_000 },
    ],
  });
  assert.equal(a[201], 800_000);
  assert.equal(a[ID.MEDIO_TRANSFERENCIA], 300_000);
  assert.equal(a[ID.MEDIO_EFECTIVO], undefined);
});

test("botones: la anulacion de la venta revierte contra la misma cuenta del boton", () => {
  const a = asientoBotones("VENTA_ANULADA", { ...venta, condicion: "CONTADO", pagos: [{ medio: "EFECTIVO", monto: 1_100_000 }] });
  assert.equal(a[201], -1_100_000);
});

test("botones: cada programa usa su propia cuenta para el mismo medio", () => {
  // El efectivo de la compra no tiene cuenta en Cargar compra: va a la general.
  const compraEf = asientoBotones("COMPRA", { ...compra, condicion: "CONTADO", pagos: [{ medio: "EFECTIVO", monto: 1_100_000 }] });
  assert.equal(compraEf[ID.MEDIO_EFECTIVO], -1_100_000);
  const compraTr = asientoBotones("COMPRA", { ...compra, condicion: "CONTADO", pagos: [{ medio: "TRANSFERENCIA", monto: 1_100_000 }] });
  assert.equal(compraTr[202], -1_100_000);
  const anulada = asientoBotones("COMPRA_ANULADA", { ...compra, condicion: "CONTADO", pagos: [{ medio: "TRANSFERENCIA", monto: 1_100_000 }] });
  assert.equal(anulada[202], 1_100_000);
});

test("botones: cobro de cuotas y pago a proveedores usan la cuenta de su programa", () => {
  assert.equal(asientoBotones("COBRO", { montoTotal: 500_000, metodo: "EFECTIVO" })[203], 500_000);
  assert.equal(asientoBotones("COBRO", { montoTotal: 500_000, metodo: "TRANSFERENCIA" })[ID.MEDIO_TRANSFERENCIA], 500_000);
  assert.equal(asientoBotones("PAGO", { montoTotal: 400_000, metodo: "CHEQUE" })[204], -400_000);
  assert.equal(asientoBotones("PAGO_ANULADO", { montoTotal: 400_000 })[204], 400_000);
  assert.equal(asientoBotones("PAGO", { montoTotal: 400_000, metodo: "EFECTIVO" })[ID.MEDIO_EFECTIVO], -400_000);
});

test("botones: sin desglose de pagos (eventos viejos) sigue saliendo de CAJA", () => {
  assert.equal(asientoBotones("COMPRA", { ...compra, condicion: "CONTADO" })[ID.CAJA], -1_100_000);
});

// --- Anulaciones: revierten contra las cuentas que uso el asiento original ---

test("botones: el asiento informa que cuenta uso cada medio (para guardarla)", () => {
  const usadas: Record<string, number> = {};
  computeEntryLines(
    "VENTA_CONTADO",
    { ...venta, pagos: [{ medio: "EFECTIVO", monto: 800_000 }, { medio: "TRANSFERENCIA", monto: 300_000 }] },
    resolveClave,
    resolveCategoria,
    { resolveBoton, onMedio: (medio, accountId) => (usadas[medio] = accountId) }
  );
  assert.deepEqual(usadas, { EFECTIVO: 201, TRANSFERENCIA: ID.MEDIO_TRANSFERENCIA });
});

test("botones: la anulacion usa las cuentas guardadas aunque hoy el boton tenga otra", () => {
  // La venta se asento con el efectivo en 201; despues el boton se cambio a 999.
  const actual = (programa: string, medio: string) => (programa === "VENI001" && medio === "EFECTIVO" ? 999 : null);
  const boton = botonesDeAnulacion("VENTA_ANULADA", { procesado: true, payload: { cuentasMedio: { EFECTIVO: 201 } } }, actual);
  const a = computeEntryLines(
    "VENTA_ANULADA",
    { ...venta, condicion: "CONTADO", pagos: [{ medio: "EFECTIVO", monto: 1_100_000 }] },
    resolveClave,
    resolveCategoria,
    { resolveBoton: boton }
  );
  assert.deepEqual(a.find((l) => l.haber === 1_100_000)?.accountId, 201);
  assert.equal(a.some((l) => l.accountId === 999), false);
});

test("botones: anular un asiento anterior a los botones usa solo la cuenta general", () => {
  const actual = () => 999;
  const boton = botonesDeAnulacion("VENTA_ANULADA", { procesado: true, payload: {} }, actual);
  assert.equal(boton("VENI001", "EFECTIVO"), null);
});

test("botones: si el original no esta asentado, la anulacion usa la configuracion actual", () => {
  const actual = () => 999;
  assert.equal(botonesDeAnulacion("VENTA_ANULADA", { procesado: false, payload: {} }, actual)("VENI001", "EFECTIVO"), 999);
  assert.equal(botonesDeAnulacion("VENTA_ANULADA", null, actual)("VENI001", "EFECTIVO"), 999);
  // Un evento que no es anulacion siempre usa la configuracion actual.
  assert.equal(botonesDeAnulacion("VENTA_CONTADO", { procesado: true, payload: { cuentasMedio: { EFECTIVO: 1 } } }, actual)("VENI001", "EFECTIVO"), 999);
});

test("botones: origen del asiento original de cada anulacion", () => {
  assert.deepEqual(origenOriginal("VENTA_ANULADA", 7, {}), { origenTipo: "VENTA", origenId: 7 });
  assert.deepEqual(origenOriginal("COMPRA_ANULADA", 8, {}), { origenTipo: "COMPRA", origenId: 8 });
  assert.deepEqual(origenOriginal("PAGO_ANULADO", 3, { origenOriginal: { origenTipo: "COMPRA", origenId: 9 } }), {
    origenTipo: "COMPRA",
    origenId: 9,
  });
  assert.equal(origenOriginal("PAGO_ANULADO", 3, {}), null);
  assert.equal(origenOriginal("COBRO", 3, {}), null);
});

test("botones: la reversa de un cheque de Cargar compra usa el boton Cheque de Cargar compra", () => {
  const boton = (programa: string, medio: string) => (programa === "COMI001" && medio === "CHEQUE" ? 301 : resolveBoton(programa, medio));
  const deCompra = computeEntryLines("PAGO_ANULADO", { montoTotal: 400_000, origenOriginal: { origenTipo: "COMPRA", origenId: 9 } }, resolveClave, resolveCategoria, { resolveBoton: boton });
  assert.equal(deCompra.find((l) => l.debe === 400_000)?.accountId, 301);
  const dePago = computeEntryLines("PAGO_ANULADO", { montoTotal: 400_000, origenOriginal: { origenTipo: "PAGO", origenId: 2 } }, resolveClave, resolveCategoria, { resolveBoton: boton });
  assert.equal(dePago.find((l) => l.debe === 400_000)?.accountId, 204);
});

test("botones: la anulacion no usa una cuenta guardada que ya no admite movimientos", () => {
  const original = { procesado: true, payload: { cuentasMedio: { EFECTIVO: 201 } } };
  const validar = (id: number) => {
    if (id === 201) throw new Error("cuenta 201 inactiva");
  };
  const boton = botonesDeAnulacion("VENTA_ANULADA", original, () => null, validar);
  assert.throws(() => boton("VENI001", "EFECTIVO"), /cuenta 201 inactiva/);
  // Una cuenta guardada valida se usa normalmente.
  assert.equal(botonesDeAnulacion("VENTA_ANULADA", original, () => null, () => {})("VENI001", "EFECTIVO"), 201);
});
