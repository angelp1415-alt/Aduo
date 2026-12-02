import { z } from 'zod';
import { isValidIsoDate } from './dates';
import { parseMoney } from './money';

/**
 * Esquemas compartidos cliente/servidor. El servidor SIEMPRE revalida (Server Actions),
 * el cliente solo los usa para mostrar errores inline antes de enviar.
 * Limites alineados con los CHECK de supabase/migrations/..._0200_core_tables.sql.
 */

const trimmed = (min: number, max: number, label: string) =>
  z
    .string({ error: `${label} es obligatorio` })
    .trim()
    .min(min, { error: min === 1 ? `Escribe ${label.toLowerCase()}` : `${label}: mínimo ${min} caracteres` })
    .max(max, { error: `${label}: máximo ${max} caracteres` });

/**
 * Monto en texto -> centavos. `positive` exige > 0 (categorias), si no admite 0 (ingresos).
 * `emptyAsZero`: campo vacio = 0 (ingreso opcional en onboarding).
 */
export const moneyField = (opts: { positive: boolean; emptyAsZero?: boolean }) =>
  z.string({ error: 'Escribe un monto' }).transform((value, ctx) => {
    if (opts.emptyAsZero && value.trim() === '') return 0;
    const parsed = parseMoney(value);
    if (!parsed.ok) {
      ctx.addIssue({ code: 'custom', message: parsed.error });
      return z.NEVER;
    }
    if (opts.positive && parsed.cents <= 0) {
      ctx.addIssue({ code: 'custom', message: 'Ingresa un monto mayor a 0' });
      return z.NEVER;
    }
    return parsed.cents;
  });

export const emailField = z
  .string({ error: 'Escribe tu correo' })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Escribe un correo válido' }).max(254));

export const loginSchema = z.object({
  email: emailField,
  password: z.string({ error: 'Escribe tu contraseña' }).min(1, { error: 'Escribe tu contraseña' }).max(72),
});

export const signupSchema = z
  .object({
    email: emailField,
    password: z
      .string({ error: 'Escribe una contraseña' })
      .min(8, { error: 'Usa al menos 8 caracteres' })
      .max(72, { error: 'Máximo 72 caracteres' }),
    confirm: z.string({ error: 'Repite la contraseña' }),
  })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], error: 'Las contraseñas no coinciden' });

export const displayNameField = trimmed(1, 60, 'Tu nombre');

export const createCoupleSchema = z.object({
  coupleName: trimmed(1, 80, 'Nombre de la pareja'),
  displayName: displayNameField,
  income: moneyField({ positive: false, emptyAsZero: true }),
});

/** Codigo de invitacion: 10 simbolos del alfabeto de create_invitation (se aceptan guiones/espacios). */
export const invitationCodeField = z
  .string({ error: 'Escribe el código' })
  .transform((v) => v.toUpperCase().replace(/[^A-Z0-9]/g, ''))
  .pipe(
    z
      .string()
      .length(10, { error: 'El código tiene 10 caracteres' })
      .regex(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]+$/, { error: 'El código tiene caracteres no válidos' }),
  );

export const joinCoupleSchema = z.object({
  code: invitationCodeField,
  displayName: displayNameField,
  income: moneyField({ positive: false, emptyAsZero: true }),
});

export const uuidField = z.uuid({ error: 'Identificador no válido' });

export const frequencyField = z.enum(['mensual', 'anual'], { error: 'Elige mensual o anual' });

export const updateIncomeSchema = z.object({
  displayName: displayNameField,
  income: moneyField({ positive: false, emptyAsZero: true }),
});

export const categorySchema = z.object({
  name: trimmed(1, 60, 'El nombre'),
  planned: moneyField({ positive: true }),
  frequency: frequencyField,
});

export const updateCategorySchema = categorySchema.extend({ id: uuidField });
export const createCategorySchema = categorySchema.extend({ groupId: uuidField });

/** Errores por campo listos para pintar en el formulario. */
export type FieldErrors<K extends string = string> = Partial<Record<K, string>>;

export function fieldErrors<K extends string>(error: z.ZodError): FieldErrors<K> {
  const out: FieldErrors<K> = {};
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === 'string' && !(key in out)) out[key as K] = issue.message;
  }
  return out;
}

/** FormData -> objeto plano de strings (los File se ignoran). */
export function formToObject(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

/* ------------------------------------------------------------------ Gastos */

export const EXPENSE_MIN_DATE = '2000-01-01';

/**
 * Gasto. `today` = fecha de hoy en RD calculada en el SERVIDOR (no se acepta fecha futura).
 * Monto: > 0, maximo 2 decimales (moneyField/parseMoney). categoryId y paidBy se validan
 * ademas contra la pareja de la sesion en la Server Action (y por FK compuesta + RLS en BD).
 */
export const expenseSchema = (today: string) =>
  z.object({
    amount: moneyField({ positive: true }),
    categoryId: z.uuid({ error: 'Elige una categoría' }),
    paidBy: z.uuid({ error: 'Elige quién pagó' }),
    spentOn: z
      .string({ error: 'Elige la fecha' })
      .refine(isValidIsoDate, { error: 'La fecha no es válida' })
      .refine((v) => v >= EXPENSE_MIN_DATE, { error: 'La fecha es demasiado antigua' })
      .refine((v) => v <= today, { error: 'La fecha no puede ser futura' }),
    note: z
      .string()
      .trim()
      .max(500, { error: 'La nota: máximo 500 caracteres' })
      .optional()
      .transform((v) => (v ? v : null)),
  });

export const updateExpenseSchema = (today: string) => expenseSchema(today).extend({ id: uuidField });
