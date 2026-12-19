/**
 * Tipos del esquema public, escritos A MANO a partir de supabase/migrations/*.sql
 * (no hay proyecto Supabase aun). Cuando exista, regenerar con:
 *   npx supabase gen types typescript --project-id <id> --schema public > src/lib/supabase/database.types.ts
 * numeric(12,2) llega por PostgREST como number; usar toCents() de lib/money.
 * Insert/Update reflejan los GRANT de columna de 0300 (lo no listado no es escribible).
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type GroupKindDb = 'fijo' | 'variable' | 'hijo';
export type FrequencyDb = 'mensual' | 'anual';
/** 1300: modo de reparto de los gastos compartidos. */
export type SplitModeDb = 'off' | '50_50' | 'proporcional';
export type IncomeAdjustmentKindDb = 'sumar' | 'restar' | 'reemplazar';

export type Database = {
  __InternalSupabase: { PostgrestVersion: '12' };
  public: {
    Tables: {
      couples: {
        Row: {
          id: string;
          name: string;
          /** ISO-4217 de 2 decimales. Inmutable tras crear la pareja (1500: currency_immutable). */
          currency: string;
          /** 1500: zona IANA de la pareja (default 'America/Santo_Domingo'). Inmutable en v1. */
          time_zone: string;
          created_by: string;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: { name?: string };
        Relationships: [];
      };
      couple_members: {
        Row: {
          couple_id: string;
          user_id: string;
          display_name: string;
          monthly_income: number;
          joined_at: string;
          updated_at: string;
          /** 0900: false hasta que el miembro completa su perfil; solo puede pasar de false a true. */
          profile_completed: boolean;
          /** 1100: NULL = miembro activo; con fecha = salio de la pareja (la fila NO se borra). Los clientes no lo escriben. */
          left_at: string | null;
        };
        Insert: never;
        // left_at NO es escribible por clientes: solo lo cambian las RPC leave_couple / accept_invitation.
        Update: { display_name?: string; monthly_income?: number; profile_completed?: boolean };
        Relationships: [
          {
            foreignKeyName: 'couple_members_couple_id_fkey';
            columns: ['couple_id'];
            isOneToOne: false;
            referencedRelation: 'couples';
            referencedColumns: ['id'];
          },
        ];
      };
      budget_groups: {
        Row: {
          id: string;
          couple_id: string;
          name: string;
          kind: GroupKindDb;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          name: string;
          kind: GroupKindDb;
          sort_order?: number;
        };
        Update: { name?: string; kind?: GroupKindDb; sort_order?: number };
        Relationships: [];
      };
      categories: {
        Row: {
          id: string;
          couple_id: string;
          group_id: string;
          name: string;
          planned_amount: number;
          frequency: FrequencyDb;
          monthly_amount: number;
          is_active: boolean;
          /** 1300: gasto compartido. Valor vigente, NO historico (cambia el calculo de todos los meses). */
          is_shared: boolean;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          group_id: string;
          name: string;
          planned_amount?: number;
          frequency?: FrequencyDb;
          is_active?: boolean;
          is_shared?: boolean;
          sort_order?: number;
        };
        Update: {
          group_id?: string;
          name?: string;
          planned_amount?: number;
          frequency?: FrequencyDb;
          is_active?: boolean;
          /** 1300: UPDATE permitido a authenticated (grant por columna + politica categories_update). */
          is_shared?: boolean;
          sort_order?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'fk_categories_group';
            columns: ['couple_id', 'group_id'];
            isOneToOne: false;
            referencedRelation: 'budget_groups';
            referencedColumns: ['couple_id', 'id'];
          },
        ];
      };
      expenses: {
        Row: {
          id: string;
          couple_id: string;
          category_id: string;
          paid_by: string;
          amount: number;
          spent_on: string;
          note: string | null;
          /** 1700: RNC del comercio y e-NCF de la factura escaneada (ambos o ninguno; inmutables). */
          merchant_rnc: string | null;
          invoice_ncf: string | null;
          created_by: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          category_id: string;
          paid_by: string;
          amount: number;
          spent_on?: string;
          note?: string | null;
          merchant_rnc?: string | null;
          invoice_ncf?: string | null;
          created_by?: string;
        };
        Update: {
          category_id?: string;
          paid_by?: string;
          amount?: number;
          spent_on?: string;
          note?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'fk_expenses_category';
            columns: ['couple_id', 'category_id'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['couple_id', 'id'];
          },
        ];
      };
      /** 1900: plantilla de un gasto fijo. start_month/couple_id son inmutables para clientes. */
      recurring_expenses: {
        Row: {
          id: string;
          couple_id: string;
          category_id: string;
          paid_by: string;
          amount: number;
          day_of_month: number;
          note: string | null;
          start_month: string;
          is_active: boolean;
          created_by: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          category_id: string;
          paid_by: string;
          amount: number;
          day_of_month: number;
          note?: string | null;
          start_month: string;
          is_active?: boolean;
          created_by?: string;
        };
        Update: {
          category_id?: string;
          paid_by?: string;
          amount?: number;
          day_of_month?: number;
          note?: string | null;
          is_active?: boolean;
        };
        Relationships: [];
      };
      recurring_occurrences: {
        Row: {
          recurring_id: string;
          couple_id: string;
          due_month: string;
          status: 'confirmed' | 'skipped';
          expense_id: string | null;
          resolved_by: string;
          resolved_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      goals: {
        Row: {
          id: string;
          couple_id: string;
          name: string;
          target_total: number;
          monthly_contribution: number;
          /** 2000: SIN USO. El ahorro es la suma de goal_contributions. */
          accumulated: number;
          target_date: string | null;
          is_paused: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          name: string;
          target_total: number;
          monthly_contribution?: number;
          target_date?: string | null;
          is_paused?: boolean;
        };
        Update: {
          name?: string;
          target_total?: number;
          monthly_contribution?: number;
          target_date?: string | null;
          is_paused?: boolean;
        };
        Relationships: [];
      };
      /** 2100: dispositivos con avisos push. Solo lectura/borrado propio; el alta es por RPC save_push_subscription. */
      push_subscriptions: {
        Row: {
          id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          user_agent: string | null;
          created_at: string;
          last_seen_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      notification_prefs: {
        Row: {
          user_id: string;
          on_expense: boolean;
          on_recurring: boolean;
          on_goal: boolean;
          show_amounts: boolean;
          min_amount: number;
          updated_at: string;
        };
        Insert: {
          user_id?: string;
          on_expense?: boolean;
          on_recurring?: boolean;
          on_goal?: boolean;
          show_amounts?: boolean;
          min_amount?: number;
        };
        Update: {
          on_expense?: boolean;
          on_recurring?: boolean;
          on_goal?: boolean;
          show_amounts?: boolean;
          min_amount?: number;
        };
        Relationships: [];
      };
      /** 2000: aportes a una meta (goal_id, couple_id y contributed_by inmutables para clientes). */
      goal_contributions: {
        Row: {
          id: string;
          couple_id: string;
          goal_id: string;
          amount: number;
          contributed_on: string;
          note: string | null;
          contributed_by: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          goal_id: string;
          amount: number;
          contributed_on: string;
          note?: string | null;
          contributed_by?: string;
        };
        Update: {
          amount?: number;
          contributed_on?: string;
          note?: string | null;
        };
        Relationships: [];
      };
      monthly_snapshots: {
        Row: {
          id: string;
          couple_id: string;
          month: string;
          total_income: number;
          total_planned: number;
          total_spent: number;
          surplus: number;
          details: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          month: string;
          total_income?: number;
          total_planned?: number;
          total_spent?: number;
          surplus?: number;
          details?: Json;
        };
        Update: {
          total_income?: number;
          total_planned?: number;
          total_spent?: number;
          surplus?: number;
          details?: Json;
        };
        Relationships: [];
      };
      income_adjustments: {
        // 0700. member_id = couple_members.user_id (FK compuesta con couple_id). RLS: cada miembro escribe solo lo suyo.
        Row: {
          id: string;
          couple_id: string;
          member_id: string;
          month: string;
          kind: IncomeAdjustmentKindDb;
          amount: number;
          label: string;
          note: string | null;
          created_by: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          member_id: string;
          month: string;
          kind: IncomeAdjustmentKindDb;
          amount: number;
          label: string;
          note?: string | null;
          created_by?: string;
        };
        // GRANT UPDATE (month, kind, amount, label, note): couple_id, member_id y created_by son inmutables.
        Update: {
          month?: string;
          kind?: IncomeAdjustmentKindDb;
          amount?: number;
          label?: string;
          note?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'fk_income_adjustments_member';
            columns: ['couple_id', 'member_id'];
            isOneToOne: false;
            referencedRelation: 'couple_members';
            referencedColumns: ['couple_id', 'user_id'];
          },
        ];
      };
      /** 1300: una fila por mes (append). Solo SELECT para clientes; se escribe con la RPC set_finance_settings. */
      couple_finance_settings: {
        Row: {
          couple_id: string;
          /** Primer dia del mes (YYYY-MM-01). */
          effective_from: string;
          /** numeric(5,2) 0..100 (PostgREST lo entrega como number). */
          contribution_pct: number;
          split_mode: SplitModeDb;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      invitations: {
        // code_hash NO es legible (GRANT de columnas en 0300).
        Row: {
          id: string;
          couple_id: string;
          created_by: string;
          created_at: string;
          expires_at: string;
          used_at: string | null;
          used_by: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      price_stores: {
        Row: { id: number; name: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      price_products: {
        Row: { id: number; name: string; category: string; search_text: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      price_observations: {
        Row: { product_id: number; store_id: number; observed_on: string; price_cents: number };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      price_averages: {
        Row: { product_id: number; observed_on: string; price_cents: number };
        Insert: never;
        Update: never;
        Relationships: [];
      };    };
    Views: {
      v_monthly_group_totals: {
        Row: {
          couple_id: string;
          month: string;
          group_id: string;
          group_name: string;
          kind: GroupKindDb;
          planned: number;
          spent: number;
          remaining: number;
          // NULL cuando planned = 0 (sin plan): la app lo muestra como "sin plan", nunca como 0%.
          pct_used: number | null;
        };
        Relationships: [];
      };
      v_member_monthly_income: {
        // 0700. replace_amount NULL = sin 'reemplazar' ese mes. effective_income = max(0, (replace ?? base) + added - subtracted).
        Row: {
          couple_id: string;
          month: string;
          member_id: string;
          display_name: string;
          base_income: number;
          replace_amount: number | null;
          added: number;
          subtracted: number;
          effective_income: number;
        };
        Relationships: [];
      };
      /** 1300: gastos de categorias compartidas por mes y pagador. Mes sin gastos compartidos = sin fila. */
      v_monthly_shared_paid: {
        Row: {
          couple_id: string;
          /** YYYY-MM-01 */
          month: string;
          paid_by: string;
          shared_total: number;
        };
        Relationships: [];
      };
      v_monthly_totals: {
        Row: {
          couple_id: string;
          month: string;
          total_income: number;
          total_planned: number;
          total_spent: number;
          surplus_planned: number;
          surplus_real: number;
        };
        Relationships: [];
      };
    };
    Functions: {
      create_couple: {
        /**
         * 1500: p_currency (ISO-4217 de 2 decimales) y p_time_zone (IANA) tienen default en la BD (DOP y
         * America/Santo_Domingo), pero la app SIEMPRE los manda explicitos. Errores: invalid_currency, invalid_time_zone.
         */
        Args: {
          p_name?: string;
          p_display_name?: string;
          p_monthly_income?: number;
          p_currency?: string;
          p_time_zone?: string;
        };
        Returns: string;
      };
      create_invitation: {
        Args: { p_ttl_hours?: number };
        Returns: { code: string; expires_at: string }[];
      };
      /** 2200: borra todos los datos del espacio de quien lo pide y lo deja como nuevo. Solo si esta SOLO (not_alone si no). */
      reset_my_space: {
        Args: Record<string, never>;
        Returns: undefined;
      };
      /** 2100: alta/actualizacion de un dispositivo push (si el navegador era de otra cuenta, pasa a la actual). */
      save_push_subscription: {
        Args: { p_endpoint: string; p_p256dh: string; p_auth: string; p_user_agent?: string | null };
        Returns: undefined;
      };
      /** 2100: dispositivos de MI pareja activa (nunca los propios) que aceptan ese evento y monto. */
      partner_push_targets: {
        Args: { p_event: 'expense' | 'recurring' | 'goal'; p_amount?: number };
        Returns: { endpoint: string; p256dh: string; auth: string; show_amounts: boolean }[];
      };
      prune_push_subscription: {
        Args: { p_endpoint: string };
        Returns: undefined;
      };
      /** 1900: confirma un vencimiento (crea el gasto y lo marca resuelto en una transaccion). Errores: recurring_not_found, invalid_month, invalid_amount, 23505 (ya resuelto). */
      confirm_recurring: {
        Args: { p_recurring_id: string; p_due_month: string; p_spent_on: string; p_amount?: number | null };
        Returns: string;
      };
      skip_recurring: {
        Args: { p_recurring_id: string; p_due_month: string };
        Returns: undefined;
      };
      /** 2300: busca productos de referencia por nombre (sin tildes); vacio si la consulta es muy corta. */
      price_search: {
        Args: { p_query: string };
        Returns: {
          product_id: number;
          name: string;
          category: string;
          store_count: number;
          min_cents: number | null;
          max_cents: number | null;
          cheapest_store: string | null;
          observed_on: string | null;
        }[];
      };
      /** 1800: datos publicos del comercio (DGII) por RNC; vacio si no se conoce o no hay pareja activa. */
      merchant_lookup: {
        Args: { p_rnc: string };
        Returns: { label: string; activity: string }[];
      };
      accept_invitation: {
        Args: { p_code: string };
        // NULL = codigo invalido/usado/expirado (migracion 0600: el fallo se registra, no lanza).
        Returns: string | null;
      };
      /** 1100: sin parametros (identidad = auth.uid()). Errores: not_authenticated, not_in_couple. */
      leave_couple: {
        Args: Record<string, never>;
        Returns: undefined;
      };
      /**
       * 1300: fija el aporte % y/o el modo de reparto DESDE EL MES ACTUAL (la BD calcula el mes). Identidad = auth.uid().
       * NULL/ausente conserva el valor vigente de ese campo. Errores: not_authenticated, not_in_couple, profile_incomplete,
       * invalid_contribution_pct, invalid_split_mode, nothing_to_change.
       */
      set_finance_settings: {
        Args: { p_contribution_pct?: number | null; p_split_mode?: SplitModeDb | null };
        Returns: undefined;
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};

type PublicSchema = Database['public'];
export type Tables<T extends keyof PublicSchema['Tables']> = PublicSchema['Tables'][T]['Row'];
export type Views<T extends keyof PublicSchema['Views']> = PublicSchema['Views'][T]['Row'];
