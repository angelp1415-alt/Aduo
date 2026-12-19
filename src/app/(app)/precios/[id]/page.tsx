import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft, Info, TrendingDown, TrendingUp, Minus } from 'lucide-react';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { shortDate, todayIn } from '@/lib/dates';
import { formatDop, freshnessLabel, isStale, rankStores, savings, sparkline, storeNote, trendOf, trendText } from '@/lib/prices';
import { requireMembership } from '@/lib/session';
import { PriceSourceNote } from '../PriceSourceNote';

export const metadata: Metadata = { title: 'Precio del producto' };

/** Detalle de un producto: precio actual en cada supermercado (del mas barato al mas caro) y como se movio el promedio. */
export default async function PriceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: rawId } = await params;
  if (!/^\d{1,9}$/.test(rawId)) notFound();
  const id = Number(rawId);

  const { supabase, couple } = await requireMembership();
  const today = todayIn(couple.timeZone);

  const [productRes, obsRes, storesRes, avgRes] = await Promise.all([
    supabase.from('price_products').select('id, name, category').eq('id', id).maybeSingle(),
    supabase.from('price_observations').select('store_id, observed_on, price_cents').eq('product_id', id),
    supabase.from('price_stores').select('id, name'),
    supabase.from('price_averages').select('observed_on, price_cents').eq('product_id', id).order('observed_on'),
  ]);
  if (productRes.error || obsRes.error || storesRes.error || avgRes.error) throw new Error('No se pudo cargar el producto');
  const product = productRes.data;
  if (!product) notFound();

  const storeName = new Map(storesRes.data.map((s) => [s.id, s.name]));
  const ranked = rankStores(
    obsRes.data.map((o) => ({
      storeId: o.store_id,
      storeName: storeName.get(o.store_id) ?? 'Supermercado',
      observedOn: o.observed_on,
      priceCents: o.price_cents,
    })),
  );
  const cheapest = ranked[0];
  const priciest = ranked[ranked.length - 1];
  const save = savings(cheapest?.priceCents ?? null, priciest?.priceCents ?? null);
  const newest = ranked.reduce((acc, r) => (r.observedOn > acc ? r.observedOn : acc), '');

  const averages = avgRes.data.map((a) => ({ observedOn: a.observed_on, priceCents: a.price_cents }));
  const trend = trendOf(averages);
  const line = sparkline(averages);
  const TrendIcon = trend?.direction === 'up' ? TrendingUp : trend?.direction === 'down' ? TrendingDown : Minus;

  return (
    <>
      <PageHeader
        title={product.name}
        subtitle={product.category || undefined}
        actions={
          <Link href="/precios" className="icon-btn" aria-label="Volver a la búsqueda">
            <ChevronLeft size={24} aria-hidden="true" />
          </Link>
        }
      />
      <PageMain>
        {cheapest ? (
          <section className="rounded-lg bg-accent-soft px-4 py-5" aria-labelledby="h-barato">
            <h2 id="h-barato" className="text-[13px] font-semibold text-muted">
              Más barato ahora
            </h2>
            <p className="mt-1 text-3xl font-extrabold leading-none">{formatDop(cheapest.priceCents)}</p>
            <p className="mt-2 font-bold">
              {cheapest.storeName}
              {storeNote(cheapest.storeName) ? <span className="text-[13px] font-semibold text-muted"> · {storeNote(cheapest.storeName)}</span> : null}
            </p>
            {save.cents > 0 ? (
              <p className="mt-1 text-[15px] font-semibold">
                Ahorras {formatDop(save.cents)} ({save.pct}%) frente al más caro.
              </p>
            ) : null}
            {newest ? (
              <p className="mt-1 text-[13px] font-semibold text-muted">Dato {freshnessLabel(newest, today)}</p>
            ) : null}
          </section>
        ) : (
          <div className="card grid justify-items-center gap-2 py-8 text-center">
            <Info size={40} className="text-accent" aria-hidden="true" />
            <p className="font-bold">Este producto no tiene precios recientes.</p>
            <p className="text-muted">Prueba con otro producto parecido.</p>
          </div>
        )}

        {newest && isStale(newest, today) ? (
          <p className="form-error" role="note">
            <Info size={20} className="flex-none" aria-hidden="true" />
            <span>Estos precios tienen más de un mes. Pueden haber cambiado.</span>
          </p>
        ) : null}

        {ranked.length > 0 ? (
          <section className="grid gap-2" aria-labelledby="h-supers">
            <h2 id="h-supers">Por supermercado</h2>
            <ol className="card grid gap-0 divide-y divide-border p-0">
              {ranked.map((r) => (
                <li key={r.storeId} className="flex items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate">{r.storeName}</strong>
                    <span className="text-[13px] font-semibold text-muted">
                      {freshnessLabel(r.observedOn, today)}
                      {storeNote(r.storeName) ? ` · ${storeNote(r.storeName)}` : ''}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className={`num block ${r.isCheapest ? 'text-accent' : ''}`}>{formatDop(r.priceCents)}</span>
                    <span className="text-[13px] font-semibold text-muted">
                      {r.isCheapest ? 'Más barato' : `+ ${formatDop(r.extraCents)}`}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        {trend && line.length >= 2 ? (
          <section className="card grid gap-2" aria-labelledby="h-tendencia">
            <h2 id="h-tendencia">Precio promedio en el país</h2>
            <p className="flex items-center gap-2 font-bold">
              <TrendIcon size={20} className="text-accent" aria-hidden="true" />
              {trendText(trend, shortDate(trend.fromDate))}
            </p>
            <svg viewBox="0 0 100 32" className="h-16 w-full" role="img" aria-label={`Promedio de ${formatDop(trend.fromCents)} a ${formatDop(trend.toCents)}`} preserveAspectRatio="none">
              <polyline
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className="text-accent"
                points={line.map((p) => `${(p.x * 100).toFixed(1)},${(30 - p.y * 28).toFixed(1)}`).join(' ')}
              />
            </svg>
            <p className="flex justify-between text-[13px] font-semibold text-muted">
              <span>
                {shortDate(trend.fromDate)} · {formatDop(trend.fromCents)}
              </span>
              <span>
                {shortDate(trend.toDate)} · {formatDop(trend.toCents)}
              </span>
            </p>
          </section>
        ) : null}

        <PriceSourceNote />
      </PageMain>
    </>
  );
}
