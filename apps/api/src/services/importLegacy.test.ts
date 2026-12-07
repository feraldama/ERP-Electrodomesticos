// Pruebas de las reglas de transformacion de la importacion del sistema anterior.
// Correr con: pnpm --filter @erp/api test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseCsv,
  splitExternalId,
  categoryName,
  normalizeAccountCode,
  mapPersonDoc,
  isYes,
  parseLocaleNumber,
  parseInventoryRow,
} from "./importLegacy.js";
import { rucDesdeCedula } from "./ruc.js";

test("parseCsv: separa por ; respetando comillas y comillas escapadas", () => {
  const { header, rows } = parseCsv('A;B;C\r\n1;"x;""y""";z\r\n\r\n2; b ;\n');
  assert.deepEqual(header, ["A", "B", "C"]);
  assert.deepEqual(rows, [
    ["1", 'x;"y"', "z"],
    ["2", "b", ""],
  ]);
});

test("splitExternalId: quita el id del sistema anterior", () => {
  assert.deepEqual(splitExternalId("Tokyo - 8238"), { name: "Tokyo", externalId: "8238" });
  assert.deepEqual(splitExternalId(" Electrodomesticos - 16286"), { name: "Electrodomesticos", externalId: "16286" });
  assert.deepEqual(splitExternalId("-"), { name: "", externalId: null });
  assert.deepEqual(splitExternalId(""), { name: "", externalId: null });
});

test("categoryName: quita el prefijo numerico y el id, en ambos formatos de origen", () => {
  assert.deepEqual(categoryName("  - Visicooler - 10156"), { name: "Visicooler", externalId: "10156" });
  assert.deepEqual(categoryName("  7 - Estufa - 10801"), { name: "Estufa", externalId: "10801" });
  assert.deepEqual(categoryName(" Heladera - 10151"), { name: "Heladera", externalId: "10151" });
  assert.deepEqual(categoryName("24 Neumatico - 10924"), { name: "Neumatico", externalId: "10924" });
  assert.deepEqual(categoryName("46 OFERTAS - 13081"), { name: "OFERTAS", externalId: "13081" });
});

test("normalizeAccountCode: une el 2do y 3er segmento como el plan de cuentas del ERP", () => {
  assert.equal(normalizeAccountCode(" 1-0-1-04-01-01-00 - MERCADERIAS - Nivel: 5 - 42437"), "1-01-04-01-01-00");
  assert.equal(normalizeAccountCode("4-9-9-01-01-01-00 - DEVOLUCION"), "4-99-01-01-01-00");
  assert.equal(normalizeAccountCode("8-0-2-00-00-00-00"), "8-02-00-00-00-00");
  assert.equal(normalizeAccountCode(""), null);
});

test("mapPersonDoc: cedula sola -> CI con RUC calculado", () => {
  assert.deepEqual(mapPersonDoc("2858238", ""), { tipoDoc: "CI", nroDoc: "2858238", ruc: rucDesdeCedula("2858238") });
});

test("mapPersonDoc: RUC igual a la cedula sin DV -> se calcula el DV", () => {
  assert.deepEqual(mapPersonDoc("5045922", "5045922"), { tipoDoc: "CI", nroDoc: "5045922", ruc: rucDesdeCedula("5045922") });
});

test("mapPersonDoc: RUC completo se conserva tal cual", () => {
  assert.deepEqual(mapPersonDoc("5838612", "5838612-2"), { tipoDoc: "CI", nroDoc: "5838612", ruc: "5838612-2" });
});

test("mapPersonDoc: cedula escrita con DV -> nroDoc sin DV, RUC con el DV escrito", () => {
  assert.deepEqual(mapPersonDoc("3707688-4", ""), { tipoDoc: "CI", nroDoc: "3707688", ruc: "3707688-4" });
});

test("mapPersonDoc: solo RUC (empresa) -> tipo RUC", () => {
  assert.deepEqual(mapPersonDoc("", "80083522-0"), { tipoDoc: "RUC", nroDoc: "80083522", ruc: "80083522-0" });
  assert.deepEqual(mapPersonDoc("", "80055123"), { tipoDoc: "RUC", nroDoc: "80055123", ruc: rucDesdeCedula("80055123") });
});

test("mapPersonDoc: documento no numerico -> OTRO sin RUC calculado", () => {
  assert.deepEqual(mapPersonDoc("M545336", ""), { tipoDoc: "OTRO", nroDoc: "M545336", ruc: null });
  assert.deepEqual(mapPersonDoc("2446414A", "2446414-5"), { tipoDoc: "OTRO", nroDoc: "2446414A", ruc: "2446414-5" });
});

test("mapPersonDoc: sin cedula ni RUC -> null", () => {
  assert.equal(mapPersonDoc("", ""), null);
});

test("isYes: Si/No del sistema anterior", () => {
  assert.equal(isYes("Si"), true);
  assert.equal(isYes(" si "), true);
  assert.equal(isYes("No"), false);
  assert.equal(isYes(""), false);
});

test("parseLocaleNumber: lee numeros con . de miles y , decimal", () => {
  assert.equal(parseLocaleNumber("367.115,65"), 367115.65);
  assert.equal(parseLocaleNumber("1.107.423,50"), 1107423.5);
  assert.equal(parseLocaleNumber("0,89"), 0.89);
  assert.equal(parseLocaleNumber("251"), 251);
  assert.equal(parseLocaleNumber(""), null);
  assert.equal(parseLocaleNumber("abc"), null);
});

test("parseInventoryRow: saca el Cod. Alfa del articulo, con y sin Cod. Fabrica", () => {
  assert.deepEqual(parseInventoryRow(["ALMOHADA GENERICA COMPACTADA - Cod. Alfa AlMO2 - Cod 824", "251", "0,89"]), {
    codigo: "AlMO2",
    existencia: 251,
    costo: 0.89,
  });
  assert.deepEqual(
    parseInventoryRow([
      "Aire Acondicionado Tokyo 12000 BTU - Extense (Condensador) - Cod. Alfa AATK12C - Cod. Fabrica AATOCAE122-112CHR1 - Cod 51",
      "155",
      "797.971,63",
    ]),
    { codigo: "AATK12C", existencia: 155, costo: 797971.63 }
  );
});

test("parseInventoryRow: devuelve null si la fila no tiene el formato esperado", () => {
  assert.equal(parseInventoryRow(["Articulo sin codigo", "1", "10,00"]), null);
  assert.equal(parseInventoryRow(["X - Cod. Alfa A1 - Cod 1", "uno", "10,00"]), null);
  assert.equal(parseInventoryRow(["X - Cod. Alfa A1 - Cod 1", "1", "-5,00"]), null);
});
