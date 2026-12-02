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

export type Database = {
  __InternalSupabase: { PostgrestVersion: '12' };
  public: {
    Tables: {
      couples: {
        Row: {
          id: string;
          name: string;
          currency: string;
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
        };
        Insert: never;
        Update: { display_name?: string; monthly_income?: number };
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
          sort_order?: number;
        };
        Update: {
          group_id?: string;
          name?: string;
          planned_amount?: number;
          frequency?: FrequencyDb;
          is_active?: boolean;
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
      goals: {
        Row: {
          id: string;
          couple_id: string;
          name: string;
          target_total: number;
          monthly_contribution: number;
          accumulated: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          couple_id: string;
          name: string;
          target_total: number;
          monthly_contribution?: number;
          accumulated?: number;
        };
        Update: {
          name?: string;
          target_total?: number;
          monthly_contribution?: number;
          accumulated?: number;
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
    };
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
          pct_used: number | null;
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
        Args: { p_name?: string; p_display_name?: string; p_monthly_income?: number };
        Returns: string;
      };
      create_invitation: {
        Args: { p_ttl_hours?: number };
        Returns: { code: string; expires_at: string }[];
      };
      accept_invitation: {
        Args: { p_code: string };
        // NULL = codigo invalido/usado/expirado (migracion 0600: el fallo se registra, no lanza).
        Returns: string | null;
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};

type PublicSchema = Database['public'];
export type Tables<T extends keyof PublicSchema['Tables']> = PublicSchema['Tables'][T]['Row'];
export type Views<T extends keyof PublicSchema['Views']> = PublicSchema['Views'][T]['Row'];
