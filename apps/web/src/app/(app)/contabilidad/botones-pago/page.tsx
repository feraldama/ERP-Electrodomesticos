"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowLeftRight, Banknote, ChevronRight, CreditCard, FileText } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { ChartAccount } from "@/lib/types";
import { Select } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";

// Programa con botones / cuadros de pago (lista inicial).
type ProgramaBotones = { programa: string; nombre: string; ruta: string | null; botones: number; asignados: number };
// Boton de pago de un programa con su cuenta propia y la que se usa si no tiene.
type Boton = {
  medio: string;
  accountId: number | null;
  codigo: string | null;
  nombre: string | null;
  porDefecto: { codigo: string; nombre: string } | null;
};
type DetallePrograma = { programa: string; nombre: string; botones: Boton[] };

const MEDIO: Record<string, { label: string; icon: typeof Banknote }> = {
  EFECTIVO: { label: "Efectivo", icon: Banknote },
  TARJETA_DEBITO: { label: "Tarjeta debito", icon: CreditCard },
  TARJETA_CREDITO: { label: "Tarjeta credito", icon: CreditCard },
  TRANSFERENCIA: { label: "Transferencia", icon: ArrowLeftRight },
  CHEQUE: { label: "Cheque", icon: FileText },
};

export default function BotonesPagoPage() {
  const { companyId } = useAuth();
  const [programa, setPrograma] = useState<string | null>(null);

  return (
    <div className="max-w-4xl">
      <div className="mb-5">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-semibold text-foreground">Botones y cuadros de pago</h1>
          <span className="font-mono text-xs font-semibold text-slate-400">CONM013</span>
        </div>
        <p className="text-sm text-slate-500">
          Asigna una cuenta contable a cada boton de pago de los programas que cobran o pagan. Un boton
          sin cuenta propia usa la cuenta general del medio (Configuracion de cuentas) y, si tampoco
          tiene, Caja.
        </p>
      </div>
      {programa ? (
        <DetalleBotones key={`${companyId}-${programa}`} programa={programa} onVolver={() => setPrograma(null)} />
      ) : (
        <ListaProgramas key={companyId} onAbrir={setPrograma} />
      )}
    </div>
  );
}

function ListaProgramas({ onAbrir }: { onAbrir: (programa: string) => void }) {
  const [programas, setProgramas] = useState<ProgramaBotones[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<ProgramaBotones[]>("/contabilidad/botones-pago")
      .then(setProgramas)
      .catch(() => setProgramas([]))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="text-slate-400">Cargando...</p>;

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
      {programas.map((p) => (
        <button
          key={p.programa}
          type="button"
          onClick={() => onAbrir(p.programa)}
          className="flex w-full items-center gap-3 border-b border-border px-4 py-3 text-left last:border-0 hover:bg-muted/60"
        >
          <span className="w-20 font-mono text-xs font-semibold text-slate-400">{p.programa}</span>
          <span className="flex-1 font-medium text-foreground">{p.nombre}</span>
          <span className="text-xs text-slate-500">
            {p.asignados} de {p.botones} botones con cuenta propia
          </span>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </button>
      ))}
    </div>
  );
}

function DetalleBotones({ programa, onVolver }: { programa: string; onVolver: () => void }) {
  const { notify } = useToast();
  const [detalle, setDetalle] = useState<DetallePrograma | null>(null);
  const [cuentas, setCuentas] = useState<ChartAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api<DetallePrograma>(`/contabilidad/botones-pago/${programa}`),
      api<ChartAccount[]>("/contabilidad/plan-cuentas"),
    ])
      .then(([det, cts]) => {
        setDetalle(det);
        setCuentas(cts.filter((c) => c.imputable && c.activo));
      })
      .catch((err) => {
        setDetalle(null);
        notify("error", err instanceof Error ? err.message : "Error al cargar");
      })
      .finally(() => setLoading(false));
  }, [programa, notify]);

  useEffect(() => {
    load();
  }, [load]);

  async function asignar(medio: string, accountId: number | null) {
    setSaving(medio);
    try {
      const r = await api<{ aviso?: string }>(`/contabilidad/botones-pago/${programa}`, {
        method: "PUT",
        body: JSON.stringify({ medio, accountId }),
      });
      const cta = cuentas.find((c) => c.id === accountId) ?? null;
      setDetalle((prev) =>
        prev && {
          ...prev,
          botones: prev.botones.map((b) =>
            b.medio === medio ? { ...b, accountId, codigo: cta?.codigo ?? null, nombre: cta?.nombre ?? null } : b
          ),
        }
      );
      // La cuenta quedo guardada; el aviso indica que fallo el reproceso de pendientes.
      if (r?.aviso) notify("error", r.aviso);
      else notify("success", accountId ? "Cuenta asignada" : "Cuenta quitada");
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Error al guardar");
    } finally {
      setSaving(null);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={onVolver}
        className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Volver a la lista de programas
      </button>
      {loading ? (
        <p className="text-slate-400">Cargando...</p>
      ) : !detalle ? null : (
        <>
          <h2 className="mb-3 text-base font-semibold text-foreground">
            {detalle.nombre} <span className="font-mono text-xs text-slate-400">{detalle.programa}</span>
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {detalle.botones.map((b) => {
              const m = MEDIO[b.medio] ?? { label: b.medio, icon: Banknote };
              const Icon = m.icon;
              return (
                <div key={b.medio} className="rounded-xl border border-border bg-white p-4 shadow-sm">
                  <div className="mb-3 flex items-center gap-2">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted">
                      <Icon className="h-5 w-5 text-slate-600" />
                    </span>
                    <span className="font-medium text-foreground">{m.label}</span>
                  </div>
                  <Select
                    value={b.accountId ?? ""}
                    disabled={saving === b.medio}
                    onChange={(e) => asignar(b.medio, e.target.value ? Number(e.target.value) : null)}
                  >
                    <option value="">- Usar la cuenta general -</option>
                    {cuentas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.codigo} - {c.nombre}
                      </option>
                    ))}
                  </Select>
                  {!b.accountId && (
                    <p className="mt-2 text-xs text-slate-500">
                      {b.porDefecto
                        ? `Se usa: ${b.porDefecto.codigo} - ${b.porDefecto.nombre}`
                        : "Sin cuenta general ni Caja configuradas: el asiento quedara pendiente."}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
