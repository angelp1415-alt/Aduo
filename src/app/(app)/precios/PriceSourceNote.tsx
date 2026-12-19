import { Info } from 'lucide-react';

/** Fuente y advertencia de los precios de referencia. Siempre visible en las pantallas de precios. */
export function PriceSourceNote() {
  return (
    <p className="flex items-start gap-2 text-[13px] font-semibold text-muted">
      <Info size={16} className="mt-0.5 flex-none" aria-hidden="true" />
      <span>
        Precios de referencia publicados por SIDIP (Pro Consumidor). Pueden cambiar en la tienda; confirma el precio al comprar.
      </span>
    </p>
  );
}
