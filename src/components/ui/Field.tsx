import { CircleAlert } from 'lucide-react';

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id' | 'name'>;

/** Input con label visible, error enlazado (aria-describedby/aria-invalid) y pista opcional. */
export function Field({
  id,
  name,
  label,
  error,
  hint,
  ...input
}: InputProps & { id: string; name: string; label: string; error?: string; hint?: React.ReactNode }) {
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        name={name}
        className="input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...input}
      />
      {hint ? (
        <p id={hintId} className="mt-1.5 text-[13px] font-semibold text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="field-error">
          <CircleAlert size={16} aria-hidden="true" />
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Error general de formulario (role=alert para que se anuncie). */
export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div className="form-error" role="alert">
      <CircleAlert size={20} className="mt-0.5 flex-none text-danger" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
