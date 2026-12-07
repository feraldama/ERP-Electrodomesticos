import type { Response } from "express";
import { postPendingEvents, type OrigenContable } from "../services/accounting.js";

/**
 * Reintenta los asientos pendientes despues de cambiar una cuenta de la
 * configuracion. El cambio ya esta guardado: si el reproceso falla no se propaga el
 * error (el front mostraria "Error al guardar"); se devuelve un aviso para mostrar.
 */
export async function reprocesarPendientes(
  companyId: number,
  post: (companyId: number) => Promise<{ errores: string[] }> = postPendingEvents
): Promise<string | null> {
  try {
    await post(companyId);
    return null;
  } catch (err) {
    console.error("Reproceso de asientos pendientes fallido:", err);
    return "La cuenta se guardo, pero no se pudieron reprocesar los asientos pendientes. Reintenta desde Procesar eventos contables.";
  }
}

/** Header con el motivo cuando una operacion se guardo pero su asiento no se pudo generar. */
export const HEADER_CONTABILIDAD_ERROR = "X-Contabilidad-Error";

/**
 * Postea los asientos de los documentos que acaba de generar una operacion (ya
 * confirmada). Si alguno falla, la operacion igual responde OK pero informa el
 * motivo en el header X-Contabilidad-Error para que el front avise al usuario.
 */
export async function contabilizar(res: Response, companyId: number, origenes: OrigenContable[]): Promise<void> {
  const { errores } = await postPendingEvents(companyId, origenes);
  if (errores.length > 0) res.setHeader(HEADER_CONTABILIDAD_ERROR, encodeURIComponent(errores.join(" | ")));
}
