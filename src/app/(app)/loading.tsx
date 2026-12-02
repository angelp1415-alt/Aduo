/** Skeleton mientras cargan las pantallas de (app) (docs/diseno/01-pantallas.md: carga = skeleton de heroe y 3 tarjetas). */
export default function Loading() {
  return (
    <div className="px-4 pt-6" role="status" aria-live="polite">
      <span className="sr-only">Cargando...</span>
      <div className="grid gap-3" aria-hidden="true">
        <div className="skeleton h-8 w-2/3" />
        <div className="skeleton h-40" />
        <div className="skeleton h-24" />
        <div className="skeleton h-24" />
        <div className="skeleton h-24" />
      </div>
    </div>
  );
}
