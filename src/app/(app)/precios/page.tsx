import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Info, Search, Tag } from 'lucide-react';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { todayIn } from '@/lib/dates';
import {
  cleanQuery,
  formatDop,
  freshnessLabel,
  MAX_QUERY_LENGTH,
  QUICK_SEARCHES,
  savings,
  storeNote,
} from '@/lib/prices';
import { requireMembership } from '@/lib/session';
import { PriceSourceNote } from './PriceSourceNote';

export const metadata: Metadata = { title: 'Comparar precios' };

/** Comparador de precios (2300): busca un producto y mira en que supermercado sale mas barato. Solo lectura. */
export default async function PricesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { supabase, couple } = await requireMembership();
  const params = await searchParams;
  const raw = typeof params.q === 'string' ? params.q : '';
  const q = cleanQuery(raw);
  const today = todayIn(couple.timeZone);

  let results: {
    product_id: number;
    name: string;
    category: string;
    store_count: number;
    min_cents: number | null;
    max_cents: number | null;
    cheapest_store: string | null;
    observed_on: string | null;
  }[] = [];
  if (q) {
    const { data, error } = await supabase.rpc('price_search', { p_query: q });
    if (error) throw new Error('No se pudo buscar el producto');
    results = data;
  }

  return (
    <>
      <PageHeader
        title="Comparar precios"
        actions={
          <Link href="/" className="icon-btn" aria-label="Volver al inicio">
            <ChevronLeft size={24} aria-hidden="true" />
          </Link>
        }
      />
      <PageMain>
        <form action="/precios" method="get" role="search" className="grid gap-2">
          <label className="label" htmlFor="precios-q">
            ¿Qué producto quieres comparar?
          </label>
          <div className="flex gap-2">
            <input
              id="precios-q"
              name="q"
              type="search"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              maxLength={MAX_QUERY_LENGTH}
              defaultValue={q}
              placeholder="Arroz, pollo, leche, aceite…"
              className="input min-w-0 flex-1"
            />
            <button type="submit" className="btn btn-primary w-auto flex-none" aria-label="Buscar">
              <Search size={22} aria-hidden="true" />
            </button>
          </div>
        </form>

        {q === '' ? (
          <>
            {raw.trim() !== '' ? (
              <p className="text-[13px] font-semibold text-muted">Escribe al menos 2 letras para buscar.</p>
            ) : null}
            <section className="grid gap-2" aria-labelledby="h-rapidas">
              <h2 id="h-rapidas">Lo que más se compra</h2>
              <ul className="flex flex-wrap gap-2">
                {QUICK_SEARCHES.map((term) => (
                  <li key={term}>
                    <Link href={`/precios?q=${encodeURIComponent(term)}`} className="chip no-underline">
                      {term}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
            <div className="card flex items-start gap-3">
              <Tag size={24} className="mt-0.5 flex-none text-accent" aria-hidden="true" />
              <p className="text-[15px]">
                Compara en qué supermercado sale más barato cada producto de la canasta básica y ahorra en tu compra del mes.
              </p>
            </div>
          </>
        ) : results.length === 0 ? (
          <div className="card grid justify-items-center gap-2 py-8 text-center">
            <Search size={40} className="text-accent" aria-hidden="true" />
            <p className="font-bold">No encontramos «{q}».</p>
            <p className="text-muted">Prueba con otra palabra, por ejemplo «arroz» o «pollo». Solo tenemos productos de la canasta básica.</p>
          </div>
        ) : (
          <section className="grid gap-3" aria-labelledby="h-resultados">
            <h2 id="h-resultados">
              {results.length} {results.length === 1 ? 'producto' : 'productos'}
            </h2>
            <ul className="grid gap-3">
              {results.map((r) => {
                const save = savings(r.min_cents, r.max_cents);
                return (
                  <li key={r.product_id}>
                    <Link href={`/precios/${r.product_id}`} className="card flex items-center gap-3 text-ink no-underline">
                      <span className="min-w-0 flex-1">
                        <strong className="block">{r.name}</strong>
                        {r.min_cents != null && r.cheapest_store ? (
                          <>
                            <span className="block text-[15px]">
                              <span className="num text-accent">{formatDop(r.min_cents)}</span> en {r.cheapest_store}
                              {storeNote(r.cheapest_store) ? <span className="text-[13px] font-semibold text-muted"> · {storeNote(r.cheapest_store)}</span> : null}
                            </span>
                            <span className="block text-[13px] font-semibold text-muted">
                              {r.store_count} {r.store_count === 1 ? 'supermercado' : 'supermercados'}
                              {save.cents > 0 ? ` · ahorras hasta ${formatDop(save.cents)} (${save.pct}%)` : ''}
                              {r.observed_on ? ` · ${freshnessLabel(r.observed_on, today)}` : ''}
                            </span>
                          </>
                        ) : (
                          <span className="block text-[13px] font-semibold text-muted">Sin precios recientes</span>
                        )}
                      </span>
                      <ChevronRight size={20} className="flex-none text-muted" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {couple.currency !== 'DOP' ? (
          <p className="flex items-start gap-2 text-[13px] font-semibold text-muted">
            <Info size={16} className="mt-0.5 flex-none" aria-hidden="true" />
            Estos precios están en pesos dominicanos (RD$), aunque tu espacio use otra moneda.
          </p>
        ) : null}
        <PriceSourceNote />
      </PageMain>
    </>
  );
}
