'use client';

import { useEffect, useRef } from 'react';
import type TomSelectType from 'tom-select';
import 'tom-select/dist/css/tom-select.css';

export interface SelectOption {
  value: string;
  label: string;
  group?: string;
}

/**
 * Select accesible con Tom Select (nunca <select> sin estilo ni dropdowns caseros).
 * Mantiene el <select name> nativo sincronizado, asi funciona dentro de <form> / FormData.
 * Sin JS (o antes de hidratar) queda el <select> nativo usable.
 */
export function Select({
  id,
  name,
  label,
  options,
  value,
  onChange,
  searchable = false,
  maxOptions = 200,
  error,
}: {
  id: string;
  name: string;
  label: string;
  options: SelectOption[];
  value: string;
  onChange?: (value: string) => void;
  searchable?: boolean;
  /** Cuantas opciones pinta el desplegable a la vez (las demas se encuentran buscando). */
  maxOptions?: number;
  error?: string;
}) {
  const selectRef = useRef<HTMLSelectElement>(null);
  const tsRef = useRef<TomSelectType | null>(null);
  const onChangeRef = useRef(onChange);
  const valueRef = useRef(value);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    const el = selectRef.current;
    if (!el) return;
    let cancelled = false;
    void import('tom-select').then(({ default: TomSelect }) => {
      if (cancelled || !selectRef.current) return;
      tsRef.current = new TomSelect(el, {
        controlInput: searchable ? undefined : null,
        allowEmptyOption: false,
        maxOptions,
        render: {
          no_results: () => '<div class="no-results">Sin resultados</div>',
        },
        onChange: (v: string | string[]) => onChangeRef.current?.(Array.isArray(v) ? (v[0] ?? '') : v),
      });
      // Si el valor cambio mientras se cargaba Tom Select (p. ej. una sugerencia calculada tras montar), se aplica ahora.
      if (tsRef.current.getValue() !== valueRef.current) tsRef.current.setValue(valueRef.current, true);
    });
    return () => {
      cancelled = true;
      tsRef.current?.destroy();
      tsRef.current = null;
    };
    // Tom Select se inicializa una sola vez por montaje; las opciones se sincronizan abajo.
  }, [searchable, maxOptions]);

  useEffect(() => {
    const ts = tsRef.current;
    if (ts && ts.getValue() !== value) ts.setValue(value, true);
  }, [value]);

  const groups = Array.from(new Set(options.map((o) => o.group).filter((g): g is string => Boolean(g))));
  const ungrouped = options.filter((o) => !o.group);
  const errorId = `${id}-error`;

  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <select
        ref={selectRef}
        id={id}
        name={name}
        className="input"
        defaultValue={value}
        onChange={(e) => onChange?.(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      >
        {ungrouped.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {groups.map((g) => (
          <optgroup key={g} label={g}>
            {options
              .filter((o) => o.group === g)
              .map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
      {error ? (
        <p id={errorId} className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
