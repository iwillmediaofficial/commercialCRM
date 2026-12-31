export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      access_pins: {
        Row: {
          created_at: string
          email: string | null
          expires_at: string
          full_name: string | null
          id: string
          issued_by: string | null
          phone: string | null
          pin_hash: string
          pin_hint: string
          purpose: Database["public"]["Enums"]["pin_purpose"]
          revoked_at: string | null
          role: Database["public"]["Enums"]["member_role"] | null
          target_user_id: string | null
          used_at: string | null
          used_by: string | null
          workspace_id: string | null
        }
        Insert: {
          created_at?: string
          email?: string | null
          expires_at?: string
          full_name?: string | null
          id?: string
          issued_by?: string | null
          phone?: string | null
          pin_hash: string
          pin_hint: string
          purpose?: Database["public"]["Enums"]["pin_purpose"]
          revoked_at?: string | null
          role?: Database["public"]["Enums"]["member_role"] | null
          target_user_id?: string | null
          used_at?: string | null
          used_by?: string | null
          workspace_id?: string | null
        }
        Update: {
          created_at?: string
          email?: string | null
          expires_at?: string
          full_name?: string | null
          id?: string
          issued_by?: string | null
          phone?: string | null
          pin_hash?: string
          pin_hint?: string
          purpose?: Database["public"]["Enums"]["pin_purpose"]
          revoked_at?: string | null
          role?: Database["public"]["Enums"]["member_role"] | null
          target_user_id?: string | null
          used_at?: string | null
          used_by?: string | null
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "access_pins_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      activity_logs: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          details: Json
          entity_id: string | null
          entity_type: string
          id: number
          summary: string | null
          workspace_id: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          entity_id?: string | null
          entity_type: string
          id?: never
          summary?: string | null
          workspace_id: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          entity_id?: string | null
          entity_type?: string
          id?: never
          summary?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_logs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_fund_adjustments: {
        Row: {
          amount: number
          client_id: string
          created_at: string
          id: string
          kind: string
          notes: string | null
          recorded_by: string | null
          updated_at: string
          workspace_id: string
          year_month: string
        }
        Insert: {
          amount: number
          client_id: string
          created_at?: string
          id?: string
          kind: string
          notes?: string | null
          recorded_by?: string | null
          updated_at?: string
          workspace_id: string
          year_month: string
        }
        Update: {
          amount?: number
          client_id?: string
          created_at?: string
          id?: string
          kind?: string
          notes?: string | null
          recorded_by?: string | null
          updated_at?: string
          workspace_id?: string
          year_month?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_fund_adjustments_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_fund_adjustments_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_fund_collections: {
        Row: {
          amount: number
          client_id: string
          created_at: string
          id: string
          method: Database["public"]["Enums"]["payment_mode"]
          notes: string | null
          received_on: string
          recorded_by: string | null
          reference_no: string | null
          updated_at: string
          workspace_id: string
        }
        Insert: {
          amount: number
          client_id: string
          created_at?: string
          id?: string
          method: Database["public"]["Enums"]["payment_mode"]
          notes?: string | null
          received_on?: string
          recorded_by?: string | null
          reference_no?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          amount?: number
          client_id?: string
          created_at?: string
          id?: string
          method?: Database["public"]["Enums"]["payment_mode"]
          notes?: string | null
          received_on?: string
          recorded_by?: string | null
          reference_no?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_fund_collections_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_fund_collections_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ad_campaigns: {
        Row: {
          id: string
          workspace_id: string
          name: string
          platform: string
          branch_id: string | null
          is_active: boolean
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          name: string
          platform?: string
          branch_id?: string | null
          is_active?: boolean
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          name?: string
          platform?: string
          branch_id?: string | null
          is_active?: boolean
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      ad_lead_routes: {
        Row: {
          id: string
          workspace_id: string
          origin_kind: string
          origin_id: string
          tab: string
          campaign_id: string | null
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          origin_kind: string
          origin_id: string
          tab?: string
          campaign_id?: string | null
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          origin_kind?: string
          origin_id?: string
          tab?: string
          campaign_id?: string | null
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      ad_lead_removed: {
        Row: {
          id: string
          workspace_id: string
          campaign_id: string
          lead_date: string
          stage: string
          lost_reason: string | null
          value: number | null
          removed_by: string | null
          removed_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          campaign_id: string
          lead_date: string
          stage: string
          lost_reason?: string | null
          value?: number | null
          removed_by?: string | null
          removed_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          campaign_id?: string
          lead_date?: string
          stage?: string
          lost_reason?: string | null
          value?: number | null
          removed_by?: string | null
          removed_at?: string
        }
        Relationships: []
      }
      ad_spend: {
        Row: {
          id: string
          workspace_id: string
          campaign_id: string
          start_date: string
          end_date: string
          amount: number
          gst: number
          entry_source: string
          import_id: string | null
          notes: string | null
          recorded_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          campaign_id: string
          start_date: string
          end_date: string
          amount: number
          gst?: number
          entry_source?: string
          import_id?: string | null
          notes?: string | null
          recorded_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          campaign_id?: string
          start_date?: string
          end_date?: string
          amount?: number
          gst?: number
          entry_source?: string
          import_id?: string | null
          notes?: string | null
          recorded_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      ad_spend_imports: {
        Row: {
          id: string
          workspace_id: string
          file_name: string
          rows_in_file: number
          added: number
          updated: number
          unchanged: number
          total_amount: number
          undone_at: string | null
          created_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          file_name: string
          rows_in_file?: number
          added?: number
          updated?: number
          unchanged?: number
          total_amount?: number
          undone_at?: string | null
          created_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          file_name?: string
          rows_in_file?: number
          added?: number
          updated?: number
          unchanged?: number
          total_amount?: number
          undone_at?: string | null
          created_by?: string | null
          created_at?: string
        }
        Relationships: []
      }
      ad_campaign_aliases: {
        Row: {
          workspace_id: string
          alias: string
          campaign_id: string
        }
        Insert: {
          workspace_id: string
          alias: string
          campaign_id: string
        }
        Update: {
          workspace_id?: string
          alias?: string
          campaign_id?: string
        }
        Relationships: []
      }
      ad_forecast_targets: {
        Row: {
          id: string
          workspace_id: string
          month: string
          campaign_id: string | null
          target_wins: number
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          month: string
          campaign_id?: string | null
          target_wins: number
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          month?: string
          campaign_id?: string | null
          target_wins?: number
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      ad_fund_uploads: {
        Row: {
          amount: number
          client_id: string
          created_at: string
          id: string
          notes: string | null
          payer_name: string | null
          payer_type: string
          platform: string
          recorded_by: string | null
          updated_at: string
          upload_date: string
          workspace_id: string
        }
        Insert: {
          amount: number
          client_id: string
          created_at?: string
          id?: string
          notes?: string | null
          payer_name?: string | null
          payer_type: string
          platform: string
          recorded_by?: string | null
          updated_at?: string
          upload_date?: string
          workspace_id: string
        }
        Update: {
          amount?: number
          client_id?: string
          created_at?: string
          id?: string
          notes?: string | null
          payer_name?: string | null
          payer_type?: string
          platform?: string
          recorded_by?: string | null
          updated_at?: string
          upload_date?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ad_fund_uploads_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ad_fund_uploads_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      support_sessions: {
        Row: {
          id: string
          admin_id: string
          workspace_id: string
          started_at: string
          expires_at: string
          ended_at: string | null
        }
        Insert: {
          id?: string
          admin_id: string
          workspace_id: string
          started_at?: string
          expires_at?: string
          ended_at?: string | null
        }
        Update: {
          id?: string
          admin_id?: string
          workspace_id?: string
          started_at?: string
          expires_at?: string
          ended_at?: string | null
        }
        Relationships: []
      }
      admin_audit_log: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          details: Json
          id: number
          workspace_id: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          id?: never
          workspace_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          details?: Json
          id?: never
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "admin_audit_log_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      app_errors: {
        Row: {
          app_version: string | null
          created_at: string
          id: number
          message: string
          source: string
          stack: string | null
          url: string | null
          user_agent: string | null
          user_id: string | null
          workspace_id: string | null
        }
        Insert: {
          app_version?: string | null
          created_at?: string
          id?: never
          message: string
          source?: string
          stack?: string | null
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
          workspace_id?: string | null
        }
        Update: {
          app_version?: string | null
          created_at?: string
          id?: never
          message?: string
          source?: string
          stack?: string | null
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "app_errors_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      company_records: {
        Row: {
          amount: number | null
          auto_renew: boolean
          category: string
          created_at: string
          created_by: string | null
          expiry_date: string | null
          held_by: string | null
          hosting_expiry: string | null
          id: string
          issue_date: string | null
          issued_by: string | null
          kind: string
          name: string
          notes: string | null
          reference: string | null
          reminder_user_id: string | null
          ssl_expiry: string | null
          status: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          amount?: number | null
          auto_renew?: boolean
          category?: string
          created_at?: string
          created_by?: string | null
          expiry_date?: string | null
          held_by?: string | null
          hosting_expiry?: string | null
          id?: string
          issue_date?: string | null
          issued_by?: string | null
          kind: string
          name: string
          notes?: string | null
          reference?: string | null
          reminder_user_id?: string | null
          ssl_expiry?: string | null
          status?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          amount?: number | null
          auto_renew?: boolean
          category?: string
          created_at?: string
          created_by?: string | null
          expiry_date?: string | null
          held_by?: string | null
          hosting_expiry?: string | null
          id?: string
          issue_date?: string | null
          issued_by?: string | null
          kind?: string
          name?: string
          notes?: string | null
          reference?: string | null
          reminder_user_id?: string | null
          ssl_expiry?: string | null
          status?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: []
      }
      company_record_renewals: {
        Row: {
          amount: number | null
          id: string
          new_expiry: string
          note: string | null
          old_expiry: string | null
          record_id: string
          renewed_at: string
          renewed_by: string | null
          workspace_id: string
        }
        Insert: {
          amount?: number | null
          id?: string
          new_expiry: string
          note?: string | null
          old_expiry?: string | null
          record_id: string
          renewed_at?: string
          renewed_by?: string | null
          workspace_id: string
        }
        Update: {
          amount?: number | null
          id?: string
          new_expiry?: string
          note?: string | null
          old_expiry?: string | null
          record_id?: string
          renewed_at?: string
          renewed_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_record_renewals_record_id_fkey"
            columns: ["record_id"]
            isOneToOne: false
            referencedRelation: "company_records"
            referencedColumns: ["id"]
          },
        ]
      }
      branches: {
        Row: {
          id: string
          workspace_id: string
          name: string
          code: string
          address: string | null
          city: string | null
          state_code: string | null
          postal_code: string | null
          phone: string | null
          gstin: string | null
          is_default: boolean
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          name: string
          code: string
          address?: string | null
          city?: string | null
          state_code?: string | null
          postal_code?: string | null
          phone?: string | null
          gstin?: string | null
          is_default?: boolean
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          name?: string
          code?: string
          address?: string | null
          city?: string | null
          state_code?: string | null
          postal_code?: string | null
          phone?: string | null
          gstin?: string | null
          is_default?: boolean
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      catalog_items: {
        Row: {
          id: string
          workspace_id: string
          kind: string
          name: string
          name_ml: string | null
          description: string | null
          image_path: string | null
          sku: string | null
          hsn_sac: string | null
          unit: string | null
          rate: number
          tax_rate: number
          price_includes_tax: boolean
          category: string | null
          is_active: boolean
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          kind?: string
          name: string
          name_ml?: string | null
          description?: string | null
          image_path?: string | null
          sku?: string | null
          hsn_sac?: string | null
          unit?: string | null
          rate?: number
          tax_rate?: number
          price_includes_tax?: boolean
          category?: string | null
          is_active?: boolean
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          kind?: string
          name?: string
          name_ml?: string | null
          description?: string | null
          image_path?: string | null
          sku?: string | null
          hsn_sac?: string | null
          unit?: string | null
          rate?: number
          tax_rate?: number
          price_includes_tax?: boolean
          category?: string | null
          is_active?: boolean
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      clients: {
        Row: {
          whatsapp: string | null
          district: string | null
          locality: string | null
          pincode: string | null
          industry: string | null
          name_ml: string | null
          assigned_to: string | null
          opening_balance: number
          opening_balance_date: string | null
          credit_limit: number | null
          credit_days: number | null
          ad_platforms: string[]
          address: string | null
          company_name: string
          contact_person: string | null
          created_at: string
          created_by: string | null
          email: string | null
          gstin: string | null
          id: string
          is_dm_client: boolean
          logo_path: string | null
          monthly_ad_target: number
          notes: string | null
          phone: string | null
          status: string
          updated_at: string
          website: string | null
          workspace_id: string
        }
        Insert: {
          whatsapp?: string | null
          district?: string | null
          locality?: string | null
          pincode?: string | null
          industry?: string | null
          name_ml?: string | null
          assigned_to?: string | null
          opening_balance?: number
          opening_balance_date?: string | null
          credit_limit?: number | null
          credit_days?: number | null
          ad_platforms?: string[]
          address?: string | null
          company_name: string
          contact_person?: string | null
          created_at?: string
          created_by?: string | null
          email?: string | null
          gstin?: string | null
          id?: string
          is_dm_client?: boolean
          logo_path?: string | null
          monthly_ad_target?: number
          notes?: string | null
          phone?: string | null
          status?: string
          updated_at?: string
          website?: string | null
          workspace_id: string
        }
        Update: {
          whatsapp?: string | null
          district?: string | null
          locality?: string | null
          pincode?: string | null
          industry?: string | null
          name_ml?: string | null
          assigned_to?: string | null
          opening_balance?: number
          opening_balance_date?: string | null
          credit_limit?: number | null
          credit_days?: number | null
          ad_platforms?: string[]
          address?: string | null
          company_name?: string
          contact_person?: string | null
          created_at?: string
          created_by?: string | null
          email?: string | null
          gstin?: string | null
          id?: string
          is_dm_client?: boolean
          logo_path?: string | null
          monthly_ad_target?: number
          notes?: string | null
          phone?: string | null
          status?: string
          updated_at?: string
          website?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "clients_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      files: {
        Row: {
          created_at: string
          entity_id: string | null
          entity_type: string
          file_name: string
          id: string
          mime_type: string | null
          r2_key: string
          size_bytes: number
          uploaded_by: string | null
          workspace_id: string
        }
        Insert: {
          created_at?: string
          entity_id?: string | null
          entity_type: string
          file_name: string
          id?: string
          mime_type?: string | null
          r2_key: string
          size_bytes?: number
          uploaded_by?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          file_name?: string
          id?: string
          mime_type?: string | null
          r2_key?: string
          size_bytes?: number
          uploaded_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "files_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_items: {
        Row: {
          discount_percent: number
          catalog_item_id: string | null
          unit: string | null
          amount: number | null
          description: string
          hsn_sac: string | null
          id: string
          invoice_id: string
          position: number
          quantity: number
          rate: number
          tax_rate: number
          workspace_id: string
        }
        Insert: {
          discount_percent?: number
          catalog_item_id?: string | null
          unit?: string | null
          amount?: number | null
          description: string
          hsn_sac?: string | null
          id?: string
          invoice_id: string
          position?: number
          quantity?: number
          rate?: number
          tax_rate?: number
          workspace_id: string
        }
        Update: {
          discount_percent?: number
          catalog_item_id?: string | null
          unit?: string | null
          amount?: number | null
          description?: string
          hsn_sac?: string | null
          id?: string
          invoice_id?: string
          position?: number
          quantity?: number
          rate?: number
          tax_rate?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices_with_status"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_items_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_payments: {
        Row: {
          receipt_id: string | null
          amount: number
          created_at: string
          id: string
          invoice_id: string
          method: Database["public"]["Enums"]["payment_mode"]
          notes: string | null
          paid_on: string
          recorded_by: string | null
          reference_no: string | null
          workspace_id: string
        }
        Insert: {
          receipt_id?: string | null
          amount: number
          created_at?: string
          id?: string
          invoice_id: string
          method: Database["public"]["Enums"]["payment_mode"]
          notes?: string | null
          paid_on?: string
          recorded_by?: string | null
          reference_no?: string | null
          workspace_id: string
        }
        Update: {
          receipt_id?: string | null
          amount?: number
          created_at?: string
          id?: string
          invoice_id?: string
          method?: Database["public"]["Enums"]["payment_mode"]
          notes?: string | null
          paid_on?: string
          recorded_by?: string | null
          reference_no?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_payments_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_payments_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices_with_status"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_payments_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          last_reminded_at: string | null
          reminder_count: number
          doc_kind: string
          supply_state: string | null
          original_invoice_id: string | null
          note_reason: string | null
          round_off: boolean
          round_off_amount: number
          taxable_total: number
          cgst_total: number
          sgst_total: number
          igst_total: number
          amount_credited: number
          reverse_charge: boolean
          branch_id: string | null
          amount_paid: number
          assigned_to: string | null
          client_id: string
          created_at: string
          created_by: string | null
          currency: string
          discount_amount: number
          due_date: string
          id: string
          invoice_number: string | null
          issue_date: string
          notes: string | null
          period_end: string | null
          period_start: string | null
          place_of_supply: string | null
          recurring_bill_id: string | null
          status: string
          subtotal: number
          tax_total: number
          terms: string | null
          total: number
          updated_at: string
          work_item_id: string | null
          workspace_id: string
        }
        Insert: {
          last_reminded_at?: string | null
          reminder_count?: number
          doc_kind?: string
          supply_state?: string | null
          original_invoice_id?: string | null
          note_reason?: string | null
          round_off?: boolean
          round_off_amount?: number
          taxable_total?: number
          cgst_total?: number
          sgst_total?: number
          igst_total?: number
          amount_credited?: number
          reverse_charge?: boolean
          branch_id?: string | null
          amount_paid?: number
          assigned_to?: string | null
          client_id: string
          created_at?: string
          created_by?: string | null
          currency?: string
          discount_amount?: number
          due_date: string
          id?: string
          invoice_number?: string | null
          issue_date?: string
          notes?: string | null
          period_end?: string | null
          period_start?: string | null
          place_of_supply?: string | null
          recurring_bill_id?: string | null
          status?: string
          subtotal?: number
          tax_total?: number
          terms?: string | null
          total?: number
          updated_at?: string
          work_item_id?: string | null
          workspace_id: string
        }
        Update: {
          last_reminded_at?: string | null
          reminder_count?: number
          doc_kind?: string
          supply_state?: string | null
          original_invoice_id?: string | null
          note_reason?: string | null
          round_off?: boolean
          round_off_amount?: number
          taxable_total?: number
          cgst_total?: number
          sgst_total?: number
          igst_total?: number
          amount_credited?: number
          reverse_charge?: boolean
          branch_id?: string | null
          amount_paid?: number
          assigned_to?: string | null
          client_id?: string
          created_at?: string
          created_by?: string | null
          currency?: string
          discount_amount?: number
          due_date?: string
          id?: string
          invoice_number?: string | null
          issue_date?: string
          notes?: string | null
          period_end?: string | null
          period_start?: string | null
          place_of_supply?: string | null
          recurring_bill_id?: string | null
          status?: string
          subtotal?: number
          tax_total?: number
          terms?: string | null
          total?: number
          updated_at?: string
          work_item_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoices_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_recurring_bill_id_fkey"
            columns: ["recurring_bill_id"]
            isOneToOne: false
            referencedRelation: "recurring_bills"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_work_item_id_fkey"
            columns: ["work_item_id"]
            isOneToOne: false
            referencedRelation: "work_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_activities: {
        Row: {
          body: string | null
          created_at: string
          created_by: string | null
          details: Json
          edited_at: string | null
          id: string
          kind: string
          lead_id: string
          outcome: string | null
          workspace_id: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          details?: Json
          edited_at?: string | null
          id?: string
          kind: string
          lead_id: string
          outcome?: string | null
          workspace_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          details?: Json
          edited_at?: string | null
          id?: string
          kind?: string
          lead_id?: string
          outcome?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_activities_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_activities_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_lock_overrides: {
        Row: {
          created_at: string
          day: string
          id: string
          unlocked_by: string | null
          user_id: string
          workspace_id: string
        }
        Insert: {
          created_at?: string
          day: string
          id?: string
          unlocked_by?: string | null
          user_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          day?: string
          id?: string
          unlocked_by?: string | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      lead_assignment_members: {
        Row: {
          created_at: string
          form_id: string | null
          id: string
          in_rotation: boolean
          is_away: boolean
          last_assigned_at: string | null
          position: number
          user_id: string
          workspace_id: string
        }
        Insert: {
          created_at?: string
          form_id?: string | null
          id?: string
          in_rotation?: boolean
          is_away?: boolean
          last_assigned_at?: string | null
          position?: number
          user_id: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          form_id?: string | null
          id?: string
          in_rotation?: boolean
          is_away?: boolean
          last_assigned_at?: string | null
          position?: number
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      lead_link_events: {
        Row: {
          email: string | null
          fields: Json | null
          id: number
          lead_id: string | null
          link_id: string
          name: string | null
          phone: string | null
          reason: string | null
          received_at: string
          status: string
          via: string | null
          workspace_id: string
        }
        Insert: {
          email?: string | null
          fields?: Json | null
          id?: never
          lead_id?: string | null
          link_id: string
          name?: string | null
          phone?: string | null
          reason?: string | null
          received_at?: string
          status: string
          via?: string | null
          workspace_id: string
        }
        Update: {
          email?: string | null
          fields?: Json | null
          id?: never
          lead_id?: string | null
          link_id?: string
          name?: string | null
          phone?: string | null
          reason?: string | null
          received_at?: string
          status?: string
          via?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_link_events_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_link_events_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "lead_links"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_link_events_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_links: {
        Row: {
          added_count: number
          assign_mode: string
          assignee: string | null
          created_at: string
          created_by: string | null
          field_map: Json
          id: string
          is_active: boolean
          last_received_at: string | null
          name: string
          received_count: number
          source: string
          tab_assign: Json
          token: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          added_count?: number
          assign_mode?: string
          assignee?: string | null
          created_at?: string
          created_by?: string | null
          field_map?: Json
          id?: string
          is_active?: boolean
          last_received_at?: string | null
          name: string
          received_count?: number
          source?: string
          tab_assign?: Json
          token?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          added_count?: number
          assign_mode?: string
          assignee?: string | null
          created_at?: string
          created_by?: string | null
          field_map?: Json
          id?: string
          is_active?: boolean
          last_received_at?: string | null
          name?: string
          received_count?: number
          source?: string
          tab_assign?: Json
          token?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_links_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_imports: {
        Row: {
          id: string
          workspace_id: string
          file_name: string
          source: string
          assign_mode: string
          assignee: string | null
          total_rows: number
          imported: number
          skipped: number
          finished_at: string | null
          undone_at: string | null
          undone_count: number | null
          created_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          file_name: string
          source?: string
          assign_mode: string
          assignee?: string | null
          total_rows?: number
          imported?: number
          skipped?: number
          finished_at?: string | null
          undone_at?: string | null
          undone_count?: number | null
          created_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          file_name?: string
          source?: string
          assign_mode?: string
          assignee?: string | null
          total_rows?: number
          imported?: number
          skipped?: number
          finished_at?: string | null
          undone_at?: string | null
          undone_count?: number | null
          created_by?: string | null
          created_at?: string
        }
        Relationships: []
      }
      lead_forms: {
        Row: {
          banner_path: string | null
          created_at: string
          created_by: string | null
          default_source: string
          description: string | null
          fields: Json
          id: string
          is_active: boolean
          logo_path: string | null
          slug: string
          success_message: string | null
          theme_color: string | null
          title: string
          updated_at: string
          workspace_id: string
          own_rotation: boolean
        }
        Insert: {
          banner_path?: string | null
          created_at?: string
          created_by?: string | null
          default_source?: string
          description?: string | null
          fields?: Json
          id?: string
          is_active?: boolean
          logo_path?: string | null
          slug: string
          success_message?: string | null
          theme_color?: string | null
          title: string
          updated_at?: string
          workspace_id: string
          own_rotation?: boolean
        }
        Update: {
          banner_path?: string | null
          created_at?: string
          created_by?: string | null
          default_source?: string
          description?: string | null
          fields?: Json
          id?: string
          is_active?: boolean
          logo_path?: string | null
          slug?: string
          success_message?: string | null
          theme_color?: string | null
          title?: string
          updated_at?: string
          workspace_id?: string
          own_rotation?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "lead_forms_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          lead_date: string
          ad_campaign_id: string | null
          ad_campaign_manual: boolean
          whatsapp: string | null
          district: string | null
          locality: string | null
          pincode: string | null
          industry: string | null
          name_ml: string | null
          lost_at: string | null
          answers: Json
          assigned_to: string | null
          campaign_details: string | null
          company: string | null
          converted_client_id: string | null
          created_at: string
          created_by: string | null
          email: string | null
          follow_up_date: string | null
          form_answers: Json | null
          form_id: string | null
          id: string
          last_remark: string | null
          last_remark_at: string | null
          first_contacted_at: string | null
          follow_up_at: string | null
          follow_up_notified_at: string | null
          follow_up_auto: boolean
          last_contacted_at: string | null
          lost_reason: string | null
          name: string
          notes: string | null
          phone: string | null
          position: number
          score: number | null
          source: string
          stage: string
          updated_at: string
          value: number | null
          won_at: string | null
          workspace_id: string
          assigned_at: string | null
          auto_assigned: boolean
          pass_on_count: number
          import_id: string | null
          lead_link_id: string | null
        }
        Insert: {
          lead_date?: string
          ad_campaign_id?: string | null
          ad_campaign_manual?: boolean
          whatsapp?: string | null
          district?: string | null
          locality?: string | null
          pincode?: string | null
          industry?: string | null
          name_ml?: string | null
          lost_at?: string | null
          answers?: Json
          assigned_to?: string | null
          campaign_details?: string | null
          company?: string | null
          converted_client_id?: string | null
          created_at?: string
          created_by?: string | null
          email?: string | null
          follow_up_date?: string | null
          form_answers?: Json | null
          form_id?: string | null
          id?: string
          last_remark?: string | null
          last_remark_at?: string | null
          first_contacted_at?: string | null
          follow_up_at?: string | null
          follow_up_notified_at?: string | null
          follow_up_auto?: boolean
          last_contacted_at?: string | null
          lost_reason?: string | null
          name: string
          notes?: string | null
          phone?: string | null
          position?: number
          score?: number | null
          source?: string
          stage?: string
          updated_at?: string
          value?: number | null
          won_at?: string | null
          workspace_id: string
          assigned_at?: string | null
          auto_assigned?: boolean
          pass_on_count?: number
          import_id?: string | null
          lead_link_id?: string | null
        }
        Update: {
          lead_date?: string
          ad_campaign_id?: string | null
          ad_campaign_manual?: boolean
          whatsapp?: string | null
          district?: string | null
          locality?: string | null
          pincode?: string | null
          industry?: string | null
          name_ml?: string | null
          lost_at?: string | null
          answers?: Json
          assigned_to?: string | null
          campaign_details?: string | null
          company?: string | null
          converted_client_id?: string | null
          created_at?: string
          created_by?: string | null
          email?: string | null
          follow_up_date?: string | null
          form_answers?: Json | null
          form_id?: string | null
          id?: string
          last_remark?: string | null
          last_remark_at?: string | null
          first_contacted_at?: string | null
          follow_up_at?: string | null
          follow_up_notified_at?: string | null
          follow_up_auto?: boolean
          last_contacted_at?: string | null
          lost_reason?: string | null
          name?: string
          notes?: string | null
          phone?: string | null
          position?: number
          score?: number | null
          source?: string
          stage?: string
          updated_at?: string
          value?: number | null
          won_at?: string | null
          workspace_id?: string
          assigned_at?: string | null
          auto_assigned?: boolean
          pass_on_count?: number
          import_id?: string | null
          lead_link_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "leads_converted_client_id_fkey"
            columns: ["converted_client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_form_id_fkey"
            columns: ["form_id"]
            isOneToOne: false
            referencedRelation: "lead_forms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          id: string
          is_read: boolean
          link: string | null
          message: string | null
          pushed_at: string | null
          title: string
          type: string
          user_id: string
          workspace_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          is_read?: boolean
          link?: string | null
          message?: string | null
          pushed_at?: string | null
          title: string
          type?: string
          user_id: string
          workspace_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          is_read?: boolean
          link?: string | null
          message?: string | null
          pushed_at?: string | null
          title?: string
          type?: string
          user_id?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notifications_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      plans: {
        Row: {
          client_limit: number | null
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          modules: string[]
          name: string
          price_half_yearly: number | null
          price_monthly: number | null
          price_quarterly: number | null
          price_yearly: number | null
          sort_order: number
          staff_limit: number | null
          updated_at: string
        }
        Insert: {
          client_limit?: number | null
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          modules?: string[]
          name: string
          price_half_yearly?: number | null
          price_monthly?: number | null
          price_quarterly?: number | null
          price_yearly?: number | null
          sort_order?: number
          staff_limit?: number | null
          updated_at?: string
        }
        Update: {
          client_limit?: number | null
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          modules?: string[]
          name?: string
          price_half_yearly?: number | null
          price_monthly?: number | null
          price_quarterly?: number | null
          price_yearly?: number | null
          sort_order?: number
          staff_limit?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      platform_admins: {
        Row: {
          created_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      platform_settings: {
        Row: {
          bank_account_name: string | null
          bank_account_number: string | null
          bank_ifsc: string | null
          bank_name: string | null
          grace_days: number
          gst_rate: number
          id: boolean
          legal_updated_on: string
          payment_note: string | null
          product_name: string
          reminder_days: number
          record_file_max_mb: number
          record_storage_mb: number
          sac_code: string
          seller_address: string | null
          seller_gstin: string | null
          seller_legal_name: string | null
          seller_pan: string | null
          seller_state: string | null
          sub_invoice_prefix: string
          support_email: string | null
          support_phone: string | null
          trial_days: number
          updated_at: string
          upi_id: string | null
          upi_qr_path: string | null
        }
        Insert: {
          bank_account_name?: string | null
          bank_account_number?: string | null
          bank_ifsc?: string | null
          bank_name?: string | null
          grace_days?: number
          gst_rate?: number
          id?: boolean
          legal_updated_on?: string
          payment_note?: string | null
          product_name?: string
          reminder_days?: number
          record_file_max_mb?: number
          record_storage_mb?: number
          sac_code?: string
          seller_address?: string | null
          seller_gstin?: string | null
          seller_legal_name?: string | null
          seller_pan?: string | null
          seller_state?: string | null
          sub_invoice_prefix?: string
          support_email?: string | null
          support_phone?: string | null
          trial_days?: number
          updated_at?: string
          upi_id?: string | null
          upi_qr_path?: string | null
        }
        Update: {
          bank_account_name?: string | null
          bank_account_number?: string | null
          bank_ifsc?: string | null
          bank_name?: string | null
          grace_days?: number
          gst_rate?: number
          id?: boolean
          legal_updated_on?: string
          payment_note?: string | null
          product_name?: string
          reminder_days?: number
          record_file_max_mb?: number
          record_storage_mb?: number
          sac_code?: string
          seller_address?: string | null
          seller_gstin?: string | null
          seller_legal_name?: string | null
          seller_pan?: string | null
          seller_state?: string | null
          sub_invoice_prefix?: string
          support_email?: string | null
          support_phone?: string | null
          trial_days?: number
          updated_at?: string
          upi_id?: string | null
          upi_qr_path?: string | null
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          device: string | null
          endpoint: string
          id: string
          last_ok_at: string | null
          p256dh: string
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          device?: string | null
          endpoint: string
          id?: string
          last_ok_at?: string | null
          p256dh: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          device?: string | null
          endpoint?: string
          id?: string
          last_ok_at?: string | null
          p256dh?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_path: string | null
          created_at: string
          department: string | null
          designation: string | null
          email: string
          full_name: string
          id: string
          phone: string | null
          updated_at: string
        }
        Insert: {
          avatar_path?: string | null
          created_at?: string
          department?: string | null
          designation?: string | null
          email: string
          full_name?: string
          id: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          avatar_path?: string | null
          created_at?: string
          department?: string | null
          designation?: string | null
          email?: string
          full_name?: string
          id?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      expenses: {
        Row: { id: string; workspace_id: string; branch_id: string | null; expense_date: string; category: string; vendor: string | null; vendor_gstin: string | null; description: string | null; amount: number; tax_amount: number; method: Database["public"]["Enums"]["payment_mode"]; reference_no: string | null; status: string; review_note: string | null; reviewed_by: string | null; reviewed_at: string | null; submitted_by: string | null; recurring_id: string | null; created_at: string; updated_at: string }
        Insert: { id?: string; workspace_id: string; branch_id?: string | null; expense_date?: string; category: string; vendor?: string | null; vendor_gstin?: string | null; description?: string | null; amount: number; tax_amount?: number; method?: Database["public"]["Enums"]["payment_mode"]; reference_no?: string | null; status?: string; review_note?: string | null; reviewed_by?: string | null; reviewed_at?: string | null; submitted_by?: string | null; recurring_id?: string | null; created_at?: string; updated_at?: string }
        Update: { id?: string; workspace_id?: string; branch_id?: string | null; expense_date?: string; category?: string; vendor?: string | null; vendor_gstin?: string | null; description?: string | null; amount?: number; tax_amount?: number; method?: Database["public"]["Enums"]["payment_mode"]; reference_no?: string | null; status?: string; review_note?: string | null; reviewed_by?: string | null; reviewed_at?: string | null; submitted_by?: string | null; recurring_id?: string | null; created_at?: string; updated_at?: string }
        Relationships: []
      }
      recurring_expenses: {
        Row: { id: string; workspace_id: string; branch_id: string | null; category: string; vendor: string | null; description: string | null; amount: number; tax_amount: number; method: Database["public"]["Enums"]["payment_mode"]; day_of_month: number; next_date: string; is_active: boolean; created_by: string | null; created_at: string; updated_at: string }
        Insert: { id?: string; workspace_id: string; branch_id?: string | null; category: string; vendor?: string | null; description?: string | null; amount: number; tax_amount?: number; method?: Database["public"]["Enums"]["payment_mode"]; day_of_month: number; next_date: string; is_active?: boolean; created_by?: string | null; created_at?: string; updated_at?: string }
        Update: { id?: string; workspace_id?: string; branch_id?: string | null; category?: string; vendor?: string | null; description?: string | null; amount?: number; tax_amount?: number; method?: Database["public"]["Enums"]["payment_mode"]; day_of_month?: number; next_date?: string; is_active?: boolean; created_by?: string | null; created_at?: string; updated_at?: string }
        Relationships: []
      }
      proposal_templates: {
        Row: { id: string; workspace_id: string; name: string; sections: Json; terms: string | null; created_by: string | null; created_at: string; updated_at: string }
        Insert: { id?: string; workspace_id: string; name: string; sections?: Json; terms?: string | null; created_by?: string | null; created_at?: string; updated_at?: string }
        Update: { id?: string; workspace_id?: string; name?: string; sections?: Json; terms?: string | null; created_by?: string | null; created_at?: string; updated_at?: string }
        Relationships: []
      }
      quote_comments: {
        Row: { id: string; workspace_id: string; quote_id: string; author_kind: string; author_name: string | null; user_id: string | null; body: string; created_at: string }
        Insert: { id?: string; workspace_id: string; quote_id: string; author_kind: string; author_name?: string | null; user_id?: string | null; body: string; created_at?: string }
        Update: { id?: string; workspace_id?: string; quote_id?: string; author_kind?: string; author_name?: string | null; user_id?: string | null; body?: string; created_at?: string }
        Relationships: []
      }
      quote_items: {
        Row: {
          id: string
          quote_id: string
          workspace_id: string
          catalog_item_id: string | null
          name: string
          details: string | null
          image_path: string | null
          show_image: boolean
          hsn_sac: string | null
          unit: string | null
          quantity: number
          rate: number
          discount_percent: number
          tax_rate: number
          amount: number
          position: number
        }
        Insert: {
          id?: string
          quote_id: string
          workspace_id: string
          catalog_item_id?: string | null
          name: string
          details?: string | null
          image_path?: string | null
          show_image?: boolean
          hsn_sac?: string | null
          unit?: string | null
          quantity?: number
          rate?: number
          discount_percent?: number
          tax_rate?: number
          amount?: number
          position?: number
        }
        Update: {
          id?: string
          quote_id?: string
          workspace_id?: string
          catalog_item_id?: string | null
          name?: string
          details?: string | null
          image_path?: string | null
          show_image?: boolean
          hsn_sac?: string | null
          unit?: string | null
          quantity?: number
          rate?: number
          discount_percent?: number
          tax_rate?: number
          amount?: number
          position?: number
        }
        Relationships: []
      }
      quotes: {
        Row: {
          id: string
          workspace_id: string
          doc_type: string
          number: string | null
          status: string
          client_id: string | null
          lead_id: string | null
          branch_id: string | null
          title: string | null
          reference: string | null
          issue_date: string
          valid_until: string | null
          assigned_to: string | null
          place_of_supply: string | null
          template: string
          discount_type: string
          discount_value: number
          charges: Json
          round_off: boolean
          subtotal: number
          discount_amount: number
          charges_total: number
          taxable_total: number
          tax_total: number
          round_off_amount: number
          total: number
          notes: string | null
          terms: string | null
          internal_note: string | null
          decline_reason: string | null
          copied_from: string | null
          converted_invoice_id: string | null
          sections: Json
          share_token: string | null
          first_viewed_at: string | null
          last_viewed_at: string | null
          view_count: number
          accepted_name: string | null
          accepted_signature: string | null
          decided_by_customer: boolean
          reminded_expiry_at: string | null
          reminded_unopened_at: string | null
          proforma_id: string | null
          sent_at: string | null
          decided_at: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          workspace_id: string
          doc_type?: string
          number?: string | null
          status?: string
          client_id?: string | null
          lead_id?: string | null
          branch_id?: string | null
          title?: string | null
          reference?: string | null
          issue_date?: string
          valid_until?: string | null
          assigned_to?: string | null
          place_of_supply?: string | null
          template?: string
          discount_type?: string
          discount_value?: number
          charges?: Json
          round_off?: boolean
          subtotal?: number
          discount_amount?: number
          charges_total?: number
          taxable_total?: number
          tax_total?: number
          round_off_amount?: number
          total?: number
          notes?: string | null
          terms?: string | null
          internal_note?: string | null
          decline_reason?: string | null
          copied_from?: string | null
          converted_invoice_id?: string | null
          sections?: Json
          share_token?: string | null
          first_viewed_at?: string | null
          last_viewed_at?: string | null
          view_count?: number
          accepted_name?: string | null
          accepted_signature?: string | null
          decided_by_customer?: boolean
          reminded_expiry_at?: string | null
          reminded_unopened_at?: string | null
          proforma_id?: string | null
          sent_at?: string | null
          decided_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          workspace_id?: string
          doc_type?: string
          number?: string | null
          status?: string
          client_id?: string | null
          lead_id?: string | null
          branch_id?: string | null
          title?: string | null
          reference?: string | null
          issue_date?: string
          valid_until?: string | null
          assigned_to?: string | null
          place_of_supply?: string | null
          template?: string
          discount_type?: string
          discount_value?: number
          charges?: Json
          round_off?: boolean
          subtotal?: number
          discount_amount?: number
          charges_total?: number
          taxable_total?: number
          tax_total?: number
          round_off_amount?: number
          total?: number
          notes?: string | null
          terms?: string | null
          internal_note?: string | null
          decline_reason?: string | null
          copied_from?: string | null
          converted_invoice_id?: string | null
          sections?: Json
          share_token?: string | null
          first_viewed_at?: string | null
          last_viewed_at?: string | null
          view_count?: number
          accepted_name?: string | null
          accepted_signature?: string | null
          decided_by_customer?: boolean
          reminded_expiry_at?: string | null
          reminded_unopened_at?: string | null
          proforma_id?: string | null
          sent_at?: string | null
          decided_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      receipts: {
        Row: {
          amount: number
          branch_id: string | null
          client_id: string
          created_at: string
          id: string
          kind: string
          method: Database["public"]["Enums"]["payment_mode"]
          notes: string | null
          number: string | null
          received_on: string
          recorded_by: string | null
          reference_no: string | null
          workspace_id: string
        }
        Insert: {
          amount: number
          branch_id?: string | null
          client_id: string
          created_at?: string
          id?: string
          kind?: string
          method: Database["public"]["Enums"]["payment_mode"]
          notes?: string | null
          number?: string | null
          received_on?: string
          recorded_by?: string | null
          reference_no?: string | null
          workspace_id: string
        }
        Update: {
          amount?: number
          branch_id?: string | null
          client_id?: string
          created_at?: string
          id?: string
          kind?: string
          method?: Database["public"]["Enums"]["payment_mode"]
          notes?: string | null
          number?: string | null
          received_on?: string
          recorded_by?: string | null
          reference_no?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      recurring_bills: {
        Row: {
          amount: number
          assigned_to: string | null
          billing_day: number
          client_id: string
          created_at: string
          created_by: string | null
          currency: string
          description: string | null
          end_date: string | null
          frequency: Database["public"]["Enums"]["billing_period"]
          id: string
          is_active: boolean
          next_run_date: string
          payment_terms_days: number
          start_date: string
          tax_rate: number
          title: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          amount: number
          assigned_to?: string | null
          billing_day?: number
          client_id: string
          created_at?: string
          created_by?: string | null
          currency?: string
          description?: string | null
          end_date?: string | null
          frequency?: Database["public"]["Enums"]["billing_period"]
          id?: string
          is_active?: boolean
          next_run_date: string
          payment_terms_days?: number
          start_date?: string
          tax_rate?: number
          title: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          amount?: number
          assigned_to?: string | null
          billing_day?: number
          client_id?: string
          created_at?: string
          created_by?: string | null
          currency?: string
          description?: string | null
          end_date?: string | null
          frequency?: Database["public"]["Enums"]["billing_period"]
          id?: string
          is_active?: boolean
          next_run_date?: string
          payment_terms_days?: number
          start_date?: string
          tax_rate?: number
          title?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "recurring_bills_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recurring_bills_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      renewal_requests: {
        Row: {
          admin_note: string | null
          amount: number
          created_at: string
          id: string
          note: string | null
          payment_mode: Database["public"]["Enums"]["payment_mode"]
          period: Database["public"]["Enums"]["billing_period"]
          plan_id: string
          receipt_path: string | null
          reference_no: string | null
          requested_by: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: Database["public"]["Enums"]["request_status"]
          workspace_id: string
        }
        Insert: {
          admin_note?: string | null
          amount: number
          created_at?: string
          id?: string
          note?: string | null
          payment_mode: Database["public"]["Enums"]["payment_mode"]
          period: Database["public"]["Enums"]["billing_period"]
          plan_id: string
          receipt_path?: string | null
          reference_no?: string | null
          requested_by?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["request_status"]
          workspace_id: string
        }
        Update: {
          admin_note?: string | null
          amount?: number
          created_at?: string
          id?: string
          note?: string | null
          payment_mode?: Database["public"]["Enums"]["payment_mode"]
          period?: Database["public"]["Enums"]["billing_period"]
          plan_id?: string
          receipt_path?: string | null
          reference_no?: string | null
          requested_by?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["request_status"]
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "renewal_requests_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "renewal_requests_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_payments: {
        Row: {
          addon_amount: number
          amount: number
          created_at: string
          id: string
          invoice: Json | null
          invoice_no: string | null
          paid_on: string
          payment_mode: Database["public"]["Enums"]["payment_mode"]
          period: Database["public"]["Enums"]["billing_period"] | null
          plan_id: string
          recorded_by: string | null
          reference_no: string | null
          renewal_request_id: string | null
          valid_from: string
          valid_until: string
          workspace_id: string
        }
        Insert: {
          amount: number
          created_at?: string
          id?: string
          invoice?: Json | null
          invoice_no?: string | null
          paid_on?: string
          payment_mode: Database["public"]["Enums"]["payment_mode"]
          period?: Database["public"]["Enums"]["billing_period"] | null
          plan_id: string
          recorded_by?: string | null
          reference_no?: string | null
          renewal_request_id?: string | null
          valid_from: string
          valid_until: string
          workspace_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          invoice?: Json | null
          invoice_no?: string | null
          paid_on?: string
          payment_mode?: Database["public"]["Enums"]["payment_mode"]
          period?: Database["public"]["Enums"]["billing_period"] | null
          plan_id?: string
          recorded_by?: string | null
          reference_no?: string | null
          renewal_request_id?: string | null
          valid_from?: string
          valid_until?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_payments_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_payments_renewal_request_id_fkey"
            columns: ["renewal_request_id"]
            isOneToOne: false
            referencedRelation: "renewal_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_payments_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      team_note_acks: {
        Row: {
          acked_at: string
          note_id: string
          user_id: string
          workspace_id: string
        }
        Insert: {
          acked_at?: string
          note_id: string
          user_id?: string
          workspace_id: string
        }
        Update: {
          acked_at?: string
          note_id?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      team_note_reactions: {
        Row: {
          created_at: string
          emoji: string
          note_id: string
          user_id: string
          workspace_id: string
        }
        Insert: {
          created_at?: string
          emoji: string
          note_id: string
          user_id?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          emoji?: string
          note_id?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      team_note_replies: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          id: string
          mention_all: boolean
          mentions: string[]
          note_id: string
          workspace_id: string
        }
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          mention_all?: boolean
          mentions?: string[]
          note_id: string
          workspace_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          mention_all?: boolean
          mentions?: string[]
          note_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      team_note_views: {
        Row: {
          note_id: string
          seen_at: string
          user_id: string
          workspace_id: string
        }
        Insert: {
          note_id: string
          seen_at?: string
          user_id: string
          workspace_id: string
        }
        Update: {
          note_id?: string
          seen_at?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      team_note_votes: {
        Row: {
          choice: number
          note_id: string
          user_id: string
          voted_at: string
          workspace_id: string
        }
        Insert: {
          choice: number
          note_id: string
          user_id?: string
          voted_at?: string
          workspace_id: string
        }
        Update: {
          choice?: number
          note_id?: string
          user_id?: string
          voted_at?: string
          workspace_id?: string
        }
        Relationships: []
      }
      team_notes: {
        Row: {
          author_id: string | null
          body: string
          color: string
          created_at: string
          done_at: string | null
          done_by: string | null
          edited_at: string | null
          id: string
          kind: string
          link_id: string | null
          link_label: string | null
          link_type: string | null
          mention_all: boolean
          mentions: string[]
          pinned: boolean
          pinned_at: string | null
          poll_closed_at: string | null
          poll_closes_at: string | null
          poll_counts: number[] | null
          poll_options: string[] | null
          seen_count: number
          show_until: string | null
          updated_at: string
          workspace_id: string
        }
        Insert: {
          author_id?: string | null
          body: string
          color?: string
          created_at?: string
          done_at?: string | null
          done_by?: string | null
          edited_at?: string | null
          id?: string
          kind?: string
          link_id?: string | null
          link_label?: string | null
          link_type?: string | null
          mention_all?: boolean
          mentions?: string[]
          pinned?: boolean
          pinned_at?: string | null
          poll_closed_at?: string | null
          poll_closes_at?: string | null
          poll_counts?: number[] | null
          poll_options?: string[] | null
          seen_count?: number
          show_until?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          color?: string
          created_at?: string
          done_at?: string | null
          done_by?: string | null
          edited_at?: string | null
          id?: string
          kind?: string
          link_id?: string | null
          link_label?: string | null
          link_type?: string | null
          mention_all?: boolean
          mentions?: string[]
          pinned?: boolean
          pinned_at?: string | null
          poll_closed_at?: string | null
          poll_closes_at?: string | null
          poll_counts?: number[] | null
          poll_options?: string[] | null
          seen_count?: number
          show_until?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: []
      }
      time_entries: {
        Row: {
          client_id: string | null
          created_at: string
          duration_seconds: number | null
          id: string
          is_billable: boolean
          notes: string | null
          started_at: string
          stopped_at: string | null
          stopped_by: string | null
          user_id: string
          work_item_id: string | null
          workspace_id: string
        }
        Insert: {
          client_id?: string | null
          created_at?: string
          duration_seconds?: number | null
          id?: string
          is_billable?: boolean
          notes?: string | null
          started_at?: string
          stopped_at?: string | null
          stopped_by?: string | null
          user_id: string
          work_item_id?: string | null
          workspace_id: string
        }
        Update: {
          client_id?: string | null
          created_at?: string
          duration_seconds?: number | null
          id?: string
          is_billable?: boolean
          notes?: string | null
          started_at?: string
          stopped_at?: string | null
          stopped_by?: string | null
          user_id?: string
          work_item_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_entries_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_work_item_id_fkey"
            columns: ["work_item_id"]
            isOneToOne: false
            referencedRelation: "work_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      wa_ai_settings: {
        Row: {
          about: string | null
          assistant_name: string | null
          contact_hours: string | null
          enabled: boolean
          faqs: string | null
          greeting: string | null
          handoff_words: string
          monthly_chat_limit: number
          policies: string | null
          products: string | null
          questions: string | null
          tone: string
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        Insert: {
          about?: string | null
          assistant_name?: string | null
          contact_hours?: string | null
          enabled?: boolean
          faqs?: string | null
          greeting?: string | null
          handoff_words?: string
          monthly_chat_limit?: number
          policies?: string | null
          products?: string | null
          questions?: string | null
          tone?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          about?: string | null
          assistant_name?: string | null
          contact_hours?: string | null
          enabled?: boolean
          faqs?: string | null
          greeting?: string | null
          handoff_words?: string
          monthly_chat_limit?: number
          policies?: string | null
          products?: string | null
          questions?: string | null
          tone?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      wa_ai_usage: {
        Row: {
          chats: number
          input_tokens: number
          month: string
          output_tokens: number
          replies: number
          workspace_id: string
        }
        Insert: {
          chats?: number
          input_tokens?: number
          month: string
          output_tokens?: number
          replies?: number
          workspace_id: string
        }
        Update: {
          chats?: number
          input_tokens?: number
          month?: string
          output_tokens?: number
          replies?: number
          workspace_id?: string
        }
        Relationships: []
      }
      wa_chats: {
        Row: {
          ai_month: string | null
          ai_replies: number
          ai_summary: string | null
          contact_name: string | null
          created_at: string
          handler: string
          handoff_at: string | null
          handoff_reason: string | null
          id: string
          last_inbound_at: string | null
          last_message_at: string | null
          last_message_preview: string | null
          lead_id: string | null
          number_id: string
          status: string
          unread_count: number
          wa_id: string
          workspace_id: string
        }
        Insert: {
          ai_month?: string | null
          ai_replies?: number
          ai_summary?: string | null
          contact_name?: string | null
          created_at?: string
          handler?: string
          handoff_at?: string | null
          handoff_reason?: string | null
          id?: string
          last_inbound_at?: string | null
          last_message_at?: string | null
          last_message_preview?: string | null
          lead_id?: string | null
          number_id: string
          status?: string
          unread_count?: number
          wa_id: string
          workspace_id: string
        }
        Update: {
          ai_month?: string | null
          ai_replies?: number
          ai_summary?: string | null
          contact_name?: string | null
          created_at?: string
          handler?: string
          handoff_at?: string | null
          handoff_reason?: string | null
          id?: string
          last_inbound_at?: string | null
          last_message_at?: string | null
          last_message_preview?: string | null
          lead_id?: string | null
          number_id?: string
          status?: string
          unread_count?: number
          wa_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      wa_messages: {
        Row: {
          body: string | null
          chat_id: string
          created_at: string
          direction: string
          error: string | null
          id: string
          media: Json | null
          sender: string
          sent_by: string | null
          status: string
          type: string
          wa_message_id: string | null
          workspace_id: string
        }
        Insert: {
          body?: string | null
          chat_id: string
          created_at?: string
          direction: string
          error?: string | null
          id?: string
          media?: Json | null
          sender: string
          sent_by?: string | null
          status?: string
          type?: string
          wa_message_id?: string | null
          workspace_id: string
        }
        Update: {
          body?: string | null
          chat_id?: string
          created_at?: string
          direction?: string
          error?: string | null
          id?: string
          media?: Json | null
          sender?: string
          sent_by?: string | null
          status?: string
          type?: string
          wa_message_id?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      work_item_assignees: {
        Row: {
          assigned_at: string
          assigned_by: string | null
          user_id: string
          work_item_id: string
          workspace_id: string
        }
        Insert: {
          assigned_at?: string
          assigned_by?: string | null
          user_id: string
          work_item_id: string
          workspace_id: string
        }
        Update: {
          assigned_at?: string
          assigned_by?: string | null
          user_id?: string
          work_item_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "work_item_assignees_work_item_id_fkey"
            columns: ["work_item_id"]
            isOneToOne: false
            referencedRelation: "work_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_item_assignees_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      work_items: {
        Row: {
          billable_amount: number | null
          checklist: Json
          client_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          description: string | null
          due_date: string | null
          estimated_hours: number | null
          id: string
          is_billable: boolean
          position: number
          priority: string
          start_date: string | null
          status: string
          title: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          billable_amount?: number | null
          checklist?: Json
          client_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          due_date?: string | null
          estimated_hours?: number | null
          id?: string
          is_billable?: boolean
          position?: number
          priority?: string
          start_date?: string | null
          status?: string
          title: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          billable_amount?: number | null
          checklist?: Json
          client_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          due_date?: string | null
          estimated_hours?: number | null
          id?: string
          is_billable?: boolean
          position?: number
          priority?: string
          start_date?: string | null
          status?: string
          title?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "work_items_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_items_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_numbers: {
        Row: {
          created_at: string
          connected_at: string | null
          connected_by: string | null
          connected_via: string
          display_phone: string | null
          id: string
          is_active: boolean
          label: string | null
          phone_number_id: string
          shared_token_ok: boolean
          waba_id: string | null
          verified_name: string | null
          workspace_id: string
        }
        Insert: {
          created_at?: string
          connected_at?: string | null
          connected_by?: string | null
          connected_via?: string
          display_phone?: string | null
          id?: string
          is_active?: boolean
          label?: string | null
          phone_number_id: string
          shared_token_ok?: boolean
          waba_id?: string | null
          verified_name?: string | null
          workspace_id: string
        }
        Update: {
          created_at?: string
          connected_at?: string | null
          connected_by?: string | null
          connected_via?: string
          display_phone?: string | null
          id?: string
          is_active?: boolean
          label?: string | null
          phone_number_id?: string
          shared_token_ok?: boolean
          waba_id?: string | null
          verified_name?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      workspace_members: {
        Row: {
          can_view_ad_reports: boolean
          branch_id: string | null
          can_add_own_work: boolean
          is_active: boolean
          joined_at: string
          role: Database["public"]["Enums"]["member_role"]
          user_id: string
          workspace_id: string
        }
        Insert: {
          can_view_ad_reports?: boolean
          branch_id?: string | null
          can_add_own_work?: boolean
          is_active?: boolean
          joined_at?: string
          role?: Database["public"]["Enums"]["member_role"]
          user_id: string
          workspace_id: string
        }
        Update: {
          can_view_ad_reports?: boolean
          branch_id?: string | null
          can_add_own_work?: boolean
          is_active?: boolean
          joined_at?: string
          role?: Database["public"]["Enums"]["member_role"]
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_members_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_settings: {
        Row: {
          tally_ledgers: Json
          stage_labels: Json
          reminder_before_days: number | null
          reminder_on_due: boolean
          reminder_after_days: number[]
          reminder_message: string | null
          quote_valid_days: number
          quote_terms: string | null
          quote_template: string
          gst_status: string
          state_code: string | null
          upi_id: string | null
          upi_name: string | null
          number_by_fy: boolean
          number_by_branch: boolean
          doc_prefixes: Json
          lead_questions: Json
          address: string | null
          bank_details: string | null
          city: string | null
          company_name: string | null
          country: string | null
          currency: string
          default_payment_terms_days: number
          default_tax_rate: number
          email: string | null
          gstin: string | null
          invoice_footer: string | null
          invoice_prefix: string
          legal_name: string | null
          logo_path: string | null
          next_invoice_number: number
          notification_rules: Json
          pan: string | null
          phone: string | null
          postal_code: string | null
          recurring_lead_days: number
          staff_manual_time: boolean
          state: string | null
          updated_at: string
          website: string | null
          workspace_id: string
          auto_assign_enabled: boolean
          auto_assign_manual: boolean
          pass_on_minutes: number | null
          first_contact_minutes: number | null
          stuck_lock_enabled: boolean
          stuck_lock_time: string
        }
        Insert: {
          tally_ledgers?: Json
          stage_labels?: Json
          reminder_before_days?: number | null
          reminder_on_due?: boolean
          reminder_after_days?: number[]
          reminder_message?: string | null
          quote_valid_days?: number
          quote_terms?: string | null
          quote_template?: string
          gst_status?: string
          state_code?: string | null
          upi_id?: string | null
          upi_name?: string | null
          number_by_fy?: boolean
          number_by_branch?: boolean
          doc_prefixes?: Json
          lead_questions?: Json
          address?: string | null
          bank_details?: string | null
          city?: string | null
          company_name?: string | null
          country?: string | null
          currency?: string
          default_payment_terms_days?: number
          default_tax_rate?: number
          email?: string | null
          gstin?: string | null
          invoice_footer?: string | null
          invoice_prefix?: string
          legal_name?: string | null
          logo_path?: string | null
          next_invoice_number?: number
          notification_rules?: Json
          pan?: string | null
          phone?: string | null
          postal_code?: string | null
          recurring_lead_days?: number
          staff_manual_time?: boolean
          state?: string | null
          updated_at?: string
          website?: string | null
          workspace_id: string
          auto_assign_enabled?: boolean
          auto_assign_manual?: boolean
          pass_on_minutes?: number | null
          first_contact_minutes?: number | null
          stuck_lock_enabled?: boolean
          stuck_lock_time?: string
        }
        Update: {
          tally_ledgers?: Json
          stage_labels?: Json
          reminder_before_days?: number | null
          reminder_on_due?: boolean
          reminder_after_days?: number[]
          reminder_message?: string | null
          quote_valid_days?: number
          quote_terms?: string | null
          quote_template?: string
          gst_status?: string
          state_code?: string | null
          upi_id?: string | null
          upi_name?: string | null
          number_by_fy?: boolean
          number_by_branch?: boolean
          doc_prefixes?: Json
          lead_questions?: Json
          address?: string | null
          bank_details?: string | null
          city?: string | null
          company_name?: string | null
          country?: string | null
          currency?: string
          default_payment_terms_days?: number
          default_tax_rate?: number
          email?: string | null
          gstin?: string | null
          invoice_footer?: string | null
          invoice_prefix?: string
          legal_name?: string | null
          logo_path?: string | null
          next_invoice_number?: number
          notification_rules?: Json
          pan?: string | null
          phone?: string | null
          postal_code?: string | null
          recurring_lead_days?: number
          staff_manual_time?: boolean
          state?: string | null
          updated_at?: string
          website?: string | null
          workspace_id?: string
          auto_assign_enabled?: boolean
          auto_assign_manual?: boolean
          pass_on_minutes?: number | null
          first_contact_minutes?: number | null
          stuck_lock_enabled?: boolean
          stuck_lock_time?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_settings_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspaces: {
        Row: {
          attachments_enabled: boolean
          record_file_max_mb: number | null
          record_storage_mb: number | null
          created_at: string
          created_by: string | null
          id: string
          is_demo: boolean
          logo_path: string | null
          name: string
          notes: string | null
          owner_email: string | null
          owner_name: string | null
          owner_phone: string | null
          plan_id: string
          slug: string
          state: Database["public"]["Enums"]["subscription_state"]
          state_before_suspend:
            | Database["public"]["Enums"]["subscription_state"]
            | null
          updated_at: string
          valid_until: string
          wa_ai_addon: boolean
          wa_ai_addon_price: number
          whatsapp_enabled: boolean
        }
        Insert: {
          attachments_enabled?: boolean
          record_file_max_mb?: number | null
          record_storage_mb?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_demo?: boolean
          logo_path?: string | null
          name: string
          notes?: string | null
          owner_email?: string | null
          owner_name?: string | null
          owner_phone?: string | null
          plan_id: string
          slug: string
          state?: Database["public"]["Enums"]["subscription_state"]
          state_before_suspend?:
            | Database["public"]["Enums"]["subscription_state"]
            | null
          updated_at?: string
          valid_until: string
          wa_ai_addon?: boolean
          wa_ai_addon_price?: number
          whatsapp_enabled?: boolean
        }
        Update: {
          attachments_enabled?: boolean
          record_file_max_mb?: number | null
          record_storage_mb?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_demo?: boolean
          logo_path?: string | null
          name?: string
          notes?: string | null
          owner_email?: string | null
          owner_name?: string | null
          owner_phone?: string | null
          plan_id?: string
          slug?: string
          state?: Database["public"]["Enums"]["subscription_state"]
          state_before_suspend?:
            | Database["public"]["Enums"]["subscription_state"]
            | null
          updated_at?: string
          valid_until?: string
          wa_ai_addon?: boolean
          wa_ai_addon_price?: number
          whatsapp_enabled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "workspaces_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      client_balances: {
        Row: {
          advance: number | null
          balance: number | null
          billed: number | null
          client_id: string | null
          company_name: string | null
          credit_days: number | null
          credit_limit: number | null
          credited: number | null
          opening_balance: number | null
          opening_balance_date: string | null
          opening_due: number | null
          received: number | null
          refunded: number | null
          workspace_id: string | null
        }
        Relationships: []
      }
      invoices_with_status: {
        Row: {
          doc_kind: string | null
          supply_state: string | null
          original_invoice_id: string | null
          note_reason: string | null
          round_off: boolean | null
          round_off_amount: number | null
          taxable_total: number | null
          cgst_total: number | null
          sgst_total: number | null
          igst_total: number | null
          amount_credited: number | null
          reverse_charge: boolean | null
          branch_id: string | null
          amount_paid: number | null
          assigned_to: string | null
          balance_due: number | null
          client_id: string | null
          created_at: string | null
          created_by: string | null
          currency: string | null
          discount_amount: number | null
          display_status: string | null
          due_date: string | null
          id: string | null
          invoice_number: string | null
          issue_date: string | null
          notes: string | null
          period_end: string | null
          period_start: string | null
          place_of_supply: string | null
          recurring_bill_id: string | null
          status: string | null
          subtotal: number | null
          tax_total: number | null
          terms: string | null
          total: number | null
          updated_at: string | null
          work_item_id: string | null
          workspace_id: string | null
        }
        Insert: {
          amount_paid?: number | null
          assigned_to?: string | null
          balance_due?: never
          client_id?: string | null
          created_at?: string | null
          created_by?: string | null
          currency?: string | null
          discount_amount?: number | null
          display_status?: never
          due_date?: string | null
          id?: string | null
          invoice_number?: string | null
          issue_date?: string | null
          notes?: string | null
          period_end?: string | null
          period_start?: string | null
          place_of_supply?: string | null
          recurring_bill_id?: string | null
          status?: string | null
          subtotal?: number | null
          tax_total?: number | null
          terms?: string | null
          total?: number | null
          updated_at?: string | null
          work_item_id?: string | null
          workspace_id?: string | null
        }
        Update: {
          amount_paid?: number | null
          assigned_to?: string | null
          balance_due?: never
          client_id?: string | null
          created_at?: string | null
          created_by?: string | null
          currency?: string | null
          discount_amount?: number | null
          display_status?: never
          due_date?: string | null
          id?: string | null
          invoice_number?: string | null
          issue_date?: string | null
          notes?: string | null
          period_end?: string | null
          period_start?: string | null
          place_of_supply?: string | null
          recurring_bill_id?: string | null
          status?: string | null
          subtotal?: number | null
          tax_total?: number | null
          terms?: string | null
          total?: number | null
          updated_at?: string | null
          work_item_id?: string | null
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_recurring_bill_id_fkey"
            columns: ["recurring_bill_id"]
            isOneToOne: false
            referencedRelation: "recurring_bills"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_work_item_id_fkey"
            columns: ["work_item_id"]
            isOneToOne: false
            referencedRelation: "work_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      find_duplicates: {
        Args: { p_ws: string; p_phone: string | null; p_email: string | null; p_exclude?: string | null }
        Returns: { kind: string; id: string; name: string; status: string; owner: string | null }[]
      }
      record_receipt: {
        Args: { p_workspace_id: string; p_receipt: Json; p_allocations?: Json }
        Returns: string
      }
      apply_advance: {
        Args: { p_invoice: string; p_amount: number }
        Returns: number
      }
      record_refund: {
        Args: { p_workspace_id: string; p_refund: Json }
        Returns: string
      }
      client_ledger: {
        Args: { p_client: string }
        Returns: { entry_date: string | null; entry_type: string; doc_id: string | null; number: string | null; details: string; debit: number; credit: number }[]
      }
      cash_book: {
        Args: { p_workspace_id: string; p_from: string; p_to: string; p_branch?: string | null }
        Returns: { method: Database["public"]["Enums"]["payment_mode"]; opening: number; money_in: number; money_out: number; closing: number }[]
      }
      mark_invoice_reminded: {
        Args: { p_invoice: string }
        Returns: undefined
      }
      share_quote: {
        Args: { p_quote: string }
        Returns: string
      }
      public_quote: {
        Args: { p_token: string }
        Returns: Json
      }
      public_quote_decide: {
        Args: { p_token: string; p_decision: string; p_name: string; p_signature?: string | null; p_reason?: string | null }
        Returns: string
      }
      public_quote_comment: {
        Args: { p_token: string; p_name: string; p_body: string }
        Returns: undefined
      }
      save_quote: {
        Args: { p_workspace_id: string; p_quote_id: string | null; p_header: Json; p_items: Json; p_mark_sent?: boolean }
        Returns: string
      }
      set_quote_status: {
        Args: { p_quote: string; p_status: string; p_reason?: string | null }
        Returns: undefined
      }
      convert_quote_to_invoice: {
        Args: { p_quote: string }
        Returns: string
      }
      copy_quote: {
        Args: { p_quote: string; p_doc_type?: string | null }
        Returns: string
      }
      gst_states: {
        Args: Record<PropertyKey, never>
        Returns: { code: string; name: string }[]
      }
      preview_document_number: {
        Args: { p_ws: string; p_type: string; p_branch?: string | null; p_date?: string | null }
        Returns: string
      }
      set_next_document_number: {
        Args: { p_ws: string; p_type: string; p_branch: string | null; p_next: number }
        Returns: string
      }
      company_record_file_limits: {
        Args: { p_ws: string }
        Returns: Json
      }
      renew_company_record: {
        Args: { p_id: string; p_new_expiry: string; p_amount?: number | null; p_note?: string | null }
        Returns: Database["public"]["Tables"]["company_records"]["Row"]
      }
      receive_lead_link: {
        Args: { p_items: Json; p_link_id: string; p_via?: string }
        Returns: Json
      }
      can_view_ad_reports: { Args: { ws: string }; Returns: boolean }
      set_ad_lead_route: {
        Args: { p_workspace_id: string; p_kind: string; p_origin_id: string; p_tab: string; p_campaign_id: string | null; p_clear?: boolean }
        Returns: number
      }
      ad_lead_sources: {
        Args: { p_workspace_id: string }
        Returns: { kind: string; origin_id: string; tab: string; name: string; leads: number; routed: boolean; campaign_id: string | null; untagged: number; created_at: string }[]
      }
      import_ad_spend: {
        Args: { p_workspace_id: string; p_file_name: string; p_rows: Json; p_gst_rate?: number; p_dry_run?: boolean }
        Returns: Json
      }
      undo_ad_spend_import: { Args: { p_import_id: string }; Returns: number }
      ad_report: {
        Args: { p_workspace_id: string; p_from: string; p_to: string; p_campaign?: string | null; p_platform?: string | null; p_branch?: string | null; p_basis_months?: number; p_target?: number | null }
        Returns: Json
      }
      lead_origins: { Args: { p_workspace_id: string }; Returns: Json }
      rotate_lead_link_token: { Args: { p_link_id: string }; Returns: string }
      start_lead_import: {
        Args: { p_workspace_id: string; p_file_name: string; p_source: string; p_assign: string; p_assignee: string | null; p_total: number }
        Returns: string
      }
      import_lead_rows: {
        Args: { p_import_id: string; p_rows: Json }
        Returns: Json
      }
      finish_lead_import: {
        Args: { p_import_id: string }
        Returns: Json
      }
      mark_notes_seen: {
        Args: { p_ids: string[] }
        Returns: undefined
      }
      mark_lead_import_undone: {
        Args: { p_import_id: string; p_removed: number }
        Returns: Json
      }
      admin_create_demo_workspace: {
        Args: { p_name?: string; p_owner_email?: string; p_owner_name?: string }
        Returns: Json
      }
      admin_create_workspace: {
        Args: {
          p_name: string
          p_owner_email?: string
          p_owner_name: string
          p_owner_phone?: string
          p_plan_id: string
          p_slug: string
          p_trial_days?: number
          p_valid_until?: string
        }
        Returns: Json
      }
      admin_start_support: {
        Args: { p_workspace_id: string }
        Returns: string
      }
      admin_end_support: {
        Args: never
        Returns: undefined
      }
      admin_log_support_view: {
        Args: { p_workspace_id: string }
        Returns: undefined
      }
      admin_set_wa_ai_addon: {
        Args: { p_workspace_id: string; p_on: boolean; p_price?: number; p_chat_limit?: number }
        Returns: undefined
      }
      wa_ai_addon_on: {
        Args: { p_workspace_id: string }
        Returns: boolean
      }
      admin_record_payment: {
        Args: {
          p_amount: number
          p_note?: string
          p_paid_on?: string
          p_payment_mode: Database["public"]["Enums"]["payment_mode"]
          p_period: Database["public"]["Enums"]["billing_period"]
          p_plan_id: string
          p_reference_no?: string
          p_workspace_id: string
        }
        Returns: Json
      }
      admin_update_subscription: {
        Args: {
          p_add_days?: number
          p_note?: string
          p_plan_id?: string
          p_state?: Database["public"]["Enums"]["subscription_state"]
          p_workspace_id: string
        }
        Returns: undefined
      }
      admin_workspace_overview: {
        Args: never
        Returns: {
          active_members: number
          pending_renewals: number
          status: string
          workspace_id: string
        }[]
      }
      approve_renewal: {
        Args: { p_admin_note?: string; p_request_id: string }
        Returns: Json
      }
      can_admin_write: {
        Args: { module?: string; ws: string }
        Returns: boolean
      }
      can_write: { Args: { module?: string; ws: string }; Returns: boolean }
      convert_lead_to_client: {
        Args: { p_create_work_item?: boolean; p_lead_id: string }
        Returns: Json
      }
      get_public_form: { Args: { p_slug: string }; Returns: Json }
      is_assigned_to_work_item: {
        Args: { p_work_item: string }
        Returns: boolean
      }
      is_platform_admin: { Args: never; Returns: boolean }
      is_workspace_admin: { Args: { ws: string }; Returns: boolean }
      is_workspace_member: { Args: { ws: string }; Returns: boolean }
      issue_access_pin: {
        Args: {
          p_email?: string
          p_full_name?: string
          p_phone?: string
          p_purpose: Database["public"]["Enums"]["pin_purpose"]
          p_role?: Database["public"]["Enums"]["member_role"]
          p_target_user_id?: string
          p_valid_days?: number
          p_workspace_id?: string
        }
        Returns: Json
      }
      issue_access_pin_retired: {
        Args: {
          p_email?: string
          p_purpose: Database["public"]["Enums"]["pin_purpose"]
          p_role?: Database["public"]["Enums"]["member_role"]
          p_target_user_id?: string
          p_valid_days?: number
          p_workspace_id?: string
        }
        Returns: Json
      }
      log_client_error: {
        Args: {
          p_app_version?: string
          p_message: string
          p_stack?: string
          p_url?: string
          p_user_agent?: string
          p_workspace_id?: string
        }
        Returns: undefined
      }
      member_role: {
        Args: { ws: string }
        Returns: Database["public"]["Enums"]["member_role"]
      }
      my_lead_lock: { Args: { p_workspace_id: string }; Returns: Json }
      team_lead_lock: {
        Args: { p_workspace_id: string }
        Returns: {
          overdue: number
          stuck: boolean
          unlocked_today: boolean
          user_id: string
        }[]
      }
      unlock_lead_lock: {
        Args: { p_user_id: string; p_workspace_id: string }
        Returns: undefined
      }
      my_inactive_companies: {
        Args: never
        Returns: {
          name: string
        }[]
      }
      pin_check: {
        Args: {
          p_client_key: string
          p_email: string
          p_pin: string
          p_purpose: Database["public"]["Enums"]["pin_purpose"]
        }
        Returns: Json
      }
      pin_consume: {
        Args: {
          p_client_key?: string
          p_email: string
          p_full_name?: string
          p_phone?: string
          p_pin_id: string
          p_user_id: string
        }
        Returns: Json
      }
      pin_record_failure: {
        Args: { p_client_key: string; p_email: string }
        Returns: undefined
      }
      public_site_info: { Args: never; Returns: Json }
      reject_renewal: {
        Args: { p_reason: string; p_request_id: string }
        Returns: undefined
      }
      revoke_access_pin: { Args: { p_pin_id: string }; Returns: undefined }
      set_my_lead_away: {
        Args: { p_away: boolean; p_workspace_id: string }
        Returns: undefined
      }
      run_recurring_billing: {
        Args: { p_workspace_id: string }
        Returns: number
      }
      save_push_subscription: {
        Args: { p_auth: string; p_device?: string; p_endpoint: string; p_p256dh: string }
        Returns: undefined
      }
      save_invoice: {
        Args: {
          p_header: Json
          p_invoice_id: string | null
          p_items: Json
          p_mark_sent?: boolean
          p_workspace_id: string
        }
        Returns: string
      }
      start_timer: {
        Args: {
          p_notes?: string
          p_work_item_id?: string
          p_workspace_id: string
        }
        Returns: string
      }
      stop_timer: {
        Args: { p_user_id?: string; p_workspace_id: string }
        Returns: undefined
      }
      submit_public_lead: {
        Args: {
          p_answers?: Json
          p_email?: string
          p_name: string
          p_phone: string
          p_slug: string
        }
        Returns: Json
      }
      wa_mark_read: {
        Args: { p_chat_id: string }
        Returns: undefined
      }
      wa_prepare_send: {
        Args: { p_body: string; p_chat_id: string }
        Returns: Json
      }
      wa_ai_test_context: {
        Args: { p_workspace_id: string }
        Returns: Json
      }
      wa_set_handler: {
        Args: { p_chat_id: string; p_handler: string }
        Returns: undefined
      }
      wa_set_chat_status: {
        Args: { p_chat_id: string; p_status: string }
        Returns: undefined
      }
      workspace_has_module: {
        Args: { module: string; ws: string }
        Returns: boolean
      }
      workspace_is_active: { Args: { ws: string }; Returns: boolean }
      workspace_status: { Args: { ws: string }; Returns: string }
      workspace_storage_bytes: {
        Args: { p_workspace_id: string }
        Returns: number
      }
    }
    Enums: {
      billing_period: "monthly" | "quarterly" | "half_yearly" | "yearly"
      member_role: "owner" | "admin" | "staff"
      payment_mode: "bank_transfer" | "upi" | "cheque" | "cash" | "card" | "other"
      pin_purpose: "signup" | "reset" | "platform_admin"
      request_status: "pending" | "approved" | "rejected"
      subscription_state: "trial" | "active" | "suspended"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      billing_period: ["monthly", "quarterly", "half_yearly", "yearly"],
      member_role: ["owner", "admin", "staff"],
      payment_mode: ["bank_transfer", "upi", "cheque", "cash", "card", "other"],
      pin_purpose: ["signup", "reset", "platform_admin"],
      request_status: ["pending", "approved", "rejected"],
      subscription_state: ["trial", "active", "suspended"],
    },
  },
} as const
