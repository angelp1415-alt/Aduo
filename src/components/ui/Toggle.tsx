/**
 * Interruptor accesible: <input type="checkbox" role="switch"> real (teclado, lector de pantalla, FormData) con
 * pista visual propia. Zona tactil >= 44 px (toda la fila es la etiqueta). Envia "on" en FormData cuando esta activo.
 */
export function Toggle({
  id,
  name,
  label,
  hint,
  checked,
  defaultChecked,
  onChange,
  disabled,
}: {
  id: string;
  name?: string;
  label: string;
  hint?: React.ReactNode;
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <label
      htmlFor={id}
      className="flex min-h-[52px] cursor-pointer items-start gap-3 rounded-md border-2 border-border-strong px-3.5 py-2.5 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
    >
      <input
        id={id}
        name={name}
        type="checkbox"
        role="switch"
        className="peer sr-only"
        checked={checked}
        defaultChecked={defaultChecked}
        disabled={disabled}
        aria-describedby={hintId}
        onChange={onChange ? (e) => onChange(e.target.checked) : undefined}
      />
      <span
        aria-hidden="true"
        className="relative mt-0.5 h-7 w-12 flex-none rounded-full border-2 border-border-strong bg-surface-2 transition-colors peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-checked:[&>span]:translate-x-5 peer-checked:[&>span]:bg-accent-on"
      >
        <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-muted transition-transform duration-200 motion-reduce:transition-none" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold">{label}</span>
        {hint ? (
          <span id={hintId} className="mt-0.5 block text-[13px] font-semibold text-muted">
            {hint}
          </span>
        ) : null}
      </span>
    </label>
  );
}
