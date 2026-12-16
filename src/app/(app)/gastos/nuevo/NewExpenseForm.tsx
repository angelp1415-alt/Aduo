'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronLeft, CircleAlert, Keyboard, LoaderCircle, ScanLine, Sparkles, Users, X } from 'lucide-react';
import { InvoiceScanner } from '@/components/scan/InvoiceScanner';
import { usePersonal } from '@/components/personal/PersonalProvider';
import { useCoupleTimeZone, useMoney } from '@/components/money/MoneyProvider';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { Select } from '@/components/ui/Select';
import { Toggle } from '@/components/ui/Toggle';
import { addDays, shortDate, todayIn } from '@/lib/dates';
import { appAlert, appToast, appUndoToast } from '@/lib/dialogs';
import { displayAmount, fromLocaleTyping, pressKey, sanitizeAmount, toLocaleTyping, type KeypadKey } from '@/lib/keypad';
import { preselectedSuggestion, suggestCategories } from '@/lib/category-suggest';
import { parseAmount } from '@/lib/money';
import { EXPENSE_MIN_DATE } from '@/lib/validation';
import { createRecurringAction } from '../fijos/actions';
import {
  createExpenseAction,
  deleteExpenseAction,
  inspectInvoiceAction,
  type ExpenseActionResult,
  type ExpenseField,
} from '../actions';

export interface FormCategory {
  id: string;
  name: string;
  group: string;
}
export interface FormMember {
  userId: string;
  name: string;
  isMe: boolean;
}

type DateChoice = 'hoy' | 'ayer' | 'otra';
type Errors = Partial<Record<ExpenseField | 'form', string>>;

const KEYS: KeypadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
const VISIBLE_CHIPS = 7; // + "Mas" = rejilla de 8 (4 columnas)
const LAST_PAYER_KEY = 'pareja:last-payer';

function readLastPayer(members: FormMember[]): string | null {
  try {
    const stored = window.localStorage.getItem(LAST_PAYER_KEY);
    return stored && members.some((m) => m.userId === stored) ? stored : null;
  } catch {
    return null;
  }
}

function rememberPayer(userId: string) {
  try {
    window.localStorage.setItem(LAST_PAYER_KEY, userId);
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}

/** "Deshacer" del toast: borra el gasto recien creado. Corre aunque la pantalla ya se haya cerrado. */
async function showUndoToast(created: NonNullable<ExpenseActionResult['created']>, refresh: () => void) {
  const icon = created.status === 'over' ? 'danger' : created.status === 'warn' ? 'warning' : 'success';
  const undone = await appUndoToast(created.toast, icon);
  if (!undone) return;
  const result = await deleteExpenseAction(created.id);
  if (result.ok) {
    void appToast('Gasto deshecho');
    refresh();
  } else {
    await appAlert('No se pudo deshacer', result.error ?? 'Puedes borrarlo desde la lista de gastos.', 'danger');
  }
}

export function NewExpenseForm({
  categories,
  members,
  today,
  recentCategoryIds = [],
  invoicesEnabled = false,
}: {
  categories: FormCategory[];
  members: FormMember[];
  today: string;
  /** Categorias de los gastos recientes (mas nuevo primero): alimentan la sugerencia por habito. */
  recentCategoryIds?: string[];
  /** Escanear facturas DGII: solo parejas con pesos dominicanos. */
  invoicesEnabled?: boolean;
}) {
  const router = useRouter();
  const ids = useId();
  // El teclado guarda el monto en forma CANONICA ("1250.5", punto decimal); solo se muestra con los separadores del
  // locale y se envia al servidor en el formato del locale (money.input), que es lo que parsea la accion.
  const money = useMoney();
  const timeZone = useCoupleTimeZone();
  const personal = usePersonal();
  const decimal = money.decimalSeparator;
  const [amount, setAmount] = useState('');
  const [systemKeyboard, setSystemKeyboard] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  // Factura escaneada (1700) y sugerencia de categoria: la sugerencia solo decide mientras la persona no elija una.
  const [scanOpen, setScanOpen] = useState(false);
  const [invoice, setInvoice] = useState<{ text: string; ncf: string; rnc: string; merchant: string } | null>(null);
  const [merchantText, setMerchantText] = useState('');
  const [merchantCategoryId, setMerchantCategoryId] = useState<string | null>(null);
  const userPickedCategory = useRef(false);
  // 1900: "Repetir cada mes" crea un gasto fijo que empieza el mes SIGUIENTE (este primer gasto ya queda registrado).
  const [repeat, setRepeat] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [paidBy, setPaidBy] = useState(members.find((m) => m.isMe)?.userId ?? members[0]?.userId ?? '');
  const [dateChoice, setDateChoice] = useState<DateChoice>('hoy');
  const [customDate, setCustomDate] = useState(today);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // "Recuerda el ultimo" quien pago (por dispositivo).
  useEffect(() => {
    const last = readLastPayer(members);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura unica de localStorage tras hidratar (no se puede en el render del servidor)
    if (last) setPaidBy(last);
  }, [members]);

  // Teclado fisico: digitos, punto y Backspace escriben el monto sin tocar el teclado en pantalla.
  useEffect(() => {
    if (systemKeyboard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (/^[0-9]$/.test(e.key)) setAmount((a) => pressKey(a, e.key as KeypadKey));
      else if (e.key === '.' || e.key === decimal) setAmount((a) => pressKey(a, '.'));
      else if (e.key === 'Backspace') setAmount((a) => pressKey(a, 'del'));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [systemKeyboard, decimal]);

  const suggestions = useMemo(
    () => suggestCategories({ categories, merchantCategoryId, merchantText, note, recentCategoryIds }),
    [categories, merchantCategoryId, merchantText, note, recentCategoryIds],
  );
  const suggestedIds = useMemo(
    () => new Set(suggestions.filter((s) => s.confidence !== 'low').map((s) => s.categoryId)),
    [suggestions],
  );
  const ordered = useMemo(() => {
    const first = suggestions.map((s) => categories.find((c) => c.id === s.categoryId)).filter((c): c is FormCategory => !!c);
    return [...first, ...categories.filter((c) => !first.some((f) => f.id === c.id))];
  }, [categories, suggestions]);

  // Preselecciona la sugerencia de alta/media confianza mientras la persona no haya elegido categoria por si misma.
  const preselected = preselectedSuggestion(suggestions)?.categoryId ?? '';
  useEffect(() => {
    if (!userPickedCategory.current) setCategoryId(preselected);
  }, [preselected]);

  const visible = useMemo(() => {
    if (ordered.length <= VISIBLE_CHIPS + 1) return ordered;
    const top = ordered.slice(0, VISIBLE_CHIPS);
    const selected = ordered.find((c) => c.id === categoryId);
    if (selected && !top.some((c) => c.id === selected.id)) return [...top.slice(0, VISIBLE_CHIPS - 1), selected];
    return top;
  }, [ordered, categoryId]);
  const hasMore = categories.length > VISIBLE_CHIPS + 1;

  const parsed = parseAmount(amount === '' ? '' : amount.endsWith('.') ? amount.slice(0, -1) : amount, { decimal: '.' });
  const amountCents = parsed.ok ? parsed.cents : 0;
  const ready = amountCents > 0 && categoryId !== '' && !saving;

  const spentOn = (): string => {
    if (dateChoice === 'hoy') return todayIn(timeZone); // zona de la pareja, calculada en la app
    if (dateChoice === 'ayer') return addDays(todayIn(timeZone), -1);
    return customDate;
  };

  async function handleScan(text: string) {
    setScanOpen(false);
    let result: Awaited<ReturnType<typeof inspectInvoiceAction>>;
    try {
      result = await inspectInvoiceAction(text);
    } catch {
      result = { ok: false, error: 'No se pudo leer la factura. Revisa tu conexión e intenta de nuevo.' };
    }
    if (!result.ok) {
      await appAlert('No pudimos leer la factura', result.error, 'danger');
      return;
    }
    if (result.duplicate) {
      await appAlert('Factura ya registrada', `Ya anotaste esta factura el ${shortDate(result.duplicate.spentOn)}.`, 'warning');
      return;
    }
    const cents = result.amountCents;
    const canonical = (cents / 100).toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
    setAmount(canonical);
    if (result.date) {
      if (result.date === today) setDateChoice('hoy');
      else if (result.date === addDays(today, -1)) setDateChoice('ayer');
      else {
        setCustomDate(result.date);
        setDateChoice('otra');
      }
    }
    const merchantName = result.merchant?.label ?? '';
    setNote((n) => n || (merchantName ? `${merchantName} · Factura ${result.ncf}` : `Factura ${result.ncf} · RNC ${result.rnc}`));
    setInvoice({ text, ncf: result.ncf, rnc: result.rnc, merchant: merchantName });
    setMerchantText(result.merchant ? `${result.merchant.label} ${result.merchant.activity}` : '');
    setMerchantCategoryId(result.merchantCategoryId);
    setErrors((e) => ({ ...e, amount: undefined, form: undefined }));
  }

  async function save() {
    if (savingRef.current) return;
    const next: Errors = {};
    if (amountCents <= 0) next.amount = 'Escribe cuánto gastaste';
    if (!categoryId) next.categoryId = 'Elige una categoría';
    if (!paidBy) next.paidBy = 'Elige quién pagó';
    if (dateChoice === 'otra' && !customDate) next.spentOn = 'Elige la fecha';
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    savingRef.current = true;
    setSaving(true);
    let result: ExpenseActionResult;
    try {
      result = await createExpenseAction({
        amount: money.input(amountCents),
        categoryId,
        paidBy,
        spentOn: spentOn(),
        note,
        invoiceQr: invoice?.text,
      });
    } catch {
      result = { error: 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.' };
    }

    if (result.created) {
      rememberPayer(paidBy);
      if (repeat) {
        const spent = spentOn();
        try {
          const rec = await createRecurringAction({
            amount: money.input(amountCents),
            categoryId,
            paidBy,
            dayOfMonth: Number(spent.slice(8, 10)),
            note,
            startAfterSpentOn: spent,
          });
          if (!rec.ok) void appToast('Gasto guardado, pero no pudimos programar la repetición', 'warning');
        } catch {
          void appToast('Gasto guardado, pero no pudimos programar la repetición', 'warning');
        }
      }
      try {
        navigator.vibrate?.(20);
      } catch {
        /* solo Android; nunca es el unico aviso */
      }
      void showUndoToast(result.created, () => router.refresh());
      router.push('/');
      return; // la pantalla se cierra: no se actualiza estado
    }

    savingRef.current = false;
    setSaving(false);
    setErrors({ ...result.fieldErrors, form: result.error });
  }

  const amountErrorId = `${ids}-amount-error`;
  const categoryErrorId = `${ids}-cat-error`;
  const dateErrorId = `${ids}-date-error`;

  return (
    <div className="grid gap-3 pb-24">
      {errors.form ? (
        <div className="form-error" role="alert">
          <CircleAlert size={20} className="mt-0.5 flex-none text-danger" aria-hidden="true" />
          <span>{errors.form}</span>
        </div>
      ) : null}

      {invoicesEnabled ? (
        invoice ? (
          <div className="flex items-center gap-3 rounded-md bg-accent-soft px-3 py-2" role="status">
            <ScanLine size={22} className="flex-none text-accent" aria-hidden="true" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold">
              {invoice.merchant || `Factura ${invoice.ncf}`}
              <span className="block text-muted">
                {invoice.merchant ? `Factura ${invoice.ncf} · ` : ''}RNC {invoice.rnc}
              </span>
            </span>
            <button
              type="button"
              className="icon-btn"
              aria-label="Quitar la factura escaneada"
              onClick={() => {
                setInvoice(null);
                setMerchantCategoryId(null);
                setMerchantText('');
              }}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-secondary" onClick={() => setScanOpen(true)}>
            <ScanLine size={22} aria-hidden="true" />
            Escanear factura
          </button>
        )
      ) : null}
      {invoicesEnabled ? <InvoiceScanner open={scanOpen} onClose={() => setScanOpen(false)} onScan={(t) => void handleScan(t)} /> : null}

      <section aria-labelledby={`${ids}-l-monto`}>
        <div id={`${ids}-l-monto`} className="label m-0 text-center">
          Monto
        </div>
        {systemKeyboard ? (
          <div className="py-3">
            <label className="sr-only" htmlFor={`${ids}-monto`}>
              Monto ({money.symbol})
            </label>
            <input
              id={`${ids}-monto`}
              className="input text-center text-3xl"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={toLocaleTyping(amount, decimal)}
              onChange={(e) => setAmount(sanitizeAmount(fromLocaleTyping(e.target.value, decimal)))}
              aria-invalid={errors.amount ? true : undefined}
              aria-describedby={errors.amount ? amountErrorId : undefined}
              autoFocus
            />
          </div>
        ) : (
          <div className="amount" role="status" aria-labelledby={`${ids}-l-monto`}>
            <small aria-hidden="true">{money.symbol}</small>
            <span aria-label={money.ariaLabel(amountCents)} className={amount === '' ? 'text-muted' : undefined}>
              <span aria-hidden="true">{displayAmount(amount, decimal)}</span>
            </span>
          </div>
        )}
        {errors.amount ? (
          <p id={amountErrorId} className="field-error justify-center">
            <CircleAlert size={16} aria-hidden="true" />
            {errors.amount}
          </p>
        ) : null}

        {systemKeyboard ? null : (
          <div className="keys mt-1" role="group" aria-label="Teclado numérico">
            {KEYS.map((k) => (
              <button
                key={k}
                type="button"
                aria-label={k === 'del' ? 'Borrar último dígito' : k === '.' ? (decimal === ',' ? 'Coma decimal' : 'Punto decimal') : k}
                onClick={() => setAmount((a) => pressKey(a, k))}
              >
                {k === 'del' ? <ChevronLeft size={28} className="mx-auto" aria-hidden="true" /> : k === '.' ? decimal : k}
              </button>
            ))}
          </div>
        )}
        <div className="mt-1 flex justify-center">
          <button type="button" className="btn btn-ghost" onClick={() => setSystemKeyboard((v) => !v)}>
            <Keyboard size={20} aria-hidden="true" />
            {systemKeyboard ? 'Usar teclado numérico' : 'Usar teclado del teléfono'}
          </button>
        </div>
      </section>

      <section aria-labelledby={`${ids}-l-cat`}>
        <div className="flex items-baseline justify-between">
          <div id={`${ids}-l-cat`} className="label">
            Categoría
          </div>
          <span className="text-[13px] font-semibold text-muted">Más usadas primero</span>
        </div>
        <div className="cats" role="group" aria-labelledby={`${ids}-l-cat`} aria-describedby={errors.categoryId ? categoryErrorId : undefined}>
          {visible.map((c) => {
            const selected = c.id === categoryId;
            return (
              <button
                key={c.id}
                type="button"
                className="cat"
                aria-pressed={selected}
                onClick={() => {
                  userPickedCategory.current = true;
                  setCategoryId(c.id);
                  setErrors((e) => ({ ...e, categoryId: undefined }));
                }}
              >
                <CategoryIcon name={c.name} />
                <span>{c.name}</span>
                {suggestedIds.has(c.id) ? (
                  <span className="absolute left-1 top-1 inline-flex items-center gap-0.5 text-[10px] font-extrabold text-accent">
                    <Sparkles size={11} aria-hidden="true" />
                    Sugerida
                  </span>
                ) : null}
                {selected ? (
                  <span className="absolute right-1 top-1 grid h-4 w-4 place-items-center rounded-full bg-accent text-accent-on" aria-hidden="true">
                    <Check size={11} strokeWidth={4} />
                  </span>
                ) : null}
              </button>
            );
          })}
          {hasMore ? (
            <button type="button" className="cat" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)}>
              <CategoryIcon name="Más" />
              <span>Más</span>
            </button>
          ) : null}
        </div>
        {hasMore && moreOpen ? (
          <div className="mt-2">
            <Select
              id={`${ids}-mas`}
              name="categoryIdMore"
              label="Buscar categoría"
              searchable
              value={categoryId}
              options={ordered.map((c) => ({ value: c.id, label: c.name, group: c.group }))}
              onChange={(v) => {
                userPickedCategory.current = true;
                setCategoryId(v);
                setErrors((e) => ({ ...e, categoryId: undefined }));
              }}
            />
          </div>
        ) : null}
        {errors.categoryId ? (
          <p id={categoryErrorId} className="field-error">
            <CircleAlert size={16} aria-hidden="true" />
            {errors.categoryId}
          </p>
        ) : null}
      </section>

      <section className="card grid gap-4">
        {personal ? null : (
        <div>
          <div className="label" id={`${ids}-l-q`}>
            Quién pagó
          </div>
          <div className="seg" role="group" aria-labelledby={`${ids}-l-q`}>
            {members.map((m) => (
              <button key={m.userId} type="button" aria-pressed={paidBy === m.userId} onClick={() => setPaidBy(m.userId)}>
                <Users size={18} aria-hidden="true" />
                {m.name}
                {m.isMe ? <span className="sr-only"> (tú)</span> : null}
              </button>
            ))}
          </div>
          {errors.paidBy ? <p className="field-error">{errors.paidBy}</p> : null}
        </div>
        )}

        <div>
          <div className="label" id={`${ids}-l-f`}>
            Fecha
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`${ids}-l-f`}>
            {(
              [
                ['hoy', `Hoy`],
                ['ayer', 'Ayer'],
                ['otra', 'Otra fecha'],
              ] as const
            ).map(([key, label]) => (
              <button key={key} type="button" className="chip" aria-pressed={dateChoice === key} onClick={() => setDateChoice(key)}>
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[13px] font-semibold text-muted">
            {dateChoice === 'otra' ? null : `Se anota el ${shortDate(dateChoice === 'hoy' ? today : addDays(today, -1))}.`}
          </p>
          {dateChoice === 'otra' ? (
            <div className="mt-2">
              <label className="label" htmlFor={`${ids}-fecha`}>
                Elige el día
              </label>
              <input
                id={`${ids}-fecha`}
                type="date"
                className="input"
                min={EXPENSE_MIN_DATE}
                max={today}
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                aria-invalid={errors.spentOn ? true : undefined}
                aria-describedby={errors.spentOn ? dateErrorId : undefined}
              />
            </div>
          ) : null}
          {errors.spentOn ? (
            <p id={dateErrorId} className="field-error">
              <CircleAlert size={16} aria-hidden="true" />
              {errors.spentOn}
            </p>
          ) : null}
        </div>

        <div>
          <label className="label" htmlFor={`${ids}-nota`}>
            Nota (opcional)
          </label>
          <input
            id={`${ids}-nota`}
            className="input"
            type="text"
            maxLength={500}
            autoComplete="off"
            placeholder="Ej. supermercado"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          {errors.note ? <p className="field-error">{errors.note}</p> : null}
        </div>

        <Toggle
          id={`${ids}-repetir`}
          label="Repetir cada mes"
          hint="Para la renta, la luz o el colegio: te lo recordaremos para confirmarlo."
          checked={repeat}
          onChange={setRepeat}
        />
      </section>

      <div className="sticky-cta sticky-cta--above-nav">
        <button
          type="button"
          className="btn btn-primary"
          // aria-disabled (no disabled): al tocarlo sin datos se explican los errores en pantalla.
          aria-disabled={!ready}
          aria-busy={saving}
          onClick={() => void save()}
        >
          {saving ? (
            <>
              <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />
              Guardando...
            </>
          ) : (
            'Guardar gasto'
          )}
        </button>
      </div>
    </div>
  );
}
