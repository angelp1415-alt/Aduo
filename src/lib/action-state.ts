/** Estado estandar devuelto por Server Actions usadas con useActionState. */
export interface ActionState<K extends string = string> {
  ok?: boolean;
  error?: string;
  message?: string;
  fieldErrors?: Partial<Record<K, string>>;
  /** Valores a re-pintar en el form tras un error (nunca contraseñas). */
  values?: Partial<Record<K, string>>;
}

export const initialActionState: ActionState = {};
