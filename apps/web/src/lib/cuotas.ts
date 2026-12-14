// Calculo de vencimientos de cuotas sobre fechas yyyy-mm-dd (fecha local, sin TZ).

// Suma n meses a una fecha. Si el dia no existe en el mes destino (31/01 + 1 mes),
// usa el ultimo dia de ese mes (28/02) en vez de pasarse al mes siguiente.
export function addMonthsStr(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const target = new Date(y, m - 1 + n, 1);
  const ultimoDia = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const yy = target.getFullYear();
  const mm = String(target.getMonth() + 1).padStart(2, "0");
  const dd = String(Math.min(d, ultimoDia)).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

// Vencimientos de n cuotas: la primera en `primerVencimiento` y cada una un mes despues
// (siempre contando desde la primera, para que un fin de mes no se vaya corriendo).
export function cronogramaVencimientos(primerVencimiento: string, n: number): string[] {
  if (!primerVencimiento || n < 1) return [];
  return Array.from({ length: n }, (_, i) => addMonthsStr(primerVencimiento, i));
}
