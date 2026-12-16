import { z } from 'zod';
import { isValidIsoDate } from './dates';
import { parsePctInput } from './finance';
import { DEFAULT_TIME_ZONE, isSupportedCurrency, isValidTimeZone } from './currency';
import { makeMoneyFormat, type MoneyParser } from './money';
import { isReservedName } from './profile';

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
 * `money` = formato de la pareja para el locale de quien escribe (1500): decide el separador decimal y el simbolo
 * aceptado. Cliente y servidor usan el mismo (MoneyProvider / getMoneyFormat), asi validan igual.
 */
export const moneyField = (opts: { positive: boolean; emptyAsZero?: boolean }, money: MoneyParser) =>
  z.string({ error: 'Escribe un monto' }).transform((value, ctx) => {
    if (opts.emptyAsZero && value.trim() === '') return 0;
    const parsed = money.parse(value);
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

/**
 * Nombre de un miembro. «Pareja» (el nombre provisional de quien se une) no se admite en NINGUN formulario
 * (crear pareja, perfil obligatorio y edicion en Presupuesto): espejo del guard de BD. auditoria-03 L-1.
 */
export const displayNameField = z
  .string({ error: 'Escribe tu nombre' })
  .trim()
  .min(1, { error: 'Escribe tu nombre (es obligatorio)' })
  .max(60, { error: 'Tu nombre: máximo 60 caracteres' })
  .refine((v) => !isReservedName(v), { error: 'Escribe tu nombre real: «Pareja» no está permitido' });

/** 1500: moneda de la pareja (ISO-4217 de 2 decimales, sin las excluidas). Obligatoria: la persona siempre confirma. */
export const currencyField = z
  .string({ error: 'Elige la moneda' })
  .trim()
  .min(1, { error: 'Elige la moneda (es obligatoria)' })
  .refine(isSupportedCurrency, { error: 'Elige una moneda de la lista' });

/**
 * 1500: zona horaria IANA de la pareja. Ya NO la elige la persona: el formulario manda la del dispositivo (campo
 * oculto) y, si falta o viene vacia, se usa la de Santo Domingo. Un valor presente pero invalido sigue rechazandose.
 */
export const timeZoneField = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : DEFAULT_TIME_ZONE))
  .refine(isValidTimeZone, { error: 'No pudimos detectar tu zona horaria' });

/**
 * Crear pareja. `locale` = el de quien escribe (Accept-Language): el ingreso se interpreta con su separador decimal y
 * el simbolo de la moneda ELEGIDA en el mismo formulario (por eso se parsea despues de validar la moneda).
 */
export const createCoupleSchema = (locale: string) =>
  z
    .object({
      coupleName: z
        .string({ error: 'Escribe el nombre de la pareja' })
        .trim()
        .min(1, { error: 'Escribe el nombre de la pareja (es obligatorio)' })
        .max(80, { error: 'Nombre de la pareja: máximo 80 caracteres' }),
      displayName: displayNameField,
      currency: currencyField,
      timeZone: timeZoneField,
      income: z.string().optional(),
    })
    .transform((v, ctx) => {
      const parsed = moneyField({ positive: false, emptyAsZero: true }, makeMoneyFormat(v.currency, locale)).safeParse(
        v.income ?? '',
      );
      if (!parsed.success) {
        for (const issue of parsed.error.issues) ctx.addIssue({ code: 'custom', message: issue.message, path: ['income'] });
        return z.NEVER;
      }
      return { ...v, income: parsed.data };
    });

/** Alfabeto y longitud EXACTOS de create_invitation (migracion 0400): 32 simbolos, sin 0/O/1/I. */
export const INVITATION_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const INVITATION_CODE_LENGTH = 10;

/** Codigo de invitacion: 10 simbolos del alfabeto de create_invitation (se aceptan guiones/espacios). */
export const invitationCodeField = z
  .string({ error: 'Escribe el código' })
  .transform((v) => v.toUpperCase().replace(/[^A-Z0-9]/g, ''))
  .pipe(
    z
      .string()
      .length(INVITATION_CODE_LENGTH, { error: 'El código tiene 10 caracteres' })
      .regex(new RegExp(`^[${INVITATION_ALPHABET}]+$`), { error: 'El código tiene caracteres no válidos' }),
  );

/** Unirse: solo el código. Nombre e ingreso se piden después en /onboarding/perfil (paso obligatorio). */
export const joinCoupleSchema = z.object({
  code: invitationCodeField,
});

/**
 * Perfil obligatorio de quien se une. Sin valores por defecto: el ingreso NO puede quedar vacío
 * (0 sí es válido, con confirmación en el cliente). El nombre no puede ser «Pareja» (espejo del trigger 0900).
 * user_id/couple_id NO están aquí: salen de la sesión.
 */
export const profileSchema = (money: MoneyParser) =>
  z.object({
    displayName: displayNameField,
    income: moneyField({ positive: false }, money),
  });

export const uuidField = z.uuid({ error: 'Identificador no válido' });

export const frequencyField = z.enum(['mensual', 'anual'], { error: 'Elige mensual o anual' });

export const updateIncomeSchema = (money: MoneyParser) =>
  z.object({
    displayName: displayNameField,
    income: moneyField({ positive: false, emptyAsZero: true }, money),
  });

/** Casilla/interruptor de un formulario: llega "on"/"true" si esta activo y no llega nada si no (FormData). */
export const checkboxField = z
  .string()
  .optional()
  .transform((v) => v === 'on' || v === 'true');

export const categorySchema = (money: MoneyParser) =>
  z.object({
    name: trimmed(1, 60, 'El nombre'),
    /** 1300: categoria de gasto compartido (valor vigente, NO historico). */
    isShared: checkboxField,
    // 0 es valido: la plantilla nace en cero y la persona la completa. Vacio = 0.
    planned: moneyField({ positive: false, emptyAsZero: true }, money),
    frequency: frequencyField,
  });

/**
 * Edicion: `isSharedPrev` = el valor de is_shared con que se ABRIO el formulario (campo oculto). La accion solo escribe
 * is_shared si la persona lo cambio (isShared !== isSharedPrev): editar el nombre o el plan con una pantalla vieja no debe
 * desmarcar/marcar en silencio una categoria que tu pareja cambio mientras tanto (is_shared reescribe el balance de TODOS
 * los meses). Ausente (cliente viejo) = false: solo se escribe si llega marcada.
 */
export const updateCategorySchema = (money: MoneyParser) =>
  categorySchema(money).extend({ id: uuidField, isSharedPrev: checkboxField });
export const createCategorySchema = (money: MoneyParser) => categorySchema(money).extend({ groupId: uuidField });

/* ------------------------------------------------------------------ Ajustes de ingreso */

export const INCOME_ADJUSTMENT_KINDS = ['sumar', 'restar', 'reemplazar'] as const;
export type IncomeAdjustmentKind = (typeof INCOME_ADJUSTMENT_KINDS)[number];

export const INCOME_LABEL_MAX = 80;
export const INCOME_NOTE_MAX = 500;

/** Mes = primer dia (YYYY-MM-01), igual que ck_income_adjustments_month_first. */
export const monthFirstField = z
  .string({ error: 'Elige el mes' })
  .refine(isValidIsoDate, { error: 'El mes no es válido' })
  .refine((v) => v.endsWith('-01'), { error: 'El mes debe ser el primer día del mes' })
  .refine((v) => v >= '2000-01-01' && v <= '2100-12-01', { error: 'El mes está fuera de rango' });

/**
 * Ajuste de ingreso de UN mes. member_id NO esta aqui: sale de la sesion en el servidor.
 * amount >= 0 (el signo lo da 'kind'), maximo 2 decimales (moneyField / MoneyFormat.parse).
 */
export const incomeAdjustmentSchema = (money: MoneyParser) =>
  z.object({
    month: monthFirstField,
    kind: z.enum(INCOME_ADJUSTMENT_KINDS, { error: 'Elige sumar, restar o reemplazar' }),
    amount: moneyField({ positive: false }, money),
    label: z
      .string({ error: 'Escribe un nombre para el ajuste' })
      .trim()
      .min(1, { error: 'Escribe un nombre para el ajuste' })
      .max(INCOME_LABEL_MAX, { error: `El nombre: máximo ${INCOME_LABEL_MAX} caracteres` }),
    note: z
      .string()
      .trim()
      .max(INCOME_NOTE_MAX, { error: `La nota: máximo ${INCOME_NOTE_MAX} caracteres` })
      .optional()
      .transform((v) => (v ? v : null)),
  });

export const updateIncomeAdjustmentSchema = (money: MoneyParser) =>
  incomeAdjustmentSchema(money).extend({ id: uuidField });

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
 * Gasto. `today` = fecha de hoy en la zona de la PAREJA calculada en el SERVIDOR (no se acepta fecha futura).
 * Monto: > 0, maximo 2 decimales (moneyField / MoneyFormat.parse). categoryId y paidBy se validan
 * ademas contra la pareja de la sesion en la Server Action (y por FK compuesta + RLS en BD).
 */
export const expenseSchema = (today: string, money: MoneyParser) =>
  z.object({
    amount: moneyField({ positive: true }, money),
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

export const updateExpenseSchema = (today: string, money: MoneyParser) =>
  expenseSchema(today, money).extend({ id: uuidField });

/* ------------------------------------------------------------------ Metas de ahorro (2000) */

const isoDateField = (message: string) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || isValidIsoDate(v), { error: message });

/** Meta: nombre, monto objetivo > 0, fecha limite opcional (hoy o futura) y aporte mensual planeado (0 = sin plan). */
export const goalSchema = (today: string, money: MoneyParser) =>
  z.object({
    name: z
      .string({ error: 'Escribe el nombre de la meta' })
      .trim()
      .min(1, { error: 'Escribe el nombre de la meta' })
      .max(80, { error: 'El nombre: máximo 80 caracteres' }),
    target: moneyField({ positive: true }, money),
    targetDate: isoDateField('La fecha no es válida').refine((v) => v === null || v >= today, {
      error: 'La fecha límite no puede ser pasada',
    }),
    monthly: moneyField({ positive: false, emptyAsZero: true }, money),
  });

export const updateGoalSchema = (today: string, money: MoneyParser) =>
  goalSchema(today, money).extend({ id: uuidField, isPaused: z.boolean() });

/** Aporte a una meta: monto > 0 y fecha real, no futura. */
export const contributionSchema = (today: string, money: MoneyParser) =>
  z.object({
    goalId: uuidField,
    amount: moneyField({ positive: true }, money),
    contributedOn: z
      .string({ error: 'Elige la fecha' })
      .refine(isValidIsoDate, { error: 'La fecha no es válida' })
      .refine((v) => v >= EXPENSE_MIN_DATE, { error: 'La fecha es demasiado antigua' })
      .refine((v) => v <= today, { error: 'La fecha no puede ser futura' }),
    note: z
      .string()
      .trim()
      .max(200, { error: 'La nota: máximo 200 caracteres' })
      .optional()
      .transform((v) => (v ? v : null)),
  });

/* ------------------------------------------------------------------ Gastos fijos (1900) */

/** Plantilla de un gasto fijo mensual. El mes de inicio NO viene del cliente: lo calcula el servidor. */
export const recurringSchema = (money: MoneyParser) =>
  z.object({
    amount: moneyField({ positive: true }, money),
    categoryId: z.uuid({ error: 'Elige una categoría' }),
    paidBy: z.uuid({ error: 'Elige quién paga' }),
    dayOfMonth: z.coerce
      .number({ error: 'Elige el día del mes' })
      .int({ error: 'El día debe ser un número entero' })
      .min(1, { error: 'El día va de 1 a 31' })
      .max(31, { error: 'El día va de 1 a 31' }),
    note: z
      .string()
      .trim()
      .max(500, { error: 'La nota: máximo 500 caracteres' })
      .optional()
      .transform((v) => (v ? v : null)),
  });

export const updateRecurringSchema = (money: MoneyParser) =>
  recurringSchema(money).extend({ id: uuidField, isActive: z.boolean() });

/* ------------------------------------------------------------------ Fondo comun y reparto (1300) */

/**
 * Ajuste de la pareja: aporte % (0..100, hasta 2 decimales; centesimas enteras) y modo de reparto. Sin couple_id ni
 * mes: la identidad sale de la sesion y la BD calcula el mes con la zona de la pareja (couples.time_zone, 1500).
 */
export const financeSettingsSchema = z.object({
  contributionPct: z.string({ error: 'Escribe un porcentaje' }).transform((value, ctx) => {
    const parsed = parsePctInput(value);
    if (!parsed.ok) {
      ctx.addIssue({ code: 'custom', message: parsed.error });
      return z.NEVER;
    }
    return parsed.hundredths;
  }),
  // Mismos valores que SPLIT_MODES y que el CHECK de la BD.
  splitMode: z.enum(['off', '50_50', 'proporcional'], { error: 'Elige cómo repartir' }),
  /**
   * Valores con que se ABRIO el formulario (opcionales). La accion solo envia un campo si la persona lo cambio respecto
   * de estos: con una pantalla vieja no se revierte en silencio lo que tu pareja cambio mientras tanto. Un valor previo
   * ausente o invalido se ignora (se compara solo con lo vigente).
   */
  prevContributionPct: z
    .string()
    .optional()
    .transform((value) => {
      if (value === undefined) return undefined;
      const parsed = parsePctInput(value);
      return parsed.ok ? parsed.hundredths : undefined;
    }),
  prevSplitMode: z.enum(['off', '50_50', 'proporcional']).optional().catch(undefined),
});

/** Marcar/desmarcar UNA categoria como compartida. */
export const setCategorySharedSchema = z.object({ id: uuidField, isShared: z.boolean({ error: 'Valor no válido' }) });

/** Marcar/desmarcar TODAS las categorias activas de un grupo. */
export const setGroupSharedSchema = z.object({ groupId: uuidField, isShared: z.boolean({ error: 'Valor no válido' }) });
