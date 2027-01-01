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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      approval_requests: {
        Row: {
          approved_by: string | null
          branch_id: string
          decided_at: string | null
          entity_id: string
          entity_type: string
          id: string
          organization_id: string
          requested_at: string
          requested_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          approved_by?: string | null
          branch_id: string
          decided_at?: string | null
          entity_id: string
          entity_type: string
          id?: string
          organization_id: string
          requested_at?: string
          requested_by?: string | null
          status?: string
        }
        Update: {
          approved_by?: string | null
          branch_id?: string
          decided_at?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          organization_id?: string
          requested_at?: string
          requested_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "approval_requests_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_requests_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_requests_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_requests_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          after_data: Json | null
          before_data: Json | null
          branch_id: string | null
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
          organization_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          branch_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
          organization_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          after_data?: Json | null
          before_data?: Json | null
          branch_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
          organization_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_log_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_log_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_accounts: {
        Row: {
          account_name: string
          account_number: string | null
          bank_code: string
          bank_name_ar: string
          bank_name_en: string
          branch_id: string
          currency_code: string
          gl_account_id: string
          iban: string | null
          id: string
          is_active: boolean
        }
        ComputedFields: never
        Insert: {
          account_name: string
          account_number?: string | null
          bank_code: string
          bank_name_ar: string
          bank_name_en: string
          branch_id: string
          currency_code: string
          gl_account_id: string
          iban?: string | null
          id?: string
          is_active?: boolean
        }
        Update: {
          account_name?: string
          account_number?: string | null
          bank_code?: string
          bank_name_ar?: string
          bank_name_en?: string
          branch_id?: string
          currency_code?: string
          gl_account_id?: string
          iban?: string | null
          id?: string
          is_active?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "bank_accounts_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_accounts_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "bank_accounts_gl_account_id_fkey"
            columns: ["gl_account_id"]
            isOneToOne: false
            referencedRelation: "chart_of_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_reconciliation_lines: {
        Row: {
          cash_document_id: string | null
          cash_transfer_id: string | null
          description: string | null
          id: string
          matched: boolean
          matched_at: string | null
          matched_by: string | null
          reconciliation_id: string
          statement_credit: number
          statement_debit: number
          statement_reference: string | null
          transaction_date: string
        }
        ComputedFields: never
        Insert: {
          cash_document_id?: string | null
          cash_transfer_id?: string | null
          description?: string | null
          id?: string
          matched?: boolean
          matched_at?: string | null
          matched_by?: string | null
          reconciliation_id: string
          statement_credit?: number
          statement_debit?: number
          statement_reference?: string | null
          transaction_date: string
        }
        Update: {
          cash_document_id?: string | null
          cash_transfer_id?: string | null
          description?: string | null
          id?: string
          matched?: boolean
          matched_at?: string | null
          matched_by?: string | null
          reconciliation_id?: string
          statement_credit?: number
          statement_debit?: number
          statement_reference?: string | null
          transaction_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_reconciliation_lines_cash_document_id_fkey"
            columns: ["cash_document_id"]
            isOneToOne: false
            referencedRelation: "cash_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_reconciliation_lines_cash_transfer_id_fkey"
            columns: ["cash_transfer_id"]
            isOneToOne: false
            referencedRelation: "cash_transfers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_reconciliation_lines_matched_by_fkey"
            columns: ["matched_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_reconciliation_lines_reconciliation_id_fkey"
            columns: ["reconciliation_id"]
            isOneToOne: false
            referencedRelation: "bank_reconciliations"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_reconciliations: {
        Row: {
          bank_account_id: string
          book_closing_balance: number | null
          completed_at: string | null
          created_at: string
          id: string
          notes: string | null
          prepared_by: string | null
          reconciliation_difference: number | null
          reviewed_by: string | null
          statement_closing_balance: number
          statement_date: string
          statement_opening_balance: number
          status: string
        }
        ComputedFields: never
        Insert: {
          bank_account_id: string
          book_closing_balance?: number | null
          completed_at?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          prepared_by?: string | null
          reconciliation_difference?: number | null
          reviewed_by?: string | null
          statement_closing_balance: number
          statement_date: string
          statement_opening_balance?: number
          status?: string
        }
        Update: {
          bank_account_id?: string
          book_closing_balance?: number | null
          completed_at?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          prepared_by?: string | null
          reconciliation_difference?: number | null
          reviewed_by?: string | null
          statement_closing_balance?: number
          statement_date?: string
          statement_opening_balance?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_reconciliations_bank_account_id_fkey"
            columns: ["bank_account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_reconciliations_prepared_by_fkey"
            columns: ["prepared_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_reconciliations_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      bom_lines: {
        Row: {
          bom_id: string
          conversion_to_base: number
          expected_waste_percent: number
          id: string
          material_product_id: string
          quantity: number
          source_unit_code: string | null
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          bom_id: string
          conversion_to_base?: number
          expected_waste_percent?: number
          id?: string
          material_product_id: string
          quantity: number
          source_unit_code?: string | null
          variant_id?: string | null
        }
        Update: {
          bom_id?: string
          conversion_to_base?: number
          expected_waste_percent?: number
          id?: string
          material_product_id?: string
          quantity?: number
          source_unit_code?: string | null
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bom_lines_bom_id_fkey"
            columns: ["bom_id"]
            isOneToOne: false
            referencedRelation: "boms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bom_lines_material_product_id_fkey"
            columns: ["material_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bom_lines_source_unit_code_fkey"
            columns: ["source_unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "bom_lines_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      boms: {
        Row: {
          id: string
          is_active: boolean
          output_quantity: number
          product_id: string
          variant_id: string | null
          version: number
        }
        Insert: {
          id?: string
          is_active?: boolean
          output_quantity?: number
          product_id: string
          variant_id?: string | null
          version?: number
        }
        Update: {
          id?: string
          is_active?: boolean
          output_quantity?: number
          product_id?: string
          variant_id?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "boms_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "boms_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      branches: {
        Row: {
          code: string
          created_at: string
          id: string
          is_active: boolean
          name_ar: string
          name_en: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          id?: string
          is_active?: boolean
          name_ar: string
          name_en: string
          organization_id: string
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name_ar?: string
          name_en?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "branches_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_boxes: {
        Row: {
          account_code: string
          branch_id: string
          currency_code: string
          gl_account_id: string
          id: string
          is_active: boolean
          name_ar: string
          name_en: string
        }
        ComputedFields: never
        Insert: {
          account_code: string
          branch_id: string
          currency_code: string
          gl_account_id: string
          id?: string
          is_active?: boolean
          name_ar: string
          name_en: string
        }
        Update: {
          account_code?: string
          branch_id?: string
          currency_code?: string
          gl_account_id?: string
          id?: string
          is_active?: boolean
          name_ar?: string
          name_en?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_boxes_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_boxes_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "cash_boxes_gl_account_id_fkey"
            columns: ["gl_account_id"]
            isOneToOne: false
            referencedRelation: "chart_of_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_document_return_allocations: {
        Row: {
          allocated_amount: number
          cash_document_id: string
          created_at: string
          id: string
          purchase_return_id: string | null
          sales_return_id: string | null
        }
        ComputedFields: never
        Insert: {
          allocated_amount: number
          cash_document_id: string
          created_at?: string
          id?: string
          purchase_return_id?: string | null
          sales_return_id?: string | null
        }
        Update: {
          allocated_amount?: number
          cash_document_id?: string
          created_at?: string
          id?: string
          purchase_return_id?: string | null
          sales_return_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cash_document_return_allocations_cash_document_id_fkey"
            columns: ["cash_document_id"]
            isOneToOne: false
            referencedRelation: "cash_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_document_return_allocations_purchase_return_id_fkey"
            columns: ["purchase_return_id"]
            isOneToOne: false
            referencedRelation: "purchase_returns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_document_return_allocations_sales_return_id_fkey"
            columns: ["sales_return_id"]
            isOneToOne: false
            referencedRelation: "sales_returns"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_document_allocations: {
        Row: {
          allocated_amount: number
          cash_document_id: string
          id: string
          invoice_document_id: string
        }
        ComputedFields: never
        Insert: {
          allocated_amount: number
          cash_document_id: string
          id?: string
          invoice_document_id: string
        }
        Update: {
          allocated_amount?: number
          cash_document_id?: string
          id?: string
          invoice_document_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_document_allocations_cash_document_id_fkey"
            columns: ["cash_document_id"]
            isOneToOne: false
            referencedRelation: "cash_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_document_allocations_invoice_document_id_fkey"
            columns: ["invoice_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_documents: {
        Row: {
          amount: number
          discount_amount: number
          approved_at: string | null
          approved_by: string | null
          bank_account_id: string | null
          branch_id: string
          cash_box_id: string | null
          created_at: string
          created_by: string | null
          currency_code: string
          document_date: string
          document_number: string
          document_type: string
          exchange_rate: number
          id: string
          journal_id: string | null
          notes: string | null
          organization_id: string
          party_id: string | null
          payment_method: string
          posted_at: string | null
          production_order_id: string | null
          reference_number: string | null
          status: string
          subcontract_job_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          discount_amount?: number
          approved_at?: string | null
          approved_by?: string | null
          bank_account_id?: string | null
          branch_id: string
          cash_box_id?: string | null
          created_at?: string
          created_by?: string | null
          currency_code: string
          document_date: string
          document_number: string
          document_type: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          notes?: string | null
          organization_id: string
          party_id?: string | null
          payment_method: string
          posted_at?: string | null
          production_order_id?: string | null
          reference_number?: string | null
          status?: string
          subcontract_job_id?: string | null
        }
        Update: {
          amount?: number
          discount_amount?: number
          approved_at?: string | null
          approved_by?: string | null
          bank_account_id?: string | null
          branch_id?: string
          cash_box_id?: string | null
          created_at?: string
          created_by?: string | null
          currency_code?: string
          document_date?: string
          document_number?: string
          document_type?: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          notes?: string | null
          organization_id?: string
          party_id?: string | null
          payment_method?: string
          posted_at?: string | null
          production_order_id?: string | null
          reference_number?: string | null
          status?: string
          subcontract_job_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cash_documents_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_documents_bank_account_id_fkey"
            columns: ["bank_account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_documents_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_documents_cash_box_id_fkey"
            columns: ["cash_box_id"]
            isOneToOne: false
            referencedRelation: "cash_boxes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_documents_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_documents_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "cash_documents_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_documents_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_documents_party_id_fkey"
            columns: ["party_id"]
            isOneToOne: false
            referencedRelation: "parties"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_transfers: {
        Row: {
          amount: number
          branch_id: string
          created_at: string
          created_by: string | null
          currency_code: string
          destination_bank_account_id: string | null
          destination_cash_box_id: string | null
          destination_type: string
          exchange_rate: number
          id: string
          journal_id: string | null
          notes: string | null
          organization_id: string
          posted_at: string | null
          reference_number: string | null
          source_bank_account_id: string | null
          source_cash_box_id: string | null
          source_type: string
          status: string
          transfer_date: string
          transfer_number: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          branch_id: string
          created_at?: string
          created_by?: string | null
          currency_code: string
          destination_bank_account_id?: string | null
          destination_cash_box_id?: string | null
          destination_type: string
          exchange_rate: number
          id?: string
          journal_id?: string | null
          notes?: string | null
          organization_id: string
          posted_at?: string | null
          reference_number?: string | null
          source_bank_account_id?: string | null
          source_cash_box_id?: string | null
          source_type: string
          status?: string
          transfer_date: string
          transfer_number: string
        }
        Update: {
          amount?: number
          branch_id?: string
          created_at?: string
          created_by?: string | null
          currency_code?: string
          destination_bank_account_id?: string | null
          destination_cash_box_id?: string | null
          destination_type?: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          notes?: string | null
          organization_id?: string
          posted_at?: string | null
          reference_number?: string | null
          source_bank_account_id?: string | null
          source_cash_box_id?: string | null
          source_type?: string
          status?: string
          transfer_date?: string
          transfer_number?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_transfers_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_transfers_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_transfers_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "cash_transfers_destination_bank_account_id_fkey"
            columns: ["destination_bank_account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_transfers_destination_cash_box_id_fkey"
            columns: ["destination_cash_box_id"]
            isOneToOne: false
            referencedRelation: "cash_boxes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_transfers_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_transfers_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_transfers_source_bank_account_id_fkey"
            columns: ["source_bank_account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_transfers_source_cash_box_id_fkey"
            columns: ["source_cash_box_id"]
            isOneToOne: false
            referencedRelation: "cash_boxes"
            referencedColumns: ["id"]
          },
        ]
      }
      cost_centers: {
        Row: {
          branch_id: string
          code: string
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          name_ar: string
          name_en: string | null
          organization_id: string
          parent_id: string | null
          updated_at: string
        }
        Insert: {
          branch_id: string
          code: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name_ar: string
          name_en?: string | null
          organization_id: string
          parent_id?: string | null
          updated_at?: string
        }
        Update: {
          branch_id?: string
          code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name_ar?: string
          name_en?: string | null
          organization_id?: string
          parent_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cost_centers_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cost_centers_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cost_centers_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cost_centers_parent_same_branch_fk"
            columns: ["parent_id", "branch_id", "organization_id"]
            isOneToOne: false
            referencedRelation: "cost_centers"
            referencedColumns: ["id", "branch_id", "organization_id"]
          },
        ]
      }
      chart_of_accounts: {
        Row: {
          account_code: string
          account_type: string
          allow_posting: boolean
          cash_flow_category: string
          created_at: string
          id: string
          is_active: boolean
          name_ar: string
          name_en: string
          normal_balance: string
          organization_id: string
          parent_account_id: string | null
        }
        ComputedFields: never
        Insert: {
          account_code: string
          account_type: string
          allow_posting?: boolean
          cash_flow_category?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name_ar: string
          name_en: string
          normal_balance: string
          organization_id: string
          parent_account_id?: string | null
        }
        Update: {
          account_code?: string
          account_type?: string
          allow_posting?: boolean
          cash_flow_category?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name_ar?: string
          name_en?: string
          normal_balance?: string
          organization_id?: string
          parent_account_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chart_of_accounts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chart_of_accounts_parent_account_id_fkey"
            columns: ["parent_account_id"]
            isOneToOne: false
            referencedRelation: "chart_of_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      colors: {
        Row: {
          created_at: string
          created_by: string | null
          hex_code: string | null
          id: string
          is_active: boolean
          name_ar: string
          name_en: string | null
          notes: string | null
          organization_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          hex_code?: string | null
          id?: string
          is_active?: boolean
          name_ar: string
          name_en?: string | null
          notes?: string | null
          organization_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          hex_code?: string | null
          id?: string
          is_active?: boolean
          name_ar?: string
          name_en?: string | null
          notes?: string | null
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "colors_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "colors_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      currencies: {
        Row: {
          code: string
          decimal_places: number
          is_active: boolean
          name_ar: string
          name_en: string
        }
        ComputedFields: never
        Insert: {
          code: string
          decimal_places?: number
          is_active?: boolean
          name_ar: string
          name_en: string
        }
        Update: {
          code?: string
          decimal_places?: number
          is_active?: boolean
          name_ar?: string
          name_en?: string
        }
        Relationships: []
      }
      document_lines: {
        Row: {
          discount_amount: number
          document_id: string
          id: string
          line_total: number
          legacy_source_item_name: string | null
          product_id: string
          quantity: number
          received_quantity: number | null
          accepted_quantity: number | null
          rejected_quantity: number | null
          unit_price: number
          unit_code: string | null
          conversion_to_base: number
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          discount_amount?: number
          document_id: string
          id?: string
          line_total?: number
          legacy_source_item_name?: string | null
          product_id: string
          quantity: number
          received_quantity?: number | null
          accepted_quantity?: number | null
          rejected_quantity?: number | null
          unit_price?: number
          unit_code?: string | null
          conversion_to_base?: number
          variant_id?: string | null
        }
        Update: {
          discount_amount?: number
          document_id?: string
          id?: string
          line_total?: number
          legacy_source_item_name?: string | null
          product_id?: string
          quantity?: number
          received_quantity?: number | null
          accepted_quantity?: number | null
          rejected_quantity?: number | null
          unit_price?: number
          unit_code?: string | null
          conversion_to_base?: number
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "document_lines_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_lines_unit_code_fkey"
            columns: ["unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "document_lines_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          branch_id: string
          created_at: string
          converted_invoice_id: string | null
          created_by: string | null
          currency_code: string
          due_date: string | null
          document_date: string
          document_number: string
          document_type: string
          exchange_rate: number
          freight_amount: number
          header_discount_amount: number
          header_discount_rate: number
          id: string
          notes: string | null
          organization_id: string
          party_id: string | null
          status: string
          tax_amount: number
          valid_until: string | null
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          branch_id: string
          created_at?: string
          converted_invoice_id?: string | null
          created_by?: string | null
          currency_code: string
          due_date?: string | null
          document_date: string
          document_number: string
          document_type: string
          exchange_rate?: number
          header_discount_amount?: number
          header_discount_rate?: number
          id?: string
          notes?: string | null
          organization_id: string
          party_id?: string | null
          status?: string
          tax_amount?: number
          valid_until?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          branch_id?: string
          created_at?: string
          converted_invoice_id?: string | null
          created_by?: string | null
          currency_code?: string
          due_date?: string | null
          document_date?: string
          document_number?: string
          document_type?: string
          exchange_rate?: number
          header_discount_amount?: number
          header_discount_rate?: number
          id?: string
          notes?: string | null
          organization_id?: string
          party_id?: string | null
          status?: string
          tax_amount?: number
          valid_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "documents_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_party_id_fkey"
            columns: ["party_id"]
            isOneToOne: false
            referencedRelation: "parties"
            referencedColumns: ["id"]
          },
        ]
      }
      exchange_rates: {
        Row: {
          created_at: string
          currency_code: string
          id: string
          rate_date: string
          rate_to_base: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          currency_code: string
          id?: string
          rate_date: string
          rate_to_base: number
        }
        Update: {
          created_at?: string
          currency_code?: string
          id?: string
          rate_date?: string
          rate_to_base?: number
        }
        Relationships: [
          {
            foreignKeyName: "exchange_rates_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
        ]
      }
      financial_periods: {
        Row: {
          closed_at: string | null
          closed_by: string | null
          end_date: string
          id: string
          organization_id: string
          period_code: string
          start_date: string
          status: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          closed_by?: string | null
          end_date: string
          id?: string
          organization_id: string
          period_code: string
          start_date: string
          status?: string
        }
        Update: {
          closed_at?: string | null
          closed_by?: string | null
          end_date?: string
          id?: string
          organization_id?: string
          period_code?: string
          start_date?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "financial_periods_closed_by_fkey"
            columns: ["closed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "financial_periods_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      journal_lines: {
        Row: {
          account_code: string
          account_id: string | null
          cost_center_id: string | null
          credit: number
          currency_code: string
          debit: number
          description: string | null
          exchange_rate: number
          id: string
          journal_id: string
          party_id: string | null
        }
        ComputedFields: never
        Insert: {
          account_code: string
          account_id?: string | null
          cost_center_id?: string | null
          credit?: number
          currency_code: string
          debit?: number
          description?: string | null
          exchange_rate?: number
          id?: string
          journal_id: string
          party_id?: string | null
        }
        Update: {
          account_code?: string
          account_id?: string | null
          cost_center_id?: string | null
          credit?: number
          currency_code?: string
          debit?: number
          description?: string | null
          exchange_rate?: number
          id?: string
          journal_id?: string
          party_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "journal_lines_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "chart_of_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "journal_lines_cost_center_id_fkey"
            columns: ["cost_center_id"]
            isOneToOne: false
            referencedRelation: "cost_centers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "journal_lines_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "journal_lines_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "journal_lines_party_id_fkey"
            columns: ["party_id"]
            isOneToOne: false
            referencedRelation: "parties"
            referencedColumns: ["id"]
          },
        ]
      }
      journals: {
        Row: {
          branch_id: string
          created_by: string | null
          description: string | null
          id: string
          journal_date: string
          journal_number: string
          organization_id: string
          posted_at: string | null
          reversal_of: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          created_by?: string | null
          description?: string | null
          id?: string
          journal_date: string
          journal_number: string
          organization_id: string
          posted_at?: string | null
          reversal_of?: string | null
          status?: string
        }
        Update: {
          branch_id?: string
          created_by?: string | null
          description?: string | null
          id?: string
          journal_date?: string
          journal_number?: string
          organization_id?: string
          posted_at?: string | null
          reversal_of?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "journals_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "journals_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "journals_reversal_of_fkey"
            columns: ["reversal_of"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "journals_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          address: string | null
          base_currency: string
          code: string
          created_at: string
          id: string
          name_ar: string
          name_en: string
          tax_number: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          base_currency?: string
          code: string
          created_at?: string
          id?: string
          name_ar: string
          name_en: string
          tax_number?: string | null
        }
        Update: {
          address?: string | null
          base_currency?: string
          code?: string
          created_at?: string
          id?: string
          name_ar?: string
          name_en?: string
          tax_number?: string | null
        }
        Relationships: []
      }
      parties: {
        Row: {
          address: string | null
          anonymization_reason: string | null
          anonymized_at: string | null
          anonymized_by: string | null
          created_at: string
          credit_limit: number
          email: string | null
          id: string
          is_active: boolean
          name_ar: string
          name_en: string | null
          organization_id: string
          party_code: string
          party_kind: string
          payment_terms_days: number
          phone: string | null
          phones: string[]
          tax_number: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          anonymization_reason?: string | null
          anonymized_at?: string | null
          anonymized_by?: string | null
          created_at?: string
          credit_limit?: number
          email?: string | null
          id?: string
          is_active?: boolean
          name_ar: string
          name_en?: string | null
          organization_id: string
          party_code: string
          party_kind: string
          payment_terms_days?: number
          phone?: string | null
          phones?: string[]
          tax_number?: string | null
        }
        Update: {
          address?: string | null
          anonymization_reason?: string | null
          anonymized_at?: string | null
          anonymized_by?: string | null
          created_at?: string
          credit_limit?: number
          email?: string | null
          id?: string
          is_active?: boolean
          name_ar?: string
          name_en?: string | null
          organization_id?: string
          party_code?: string
          party_kind?: string
          payment_terms_days?: number
          phone?: string | null
          phones?: string[]
          tax_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "parties_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      permissions: {
        Row: {
          code: string
          description_ar: string
          description_en: string
          id: string
        }
        ComputedFields: never
        Insert: {
          code: string
          description_ar: string
          description_en: string
          id?: string
        }
        Update: {
          code?: string
          description_ar?: string
          description_en?: string
          id?: string
        }
        Relationships: []
      }
      product_units: {
        Row: {
          conversion_to_base: number
          id: string
          is_base: boolean
          is_purchase_unit: boolean
          is_sales_unit: boolean
          product_id: string
          unit_code: string
        }
        ComputedFields: never
        Insert: {
          conversion_to_base: number
          id?: string
          is_base?: boolean
          is_purchase_unit?: boolean
          is_sales_unit?: boolean
          product_id: string
          unit_code: string
        }
        Update: {
          conversion_to_base?: number
          id?: string
          is_base?: boolean
          is_purchase_unit?: boolean
          is_sales_unit?: boolean
          product_id?: string
          unit_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_units_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_units_unit_code_fkey"
            columns: ["unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
        ]
      }
      product_variants: {
        Row: {
          attributes: NonNullable<Json>
          barcode: string | null
          color_code: string | null
          color_id: string | null
          id: string
          is_active: boolean
          product_id: string
          size_code: string | null
        }
        ComputedFields: never
        Insert: {
          attributes?: NonNullable<Json>
          barcode?: string | null
          color_code?: string | null
          color_id?: string | null
          id?: string
          is_active?: boolean
          product_id: string
          size_code?: string | null
        }
        Update: {
          attributes?: NonNullable<Json>
          barcode?: string | null
          color_code?: string | null
          color_id?: string | null
          id?: string
          is_active?: boolean
          product_id?: string
          size_code?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_variants_color_id_fkey"
            columns: ["color_id"]
            isOneToOne: false
            referencedRelation: "colors"
            referencedColumns: ["id"]
          },
        ]
      }
      production_cost_entries: {
        Row: {
          amount: number
          cost_date: string
          cost_type: string
          created_by: string | null
          currency_code: string
          description: string
          exchange_rate: number
          id: string
          journal_id: string | null
          production_order_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          cost_date: string
          cost_type: string
          created_by?: string | null
          currency_code: string
          description: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          production_order_id: string
        }
        Update: {
          amount?: number
          cost_date?: string
          cost_type?: string
          created_by?: string | null
          currency_code?: string
          description?: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          production_order_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "production_cost_entries_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_cost_entries_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "production_cost_entries_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_cost_entries_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "production_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      production_material_transactions: {
        Row: {
          conversion_to_base: number
          created_at: string
          created_by: string | null
          entered_quantity: number
          id: string
          movement_type: string
          notes: string | null
          product_id: string
          production_order_id: string
          production_order_material_id: string
          quantity: number
          source_unit_code: string
          stock_movement_id: string | null
          transaction_date: string
          unit_code: string
          unit_cost: number
          variant_id: string | null
          warehouse_id: string | null
        }
        ComputedFields: never
        Insert: {
          conversion_to_base?: number
          created_at?: string
          created_by?: string | null
          entered_quantity?: number
          id?: string
          movement_type: string
          notes?: string | null
          product_id: string
          production_order_id: string
          production_order_material_id: string
          quantity: number
          source_unit_code: string
          stock_movement_id?: string | null
          transaction_date?: string
          unit_code: string
          unit_cost?: number
          variant_id?: string | null
          warehouse_id?: string | null
        }
        Update: {
          conversion_to_base?: number
          created_at?: string
          created_by?: string | null
          entered_quantity?: number
          id?: string
          movement_type?: string
          notes?: string | null
          product_id?: string
          production_order_id?: string
          production_order_material_id?: string
          quantity?: number
          source_unit_code?: string
          stock_movement_id?: string | null
          transaction_date?: string
          unit_code?: string
          unit_cost?: number
          variant_id?: string | null
          warehouse_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "production_material_transacti_production_order_material_id_fkey"
            columns: ["production_order_material_id"]
            isOneToOne: false
            referencedRelation: "production_order_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_material_transactions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_material_transactions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_material_transactions_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_material_transactions_source_unit_code_fkey"
            columns: ["source_unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "production_material_transactions_stock_movement_id_fkey"
            columns: ["stock_movement_id"]
            isOneToOne: false
            referencedRelation: "stock_movements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_material_transactions_unit_code_fkey"
            columns: ["unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "production_material_transactions_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_material_transactions_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      production_operation_transactions: {
        Row: {
          contractor_party_id: string | null
          cost_amount: number
          created_at: string
          created_by: string | null
          currency_code: string
          exchange_rate: number
          id: string
          notes: string | null
          production_operation_id: string
          quantity: number
          rejected_quantity: number
          transaction_date: string
          transaction_type: string
          warehouse_id: string | null
        }
        ComputedFields: never
        Insert: {
          contractor_party_id?: string | null
          cost_amount?: number
          created_at?: string
          created_by?: string | null
          currency_code?: string
          exchange_rate?: number
          id?: string
          notes?: string | null
          production_operation_id: string
          quantity: number
          rejected_quantity?: number
          transaction_date?: string
          transaction_type: string
          warehouse_id?: string | null
        }
        Update: {
          contractor_party_id?: string | null
          cost_amount?: number
          created_at?: string
          created_by?: string | null
          currency_code?: string
          exchange_rate?: number
          id?: string
          notes?: string | null
          production_operation_id?: string
          quantity?: number
          rejected_quantity?: number
          transaction_date?: string
          transaction_type?: string
          warehouse_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "production_operation_transactions_contractor_party_id_fkey"
            columns: ["contractor_party_id"]
            isOneToOne: false
            referencedRelation: "parties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_operation_transactions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_operation_transactions_production_operation_id_fkey"
            columns: ["production_operation_id"]
            isOneToOne: false
            referencedRelation: "production_operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_operation_transactions_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      production_operations: {
        Row: {
          completed_quantity: number
          contractor_party_id: string | null
          dispatch_warehouse_id: string | null
          id: string
          name_ar: string
          name_en: string | null
          operation_code: string
          operation_type: string
          planned_quantity: number
          production_order_id: string | null
          subcontract_job_id: string | null
          rejected_quantity: number
          sent_quantity: number
          sequence_no: number
          service_notes: string | null
          stage_currency_code: string
          stage_discount: number
          stage_exchange_rate: number
          stage_unit_cost: number
          status: string
        }
        ComputedFields: never
        Insert: {
          completed_quantity?: number
          contractor_party_id?: string | null
          dispatch_warehouse_id?: string | null
          id?: string
          name_ar: string
          name_en?: string | null
          operation_code: string
          operation_type?: string
          planned_quantity?: number
          production_order_id?: string | null
          subcontract_job_id?: string | null
          rejected_quantity?: number
          sent_quantity?: number
          sequence_no: number
          service_notes?: string | null
          stage_currency_code?: string
          stage_discount?: number
          stage_exchange_rate?: number
          stage_unit_cost?: number
          status?: string
        }
        Update: {
          completed_quantity?: number
          contractor_party_id?: string | null
          dispatch_warehouse_id?: string | null
          id?: string
          name_ar?: string
          name_en?: string | null
          operation_code?: string
          operation_type?: string
          planned_quantity?: number
          production_order_id?: string | null
          subcontract_job_id?: string | null
          rejected_quantity?: number
          sent_quantity?: number
          sequence_no?: number
          service_notes?: string | null
          stage_currency_code?: string
          stage_discount?: number
          stage_exchange_rate?: number
          stage_unit_cost?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "production_operations_contractor_party_id_fkey"
            columns: ["contractor_party_id"]
            isOneToOne: false
            referencedRelation: "parties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_operations_dispatch_warehouse_id_fkey"
            columns: ["dispatch_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_operations_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_operations_subcontract_job_id_fkey"
            columns: ["subcontract_job_id"]
            isOneToOne: false
            referencedRelation: "subcontract_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      production_order_materials: {
        Row: {
          consumed_quantity: number
          conversion_to_base: number
          id: string
          issued_quantity: number
          material_product_id: string
          planned_quantity: number
          production_order_id: string
          returned_quantity: number
          source_unit_code: string | null
          unit_code: string
          unit_cost: number
          variant_id: string | null
          waste_quantity: number
        }
        ComputedFields: never
        Insert: {
          consumed_quantity?: number
          conversion_to_base?: number
          id?: string
          issued_quantity?: number
          material_product_id: string
          planned_quantity: number
          production_order_id: string
          returned_quantity?: number
          source_unit_code?: string | null
          unit_code: string
          unit_cost?: number
          variant_id?: string | null
          waste_quantity?: number
        }
        Update: {
          consumed_quantity?: number
          conversion_to_base?: number
          id?: string
          issued_quantity?: number
          material_product_id?: string
          planned_quantity?: number
          production_order_id?: string
          returned_quantity?: number
          source_unit_code?: string | null
          unit_code?: string
          unit_cost?: number
          variant_id?: string | null
          waste_quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "production_order_materials_material_product_id_fkey"
            columns: ["material_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_order_materials_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_order_materials_source_unit_code_fkey"
            columns: ["source_unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "production_order_materials_unit_code_fkey"
            columns: ["unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "production_order_materials_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      production_orders: {
        Row: {
          bom_id: string | null
          branch_id: string
          created_at: string
          id: string
          manufacturing_unit_cost: number
          notes: string | null
          order_number: string
          organization_id: string
          planned_end: string | null
          planned_quantity: number
          planned_start: string | null
          produced_quantity: number
          rejected_quantity: number
          product_id: string
          variant_id: string | null
          status: string
        }
        Insert: {
          bom_id?: string | null
          branch_id: string
          created_at?: string
          id?: string
          manufacturing_unit_cost?: number
          notes?: string | null
          order_number: string
          organization_id: string
          planned_end?: string | null
          planned_quantity: number
          planned_start?: string | null
          produced_quantity?: number
          rejected_quantity?: number
          product_id: string
          variant_id?: string | null
          status?: string
        }
        Update: {
          bom_id?: string | null
          branch_id?: string
          created_at?: string
          id?: string
          manufacturing_unit_cost?: number
          notes?: string | null
          order_number?: string
          organization_id?: string
          planned_end?: string | null
          planned_quantity?: number
          planned_start?: string | null
          produced_quantity?: number
          rejected_quantity?: number
          product_id?: string
          variant_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "production_orders_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_orders_bom_id_fkey"
            columns: ["bom_id"]
            isOneToOne: false
            referencedRelation: "boms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_orders_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_orders_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_orders_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      production_receipts: {
        Row: {
          accepted_quantity: number
          created_at: string
          created_by: string | null
          id: string
          journal_id: string | null
          manufacturing_cost_journal_id: string | null
          notes: string | null
          product_id: string
          production_order_id: string
          receipt_date: string
          received_quantity: number
          rejected_quantity: number
          stock_movement_id: string | null
          scrap_journal_id: string | null
          unit_cost: number
          variant_id: string | null
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_quantity: number
          created_at?: string
          created_by?: string | null
          id?: string
          journal_id?: string | null
          manufacturing_cost_journal_id?: string | null
          notes?: string | null
          product_id: string
          production_order_id: string
          receipt_date: string
          received_quantity: number
          rejected_quantity?: number
          stock_movement_id?: string | null
          scrap_journal_id?: string | null
          unit_cost?: number
          variant_id?: string | null
          warehouse_id: string
        }
        Update: {
          accepted_quantity?: number
          created_at?: string
          created_by?: string | null
          id?: string
          journal_id?: string | null
          manufacturing_cost_journal_id?: string | null
          notes?: string | null
          product_id?: string
          production_order_id?: string
          receipt_date?: string
          received_quantity?: number
          rejected_quantity?: number
          stock_movement_id?: string | null
          scrap_journal_id?: string | null
          unit_cost?: number
          variant_id?: string | null
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "production_receipts_scrap_journal_id_fkey"
            columns: ["scrap_journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_receipts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_receipts_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_receipts_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_receipts_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_receipts_stock_movement_id_fkey"
            columns: ["stock_movement_id"]
            isOneToOne: false
            referencedRelation: "stock_movements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_receipts_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_receipts_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          barcode: string | null
          base_unit: string
          created_at: string
          default_warehouse_id: string | null
          has_colors: boolean
          id: string
          is_active: boolean
          name_ar: string
          name_en: string | null
          organization_id: string
          product_kind: string
          reorder_level: number
          sku: string
        }
        ComputedFields: never
        Insert: {
          barcode?: string | null
          base_unit: string
          created_at?: string
          default_warehouse_id?: string | null
          has_colors?: boolean
          id?: string
          is_active?: boolean
          name_ar: string
          name_en?: string | null
          organization_id: string
          product_kind: string
          reorder_level?: number
          sku: string
        }
        Update: {
          barcode?: string | null
          base_unit?: string
          created_at?: string
          default_warehouse_id?: string | null
          has_colors?: boolean
          id?: string
          is_active?: boolean
          name_ar?: string
          name_en?: string | null
          organization_id?: string
          product_kind?: string
          reorder_level?: number
          sku?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_default_warehouse_id_fkey"
            columns: ["default_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string
          email: string | null
          email_confirmed: boolean
          id: string
          is_active: boolean
          preferred_language: string
          ui_preferences: Json
          username: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name: string
          email?: string | null
          email_confirmed?: boolean
          id: string
          is_active?: boolean
          preferred_language?: string
          ui_preferences?: Json
          username?: string | null
        }
        Update: {
          created_at?: string
          display_name?: string
          email?: string | null
          email_confirmed?: boolean
          id?: string
          is_active?: boolean
          preferred_language?: string
          ui_preferences?: Json
          username?: string | null
        }
        Relationships: []
      }
      purchase_invoice_allocations: {
        Row: {
          created_at: string
          id: string
          invoice_line_id: string
          quantity: number
          receipt_line_id: string | null
          unit_cost: number | null
          unit_code: string | null
          conversion_to_base: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          invoice_line_id: string
          quantity: number
          receipt_line_id?: string | null
          unit_cost?: number | null
          unit_code?: string | null
          conversion_to_base?: number | null
        }
        Update: {
          created_at?: string
          id?: string
          invoice_line_id?: string
          quantity?: number
          receipt_line_id?: string | null
          unit_cost?: number | null
          unit_code?: string | null
          conversion_to_base?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_invoice_allocations_invoice_line_id_fkey"
            columns: ["invoice_line_id"]
            isOneToOne: false
            referencedRelation: "document_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_invoice_allocations_receipt_line_id_fkey"
            columns: ["receipt_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_receipt_lines"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_invoices: {
        Row: {
          created_at: string
          document_id: string
          journal_id: string | null
          posted_at: string | null
          purchase_order_id: string | null
          warehouse_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_id: string
          journal_id?: string | null
          posted_at?: string | null
          purchase_order_id?: string | null
          warehouse_id?: string | null
        }
        Update: {
          created_at?: string
          document_id?: string
          journal_id?: string | null
          posted_at?: string | null
          purchase_order_id?: string | null
          warehouse_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_invoices_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_invoices_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_invoices_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_receipt_lines: {
        Row: {
          accepted_quantity: number
          conversion_to_base: number
          id: string
          notes: string | null
          product_id: string
          purchase_order_line_id: string
          receipt_id: string
          received_quantity: number
          rejected_quantity: number
          unit_code: string
          unit_cost: number
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_quantity: number
          conversion_to_base?: number
          id?: string
          notes?: string | null
          product_id: string
          purchase_order_line_id: string
          receipt_id: string
          received_quantity: number
          rejected_quantity: number
          unit_code: string
          unit_cost: number
          variant_id?: string | null
        }
        Update: {
          accepted_quantity?: number
          conversion_to_base?: number
          id?: string
          notes?: string | null
          product_id?: string
          purchase_order_line_id?: string
          receipt_id?: string
          received_quantity?: number
          rejected_quantity?: number
          unit_code?: string
          unit_cost?: number
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_receipt_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_receipt_lines_purchase_order_line_id_fkey"
            columns: ["purchase_order_line_id"]
            isOneToOne: false
            referencedRelation: "document_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_receipt_lines_receipt_id_fkey"
            columns: ["receipt_id"]
            isOneToOne: false
            referencedRelation: "purchase_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_receipt_lines_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_receipts: {
        Row: {
          branch_id: string
          created_at: string
          id: string
          notes: string | null
          organization_id: string
          posted_at: string | null
          purchase_order_id: string
          receipt_date: string
          receipt_number: string
          received_by: string | null
          status: string
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          created_at?: string
          id?: string
          notes?: string | null
          organization_id: string
          posted_at?: string | null
          purchase_order_id: string
          receipt_date: string
          receipt_number: string
          received_by?: string | null
          status?: string
          warehouse_id: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          id?: string
          notes?: string | null
          organization_id?: string
          posted_at?: string | null
          purchase_order_id?: string
          receipt_date?: string
          receipt_number?: string
          received_by?: string | null
          status?: string
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_receipts_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_receipts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_receipts_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_receipts_received_by_fkey"
            columns: ["received_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_receipts_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          permission_id: string
          role_id: string
        }
        ComputedFields: never
        Insert: {
          permission_id: string
          role_id: string
        }
        Update: {
          permission_id?: string
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_id_fkey"
            columns: ["permission_id"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "role_permissions_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      roles: {
        Row: {
          code: string
          id: string
          name_ar: string
          name_en: string
        }
        ComputedFields: never
        Insert: {
          code: string
          id?: string
          name_ar: string
          name_en: string
        }
        Update: {
          code?: string
          id?: string
          name_ar?: string
          name_en?: string
        }
        Relationships: []
      }
      sales_deliveries: {
        Row: {
          branch_id: string
          created_at: string
          created_by: string | null
          delivery_date: string
          delivery_number: string
          id: string
          notes: string | null
          organization_id: string
          posted_at: string | null
          sales_order_id: string
          status: string
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          created_at?: string
          created_by?: string | null
          delivery_date: string
          delivery_number: string
          id?: string
          notes?: string | null
          organization_id: string
          posted_at?: string | null
          sales_order_id: string
          status?: string
          warehouse_id: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          created_by?: string | null
          delivery_date?: string
          delivery_number?: string
          id?: string
          notes?: string | null
          organization_id?: string
          posted_at?: string | null
          sales_order_id?: string
          status?: string
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_deliveries_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_deliveries_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_deliveries_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_deliveries_sales_order_id_fkey"
            columns: ["sales_order_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_deliveries_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_delivery_costs: {
        Row: {
          created_at: string
          quantity: number
          sales_delivery_id: string
          sales_delivery_line_id: string
          total_cost: number
          unit_cost: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          quantity: number
          sales_delivery_id: string
          sales_delivery_line_id: string
          total_cost: number
          unit_cost: number
        }
        Update: {
          created_at?: string
          quantity?: number
          sales_delivery_id?: string
          sales_delivery_line_id?: string
          total_cost?: number
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "sales_delivery_costs_sales_delivery_id_fkey"
            columns: ["sales_delivery_id"]
            isOneToOne: false
            referencedRelation: "sales_deliveries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_delivery_costs_sales_delivery_line_id_fkey"
            columns: ["sales_delivery_line_id"]
            isOneToOne: true
            referencedRelation: "sales_delivery_lines"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_delivery_lines: {
        Row: {
          created_at: string
          delivery_id: string
          id: string
          quantity: number
          sales_order_line_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delivery_id: string
          id?: string
          quantity: number
          sales_order_line_id: string
        }
        Update: {
          created_at?: string
          delivery_id?: string
          id?: string
          quantity?: number
          sales_order_line_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_delivery_lines_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "sales_deliveries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_delivery_lines_sales_order_line_id_fkey"
            columns: ["sales_order_line_id"]
            isOneToOne: false
            referencedRelation: "document_lines"
            referencedColumns: ["id"]
          },
        ]
      }

      sales_returns: {
        Row: {
          branch_id: string
          created_at: string
          created_by: string | null
          currency_code: string
          exchange_rate: number
          id: string
          journal_id: string | null
          notes: string | null
          organization_id: string
          party_id: string
          posted_at: string | null
          reason: string | null
          return_date: string
          return_number: string
          sales_invoice_document_id: string
          status: string
          total_amount: number
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          created_at?: string
          created_by?: string | null
          currency_code: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          notes?: string | null
          organization_id: string
          party_id: string
          posted_at?: string | null
          reason?: string | null
          return_date: string
          return_number: string
          sales_invoice_document_id: string
          status?: string
          total_amount?: number
          warehouse_id: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          created_by?: string | null
          currency_code?: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          notes?: string | null
          organization_id?: string
          party_id?: string
          posted_at?: string | null
          reason?: string | null
          return_date?: string
          return_number?: string
          sales_invoice_document_id?: string
          status?: string
          total_amount?: number
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sales_returns_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_returns_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_returns_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_returns_party_id_fkey"
            columns: ["party_id"]
            isOneToOne: false
            referencedRelation: "parties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_returns_sales_invoice_document_id_fkey"
            columns: ["sales_invoice_document_id"]
            isOneToOne: false
            referencedRelation: "sales_invoices"
            referencedColumns: ["document_id"]
          },
          {
            foreignKeyName: "sales_returns_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_return_lines: {
        Row: {
          accepted_quantity: number
          base_quantity: number
          conversion_to_base: number
          unit_code: string | null
          created_at: string
          delivery_line_id: string | null
          id: string
          line_total: number
          notes: string | null
          product_id: string
          rejected_quantity: number
          returned_quantity: number
          sales_invoice_allocation_id: string
          sales_return_id: string
          stock_movement_id: string | null
          unit_cost: number
          unit_price: number
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_quantity: number
          base_quantity?: number
          conversion_to_base?: number
          unit_code?: string | null
          created_at?: string
          delivery_line_id?: string | null
          id?: string
          line_total: number
          notes?: string | null
          product_id: string
          rejected_quantity: number
          returned_quantity: number
          sales_invoice_allocation_id: string
          sales_return_id: string
          stock_movement_id?: string | null
          unit_cost: number
          unit_price: number
          variant_id?: string | null
        }
        Update: {
          accepted_quantity?: number
          base_quantity?: number
          conversion_to_base?: number
          unit_code?: string | null
          created_at?: string
          delivery_line_id?: string | null
          id?: string
          line_total?: number
          notes?: string | null
          product_id?: string
          rejected_quantity?: number
          returned_quantity?: number
          sales_invoice_allocation_id?: string
          sales_return_id?: string
          stock_movement_id?: string | null
          unit_cost?: number
          unit_price?: number
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sales_return_lines_delivery_line_id_fkey"
            columns: ["delivery_line_id"]
            isOneToOne: false
            referencedRelation: "sales_delivery_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_return_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_return_lines_sales_invoice_allocation_id_fkey"
            columns: ["sales_invoice_allocation_id"]
            isOneToOne: false
            referencedRelation: "sales_invoice_allocations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_return_lines_sales_return_id_fkey"
            columns: ["sales_return_id"]
            isOneToOne: false
            referencedRelation: "sales_returns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_return_lines_stock_movement_id_fkey"
            columns: ["stock_movement_id"]
            isOneToOne: false
            referencedRelation: "stock_movements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_return_lines_unit_code_fkey"
            columns: ["unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "sales_return_lines_unit_code_fkey"
            columns: ["unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "sales_return_lines_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_returns: {
        Row: {
          branch_id: string
          created_at: string
          created_by: string | null
          currency_code: string
          exchange_rate: number
          id: string
          journal_id: string | null
          notes: string | null
          organization_id: string
          party_id: string
          posted_at: string | null
          purchase_invoice_document_id: string
          reason: string | null
          return_date: string
          return_number: string
          status: string
          total_amount: number
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          created_at?: string
          created_by?: string | null
          currency_code: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          notes?: string | null
          organization_id: string
          party_id: string
          posted_at?: string | null
          purchase_invoice_document_id: string
          reason?: string | null
          return_date: string
          return_number: string
          status?: string
          total_amount?: number
          warehouse_id: string
        }
        Update: {
          branch_id?: string
          created_at?: string
          created_by?: string | null
          currency_code?: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          notes?: string | null
          organization_id?: string
          party_id?: string
          posted_at?: string | null
          purchase_invoice_document_id?: string
          reason?: string | null
          return_date?: string
          return_number?: string
          status?: string
          total_amount?: number
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_returns_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_returns_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_returns_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_returns_party_id_fkey"
            columns: ["party_id"]
            isOneToOne: false
            referencedRelation: "parties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_returns_purchase_invoice_document_id_fkey"
            columns: ["purchase_invoice_document_id"]
            isOneToOne: false
            referencedRelation: "purchase_invoices"
            referencedColumns: ["document_id"]
          },
          {
            foreignKeyName: "purchase_returns_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_return_lines: {
        Row: {
          base_quantity: number
          conversion_to_base: number
          created_at: string
          id: string
          line_total: number
          notes: string | null
          product_id: string
          purchase_invoice_allocation_id: string
          purchase_return_id: string
          receipt_line_id: string | null
          returned_quantity: number
          stock_movement_id: string | null
          unit_code: string
          unit_cost: number
          unit_price: number
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          base_quantity: number
          conversion_to_base: number
          created_at?: string
          id?: string
          line_total: number
          notes?: string | null
          product_id: string
          purchase_invoice_allocation_id: string
          purchase_return_id: string
          receipt_line_id?: string | null
          returned_quantity: number
          stock_movement_id?: string | null
          unit_code: string
          unit_cost: number
          unit_price: number
          variant_id?: string | null
        }
        Update: {
          base_quantity?: number
          conversion_to_base?: number
          created_at?: string
          id?: string
          line_total?: number
          notes?: string | null
          product_id?: string
          purchase_invoice_allocation_id?: string
          purchase_return_id?: string
          receipt_line_id?: string | null
          returned_quantity?: number
          stock_movement_id?: string | null
          unit_code?: string
          unit_cost?: number
          unit_price?: number
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_return_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_return_lines_purchase_invoice_allocation_id_fkey"
            columns: ["purchase_invoice_allocation_id"]
            isOneToOne: false
            referencedRelation: "purchase_invoice_allocations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_return_lines_purchase_return_id_fkey"
            columns: ["purchase_return_id"]
            isOneToOne: false
            referencedRelation: "purchase_returns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_return_lines_receipt_line_id_fkey"
            columns: ["receipt_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_receipt_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_return_lines_stock_movement_id_fkey"
            columns: ["stock_movement_id"]
            isOneToOne: false
            referencedRelation: "stock_movements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_return_lines_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }

      sales_invoice_allocations: {
        Row: {
          created_at: string
          delivery_line_id: string | null
          unit_cost: number | null
          id: string
          invoice_line_id: string
          quantity: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delivery_line_id?: string | null
          unit_cost?: number | null
          id?: string
          invoice_line_id: string
          quantity: number
        }
        Update: {
          created_at?: string
          delivery_line_id?: string | null
          unit_cost?: number | null
          id?: string
          invoice_line_id?: string
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "sales_invoice_allocations_delivery_line_id_fkey"
            columns: ["delivery_line_id"]
            isOneToOne: false
            referencedRelation: "sales_delivery_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_invoice_allocations_invoice_line_id_fkey"
            columns: ["invoice_line_id"]
            isOneToOne: false
            referencedRelation: "document_lines"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_invoices: {
        Row: {
          created_at: string
          document_id: string
          journal_id: string | null
          posted_at: string | null
          sales_order_id: string | null
          warehouse_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_id: string
          journal_id?: string | null
          posted_at?: string | null
          sales_order_id?: string | null
          warehouse_id?: string | null
        }
        Update: {
          created_at?: string
          document_id?: string
          journal_id?: string | null
          posted_at?: string | null
          sales_order_id?: string | null
          warehouse_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sales_invoices_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_invoices_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_invoices_sales_order_id_fkey"
            columns: ["sales_order_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_count_lines: {
        Row: {
          counted_quantity: number | null
          id: string
          notes: string | null
          product_id: string
          stock_count_id: string
          system_quantity: number
          unit_code: string | null
          unit_cost: number
          variance_quantity: number | null
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          counted_quantity?: number | null
          id?: string
          notes?: string | null
          product_id: string
          stock_count_id: string
          system_quantity?: number
          unit_code?: string | null
          unit_cost?: number
          variance_quantity?: never
          variant_id?: string | null
        }
        Update: {
          counted_quantity?: number | null
          id?: string
          notes?: string | null
          product_id?: string
          stock_count_id?: string
          system_quantity?: number
          unit_code?: string | null
          unit_cost?: number
          variance_quantity?: never
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_count_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_count_lines_stock_count_id_fkey"
            columns: ["stock_count_id"]
            isOneToOne: false
            referencedRelation: "stock_counts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_count_lines_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_counts: {
        Row: {
          approved_by: string | null
          branch_id: string
          count_date: string
          count_number: string
          counted_by: string | null
          created_at: string
          id: string
          journal_id: string | null
          notes: string | null
          organization_id: string
          posted_at: string | null
          status: string
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          approved_by?: string | null
          branch_id: string
          count_date: string
          count_number: string
          counted_by?: string | null
          created_at?: string
          id?: string
          journal_id?: string | null
          notes?: string | null
          organization_id: string
          posted_at?: string | null
          status?: string
          warehouse_id: string
        }
        Update: {
          approved_by?: string | null
          branch_id?: string
          count_date?: string
          count_number?: string
          counted_by?: string | null
          created_at?: string
          id?: string
          journal_id?: string | null
          notes?: string | null
          organization_id?: string
          posted_at?: string | null
          status?: string
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_counts_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_counts_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_counts_counted_by_fkey"
            columns: ["counted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_counts_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_counts_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_counts_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_movements: {
        Row: {
          branch_id: string
          conversion_to_base: number | null
          created_by: string | null
          entered_quantity: number | null
          id: string
          journal_id: string | null
          movement_date: string
          movement_type: string
          organization_id: string
          product_id: string
          production_order_id: string | null
          production_order_material_id: string | null
          production_receipt_id: string | null
          purchase_receipt_id: string | null
          purchase_receipt_line_id: string | null
          purchase_return_id: string | null
          purchase_return_line_id: string | null
          sales_return_id: string | null
          sales_return_line_id: string | null
          quantity_in: number
          quantity_out: number
          source_document_id: string | null
          stock_count_id: string | null
          stock_count_line_id: string | null
          subcontract_job_id: string | null
          subcontract_job_material_id: string | null
          subcontract_job_receipt_id: string | null
          transfer_id: string | null
          transfer_line_id: string | null
          unit_code: string | null
          unit_cost: number
          variant_id: string | null
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          conversion_to_base?: number | null
          created_by?: string | null
          entered_quantity?: number | null
          id?: string
          journal_id?: string | null
          movement_date?: string
          movement_type: string
          organization_id: string
          product_id: string
          production_order_id?: string | null
          production_order_material_id?: string | null
          production_receipt_id?: string | null
          purchase_receipt_id?: string | null
          purchase_receipt_line_id?: string | null
          purchase_return_id?: string | null
          purchase_return_line_id?: string | null
          sales_return_id?: string | null
          sales_return_line_id?: string | null
          quantity_in?: number
          quantity_out?: number
          source_document_id?: string | null
          stock_count_id?: string | null
          stock_count_line_id?: string | null
          subcontract_job_id?: string | null
          subcontract_job_material_id?: string | null
          subcontract_job_receipt_id?: string | null
          transfer_id?: string | null
          transfer_line_id?: string | null
          unit_code?: string | null
          unit_cost?: number
          variant_id?: string | null
          warehouse_id: string
        }
        Update: {
          branch_id?: string
          conversion_to_base?: number | null
          created_by?: string | null
          entered_quantity?: number | null
          id?: string
          journal_id?: string | null
          movement_date?: string
          movement_type?: string
          organization_id?: string
          product_id?: string
          production_order_id?: string | null
          production_order_material_id?: string | null
          purchase_receipt_id?: string | null
          purchase_receipt_line_id?: string | null
          production_receipt_id?: string | null
          purchase_return_id?: string | null
          purchase_return_line_id?: string | null
          sales_return_id?: string | null
          sales_return_line_id?: string | null
          quantity_in?: number
          quantity_out?: number
          source_document_id?: string | null
          stock_count_id?: string | null
          stock_count_line_id?: string | null
          subcontract_job_id?: string | null
          subcontract_job_material_id?: string | null
          transfer_id?: string | null
          transfer_line_id?: string | null
          unit_code?: string | null
          unit_cost?: number
          variant_id?: string | null
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_production_receipt_id_fkey"
            columns: ["production_receipt_id"]
            isOneToOne: false
            referencedRelation: "production_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_purchase_return_id_fkey"
            columns: ["purchase_return_id"]
            isOneToOne: false
            referencedRelation: "purchase_returns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_purchase_return_line_id_fkey"
            columns: ["purchase_return_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_return_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_sales_return_id_fkey"
            columns: ["sales_return_id"]
            isOneToOne: false
            referencedRelation: "sales_returns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_sales_return_line_id_fkey"
            columns: ["sales_return_line_id"]
            isOneToOne: false
            referencedRelation: "sales_return_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_production_order_id_fkey"
            columns: ["production_order_id"]
            isOneToOne: false
            referencedRelation: "production_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_production_order_material_id_fkey"
            columns: ["production_order_material_id"]
            isOneToOne: false
            referencedRelation: "production_order_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_purchase_receipt_id_fkey"
            columns: ["purchase_receipt_id"]
            isOneToOne: false
            referencedRelation: "purchase_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_purchase_receipt_line_id_fkey"
            columns: ["purchase_receipt_line_id"]
            isOneToOne: false
            referencedRelation: "purchase_receipt_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_source_document_id_fkey"
            columns: ["source_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_stock_count_id_fkey"
            columns: ["stock_count_id"]
            isOneToOne: false
            referencedRelation: "stock_counts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_stock_count_line_id_fkey"
            columns: ["stock_count_line_id"]
            isOneToOne: false
            referencedRelation: "stock_count_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_subcontract_job_id_fkey"
            columns: ["subcontract_job_id"]
            isOneToOne: false
            referencedRelation: "subcontract_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_subcontract_job_material_id_fkey"
            columns: ["subcontract_job_material_id"]
            isOneToOne: false
            referencedRelation: "subcontract_job_materials"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_subcontract_job_receipt_id_fkey"
            columns: ["subcontract_job_receipt_id"]
            isOneToOne: false
            referencedRelation: "subcontract_job_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_transfer_id_fkey"
            columns: ["transfer_id"]
            isOneToOne: false
            referencedRelation: "stock_transfers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_transfer_line_id_fkey"
            columns: ["transfer_line_id"]
            isOneToOne: false
            referencedRelation: "stock_transfer_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_unit_code_fkey"
            columns: ["unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "stock_movements_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_transfer_lines: {
        Row: {
          base_quantity: number | null
          conversion_to_base: number
          entered_quantity: number
          id: string
          notes: string | null
          product_id: string
          transfer_id: string
          unit_code: string
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          base_quantity?: never
          conversion_to_base: number
          entered_quantity: number
          id?: string
          notes?: string | null
          product_id: string
          transfer_id: string
          unit_code: string
          variant_id?: string | null
        }
        Update: {
          base_quantity?: never
          conversion_to_base?: number
          entered_quantity?: number
          id?: string
          notes?: string | null
          product_id?: string
          transfer_id?: string
          unit_code?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_transfer_lines_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfer_lines_transfer_id_fkey"
            columns: ["transfer_id"]
            isOneToOne: false
            referencedRelation: "stock_transfers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfer_lines_unit_code_fkey"
            columns: ["unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "stock_transfer_lines_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_transfers: {
        Row: {
          approved_by: string | null
          branch_id: string
          created_at: string
          created_by: string | null
          destination_warehouse_id: string
          id: string
          notes: string | null
          organization_id: string
          posted_at: string | null
          source_warehouse_id: string
          status: string
          transfer_date: string
          transfer_number: string
        }
        ComputedFields: never
        Insert: {
          approved_by?: string | null
          branch_id: string
          created_at?: string
          created_by?: string | null
          destination_warehouse_id: string
          id?: string
          notes?: string | null
          organization_id: string
          posted_at?: string | null
          source_warehouse_id: string
          status?: string
          transfer_date: string
          transfer_number: string
        }
        Update: {
          approved_by?: string | null
          branch_id?: string
          created_at?: string
          created_by?: string | null
          destination_warehouse_id?: string
          id?: string
          notes?: string | null
          organization_id?: string
          posted_at?: string | null
          source_warehouse_id?: string
          status?: string
          transfer_date?: string
          transfer_number?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_transfers_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfers_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfers_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfers_destination_warehouse_id_fkey"
            columns: ["destination_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfers_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfers_source_warehouse_id_fkey"
            columns: ["source_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      subcontract_job_costs: {
        Row: {
          amount: number
          cost_date: string
          cost_type: string
          created_by: string | null
          currency_code: string
          description: string
          exchange_rate: number
          id: string
          journal_id: string | null
          subcontract_job_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          cost_date: string
          cost_type: string
          created_by?: string | null
          currency_code: string
          description: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          subcontract_job_id: string
        }
        Update: {
          amount?: number
          cost_date?: string
          cost_type?: string
          created_by?: string | null
          currency_code?: string
          description?: string
          exchange_rate?: number
          id?: string
          journal_id?: string | null
          subcontract_job_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subcontract_job_costs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_costs_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "subcontract_job_costs_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_costs_subcontract_job_id_fkey"
            columns: ["subcontract_job_id"]
            isOneToOne: false
            referencedRelation: "subcontract_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      subcontract_job_material_transactions: {
        Row: {
          conversion_to_base: number
          created_at: string
          created_by: string | null
          entered_quantity: number
          id: string
          movement_type: string
          notes: string | null
          product_id: string
          quantity: number
          reference: string | null
          source_unit_code: string
          stock_movement_id: string | null
          subcontract_job_id: string
          transaction_date: string
          unit_code: string
          unit_cost: number
          variant_id: string | null
          warehouse_id: string | null
        }
        ComputedFields: never
        Insert: {
          conversion_to_base?: number
          created_at?: string
          created_by?: string | null
          entered_quantity?: number
          id?: string
          movement_type: string
          notes?: string | null
          product_id: string
          quantity: number
          reference?: string | null
          source_unit_code: string
          stock_movement_id?: string | null
          subcontract_job_id: string
          transaction_date: string
          unit_code: string
          unit_cost?: number
          variant_id?: string | null
          warehouse_id?: string | null
        }
        Update: {
          conversion_to_base?: number
          created_at?: string
          created_by?: string | null
          entered_quantity?: number
          id?: string
          movement_type?: string
          notes?: string | null
          product_id?: string
          quantity?: number
          reference?: string | null
          source_unit_code?: string
          stock_movement_id?: string | null
          subcontract_job_id?: string
          transaction_date?: string
          unit_code?: string
          unit_cost?: number
          variant_id?: string | null
          warehouse_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "subcontract_job_material_transactions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_material_transactions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_material_transactions_source_unit_code_fkey"
            columns: ["source_unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "subcontract_job_material_transactions_stock_movement_id_fkey"
            columns: ["stock_movement_id"]
            isOneToOne: false
            referencedRelation: "stock_movements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_material_transactions_subcontract_job_id_fkey"
            columns: ["subcontract_job_id"]
            isOneToOne: false
            referencedRelation: "subcontract_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_material_transactions_unit_code_fkey"
            columns: ["unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "subcontract_job_material_transactions_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_material_transactions_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      subcontract_job_materials: {
        Row: {
          consumed_quantity: number
          conversion_to_base: number
          id: string
          material_product_id: string
          planned_quantity: number
          returned_quantity: number
          sent_quantity: number
          source_unit_code: string | null
          subcontract_job_id: string
          unit_code: string
          unit_cost: number
          variant_id: string | null
          waste_quantity: number
        }
        ComputedFields: never
        Insert: {
          consumed_quantity?: number
          conversion_to_base?: number
          id?: string
          material_product_id: string
          planned_quantity: number
          returned_quantity?: number
          sent_quantity?: number
          source_unit_code?: string | null
          subcontract_job_id: string
          unit_code: string
          unit_cost?: number
          variant_id?: string | null
          waste_quantity?: number
        }
        Update: {
          consumed_quantity?: number
          conversion_to_base?: number
          id?: string
          material_product_id?: string
          planned_quantity?: number
          returned_quantity?: number
          sent_quantity?: number
          source_unit_code?: string | null
          subcontract_job_id?: string
          unit_code?: string
          unit_cost?: number
          variant_id?: string | null
          waste_quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "subcontract_job_materials_material_product_id_fkey"
            columns: ["material_product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_materials_source_unit_code_fkey"
            columns: ["source_unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "subcontract_job_materials_subcontract_job_id_fkey"
            columns: ["subcontract_job_id"]
            isOneToOne: false
            referencedRelation: "subcontract_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_materials_unit_code_fkey"
            columns: ["unit_code"]
            isOneToOne: false
            referencedRelation: "units_of_measure"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "subcontract_job_materials_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      subcontract_job_receipts: {
        Row: {
          accepted_quantity: number
          base_quantity: number
          conversion_to_base: number
          unit_code: string | null
          created_at: string
          id: string
          journal_id: string | null
          manufacturing_cost_journal_id: string | null
          notes: string | null
          product_id: string
          receipt_date: string
          received_by: string | null
          received_quantity: number
          rejected_quantity: number
          stock_movement_id: string | null
          waste_journal_id: string | null
          subcontract_job_id: string
          unit_cost: number
          variant_id: string | null
          warehouse_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_quantity: number
          base_quantity?: number
          conversion_to_base?: number
          unit_code?: string | null
          created_at?: string
          id?: string
          journal_id?: string | null
          manufacturing_cost_journal_id?: string | null
          notes?: string | null
          product_id: string
          receipt_date: string
          received_by?: string | null
          received_quantity: number
          rejected_quantity?: number
          stock_movement_id?: string | null
          waste_journal_id?: string | null
          subcontract_job_id: string
          unit_cost?: number
          variant_id?: string | null
          warehouse_id: string
        }
        Update: {
          accepted_quantity?: number
          base_quantity?: number
          conversion_to_base?: number
          unit_code?: string | null
          created_at?: string
          id?: string
          journal_id?: string | null
          manufacturing_cost_journal_id?: string | null
          notes?: string | null
          product_id?: string
          receipt_date?: string
          received_by?: string | null
          received_quantity?: number
          rejected_quantity?: number
          stock_movement_id?: string | null
          subcontract_job_id?: string
          unit_cost?: number
          variant_id?: string | null
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subcontract_job_receipts_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_receipts_waste_journal_id_fkey"
            columns: ["waste_journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_receipts_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_receipts_received_by_fkey"
            columns: ["received_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_receipts_stock_movement_id_fkey"
            columns: ["stock_movement_id"]
            isOneToOne: false
            referencedRelation: "stock_movements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_receipts_subcontract_job_id_fkey"
            columns: ["subcontract_job_id"]
            isOneToOne: false
            referencedRelation: "subcontract_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_receipts_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_job_receipts_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      subcontract_jobs: {
        Row: {
          branch_id: string
          consumed_materials: NonNullable<Json>
          created_at: string
          expected_return_date: string | null
          id: string
          job_number: string
          labor_cost: number
          manufacturing_unit_cost: number
          notes: string | null
          organization_id: string
          planned_quantity: number
          product_id: string
          received_quantity: number
          returned_materials: NonNullable<Json>
          sent_at: string | null
          status: string
          subcontractor_id: string
          variant_id: string | null
          waste_details: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          consumed_materials?: NonNullable<Json>
          created_at?: string
          expected_return_date?: string | null
          id?: string
          job_number: string
          labor_cost?: number
          manufacturing_unit_cost?: number
          notes?: string | null
          organization_id: string
          planned_quantity: number
          product_id: string
          received_quantity?: number
          returned_materials?: NonNullable<Json>
          sent_at?: string | null
          status?: string
          subcontractor_id: string
          variant_id?: string | null
          waste_details?: NonNullable<Json>
        }
        Update: {
          branch_id?: string
          consumed_materials?: NonNullable<Json>
          created_at?: string
          expected_return_date?: string | null
          id?: string
          job_number?: string
          labor_cost?: number
          manufacturing_unit_cost?: number
          notes?: string | null
          organization_id?: string
          planned_quantity?: number
          product_id?: string
          received_quantity?: number
          returned_materials?: NonNullable<Json>
          sent_at?: string | null
          status?: string
          subcontractor_id?: string
          variant_id?: string | null
          waste_details?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "subcontract_jobs_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_jobs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_jobs_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_jobs_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subcontract_jobs_subcontractor_id_fkey"
            columns: ["subcontractor_id"]
            isOneToOne: false
            referencedRelation: "parties"
            referencedColumns: ["id"]
          },
        ]
      }
      treasury_opening_balances: {
        Row: {
          amount: number
          bank_account_id: string | null
          branch_id: string
          cash_box_id: string | null
          created_at: string
          created_by: string | null
          currency_code: string
          equity_account_id: string
          exchange_rate: number
          id: string
          journal_id: string
          opening_date: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          bank_account_id?: string | null
          branch_id: string
          cash_box_id?: string | null
          created_at?: string
          created_by?: string | null
          currency_code: string
          equity_account_id: string
          exchange_rate: number
          id?: string
          journal_id: string
          opening_date: string
          organization_id: string
        }
        Update: {
          amount?: number
          bank_account_id?: string | null
          branch_id?: string
          cash_box_id?: string | null
          created_at?: string
          created_by?: string | null
          currency_code?: string
          equity_account_id?: string
          exchange_rate?: number
          id?: string
          journal_id?: string
          opening_date?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "treasury_opening_balances_bank_account_id_fkey"
            columns: ["bank_account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "treasury_opening_balances_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "treasury_opening_balances_cash_box_id_fkey"
            columns: ["cash_box_id"]
            isOneToOne: false
            referencedRelation: "cash_boxes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "treasury_opening_balances_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "treasury_opening_balances_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "treasury_opening_balances_equity_account_id_fkey"
            columns: ["equity_account_id"]
            isOneToOne: false
            referencedRelation: "chart_of_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "treasury_opening_balances_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "treasury_opening_balances_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      units_of_measure: {
        Row: {
          code: string
          decimal_places: number
          is_active: boolean
          name_ar: string
          name_en: string
        }
        ComputedFields: never
        Insert: {
          code: string
          decimal_places?: number
          is_active?: boolean
          name_ar: string
          name_en: string
        }
        Update: {
          code?: string
          decimal_places?: number
          is_active?: boolean
          name_ar?: string
          name_en?: string
        }
        Relationships: []
      }
      user_branch_access: {
        Row: {
          branch_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          user_id: string
        }
        Update: {
          branch_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_branch_access_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_branch_access_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_module_access: {
        Row: {
          access_level: string
          branch_id: string | null
          created_at: string
          id: string
          module_code: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          access_level: string
          branch_id?: string | null
          created_at?: string
          id?: string
          module_code: string
          updated_at?: string
          user_id: string
        }
        Update: {
          access_level?: string
          branch_id?: string | null
          created_at?: string
          id?: string
          module_code?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_module_access_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          role_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          role_id: string
          user_id: string
        }
        Update: {
          role_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      warehouses: {
        Row: {
          branch_id: string
          code: string
          id: string
          is_active: boolean
          location: string
          name_ar: string
          name_en: string
          warehouse_type: string
        }
        ComputedFields: never
        Insert: {
          branch_id: string
          code: string
          id?: string
          is_active?: boolean
          location?: string
          name_ar: string
          name_en: string
          warehouse_type: string
        }
        Update: {
          branch_id?: string
          code?: string
          id?: string
          is_active?: boolean
          location?: string
          name_ar?: string
          name_en?: string
          warehouse_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "warehouses_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      invoice_settlement_status: {
        Row: {
          branch_id: string | null
          currency_code: string | null
          document_date: string | null
          document_type: string | null
          due_date: string | null
          invoice_document_id: string | null
          invoice_total: number | null
          journal_settled_amount: number | null
          organization_id: string | null
          outstanding_amount: number | null
          paid_amount: number | null
          party_id: string | null
          payment_status: string | null
          returned_amount: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "documents_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_currency_code_fkey"
            columns: ["currency_code"]
            isOneToOne: false
            referencedRelation: "currencies"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "documents_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_party_id_fkey"
            columns: ["party_id"]
            isOneToOne: false
            referencedRelation: "parties"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_register: {
        Row: {
          branch_id: string
          currency_code: string | null
          document_date: string
          document_id: string
          document_number: string
          document_type: string
          due_date: string | null
          header_discount_amount: number
          invoice_total: number
          journal_id: string | null
          notes: string | null
          organization_id: string
          outstanding_amount: number
          paid_amount: number
          party_code: string | null
          party_id: string | null
          party_name_ar: string | null
          party_name_en: string | null
          payment_status: string | null
          returned_amount: number
          search_text: string
          status: string
          warehouse_id: string | null
          warehouse_name_ar: string | null
          warehouse_name_en: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      purchase_invoice_source_reservations: {
        Row: {
          branch_id: string
          reserved_quantity: number
          source_line_id: string
        }
        ComputedFields: never
        Relationships: []
      }
      sales_invoice_source_reservations: {
        Row: {
          branch_id: string
          reserved_quantity: number
          source_line_id: string
        }
        ComputedFields: never
        Relationships: []
      }
      cash_voucher_register: {
        Row: {
          amount: number
          discount_amount: number
          bank_account_id: string | null
          branch_id: string
          cash_box_id: string | null
          currency_code: string
          document_date: string
          document_number: string
          document_type: string
          exchange_rate: number
          id: string
          journal_id: string | null
          notes: string | null
          organization_id: string
          party_code: string | null
          party_id: string | null
          party_name_ar: string | null
          party_name_en: string | null
          payment_method: string
          posted_at: string | null
          production_order_id: string | null
          production_order_number: string | null
          reference_number: string | null
          search_text: string
          status: string
          subcontract_job_id: string | null
          subcontract_job_number: string | null
          wallet_account_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      cash_invoice_allocation_reservations: {
        Row: {
          branch_id: string
          invoice_document_id: string
          reserved_amount: number
        }
        ComputedFields: never
        Relationships: []
      }
      cash_transfer_register: {
        Row: {
          amount: number
          branch_id: string
          created_at: string
          created_by: string | null
          currency_code: string
          destination_bank_account_id: string | null
          destination_cash_box_id: string | null
          destination_name_ar: string | null
          destination_name_en: string | null
          destination_type: string
          destination_wallet_account_id: string | null
          exchange_rate: number
          id: string
          journal_id: string | null
          notes: string | null
          organization_id: string
          posted_at: string | null
          reference_number: string | null
          search_text: string
          source_bank_account_id: string | null
          source_cash_box_id: string | null
          source_name_ar: string | null
          source_name_en: string | null
          source_type: string
          source_wallet_account_id: string | null
          status: string
          transfer_date: string
          transfer_number: string
        }
        ComputedFields: never
        Relationships: []
      }
      product_register: {
        Row: {
          barcode: string | null
          base_unit: string
          created_at: string
          current_balance: number
          default_warehouse_id: string | null
          id: string
          is_active: boolean
          name_ar: string
          name_en: string | null
          organization_id: string
          product_kind: string
          reorder_level: number
          sku: string
          variant_count: number
        }
        ComputedFields: never
        Relationships: []
      }
      stock_balances_by_color: {
        Row: {
          branch_id: string
          color_id: string | null
          color_name_ar: string | null
          color_name_en: string | null
          color_source: string | null
          hex_code: string | null
          last_movement_date: string | null
          movement_count: number | null
          organization_id: string
          product_id: string
          quantity: number | null
          warehouse_id: string
        }
        ComputedFields: never
        Relationships: []
      }
      subcontractor_custody_statement: {
        Row: {
          accepted_quantity: number
          base_currency: string
          branch_id: string
          color_code: string | null
          created_at: string
          created_by: string | null
          destination_party_code: string | null
          destination_party_id: string | null
          destination_party_name_ar: string | null
          destination_warehouse_code: string | null
          destination_warehouse_id: string | null
          job_number: string
          movement_type: string
          notes: string | null
          operation_code: string
          operation_name_ar: string
          operation_name_en: string | null
          operation_transaction_id: string
          organization_id: string
          product_id: string
          product_name_ar: string
          product_name_en: string | null
          quantity: number
          rejected_quantity: number
          signed_custody_quantity: number
          signed_custody_value: number
          size_code: string | null
          sku: string
          source_party_code: string | null
          source_party_id: string | null
          source_party_name_ar: string | null
          source_warehouse_code: string | null
          source_warehouse_id: string | null
          subcontract_job_id: string
          total_cost: number
          transaction_date: string
          transaction_id: string
          unit_cost: number
          variant_id: string | null
        }
        Relationships: []
      }
      subcontractor_custody_valuation: {
        Row: {
          average_unit_cost: number
          branch_id: string
          color_code: string | null
          contractor_code: string
          contractor_name_ar: string
          contractor_name_en: string | null
          contractor_party_id: string
          currency_code: string
          inventory_value: number
          job_number: string
          last_movement_date: string
          movement_count: number
          operation_code: string
          operation_name_ar: string
          operation_name_en: string | null
          organization_id: string
          product_id: string
          product_name_ar: string
          product_name_en: string | null
          quantity_in_custody: number
          rejected_value: number
          size_code: string | null
          sku: string
          subcontract_job_id: string
          production_operation_id: string
          total_dispatched: number
          total_returned: number
          valuation_status: string
          variant_id: string | null
        }
        Relationships: []
      }
      inventory_valuation: {
        Row: {
          average_unit_cost: number
          branch_id: string
          color_code: string | null
          first_movement_at: string
          inventory_value: number
          last_movement_at: string
          movement_count: number
          organization_id: string
          product_id: string
          product_kind: string
          product_name_ar: string
          product_name_en: string | null
          quantity_on_hand: number
          size_code: string | null
          sku: string
          total_in_quantity: number
          total_out_quantity: number
          valuation_status: string
          variant_id: string | null
          warehouse_code: string
          warehouse_id: string
          warehouse_name_ar: string
          warehouse_name_en: string
          warehouse_type: string
        }
        Relationships: []
      }
      purchase_returnable_allocations: {
        Row: {
          allocation_id: string
          allocated_quantity: number
          available_quantity: number
          color_code: string | null
          conversion_to_base: number
          invoice_date: string
          invoice_document_id: string
          invoice_number: string
          party_code: string | null
          party_id: string | null
          party_name_ar: string | null
          party_name_en: string | null
          product_id: string
          product_name_ar: string
          product_name_en: string | null
          receipt_line_id: string | null
          returned_quantity: number
          size_code: string | null
          sku: string
          unit_code: string
          unit_cost: number
          unit_price: number
          variant_id: string | null
          warehouse_id: string
        }
        Relationships: []
      }
      sales_returnable_allocations: {
        Row: {
          allocation_id: string
          allocated_quantity: number
          available_quantity: number
          color_code: string | null
          delivery_line_id: string | null
          invoice_date: string
          invoice_document_id: string
          invoice_number: string
          original_warehouse_id: string
          party_code: string | null
          party_id: string | null
          party_name_ar: string | null
          party_name_en: string | null
          product_id: string
          product_name_ar: string
          product_name_en: string | null
          returned_quantity: number
          size_code: string | null
          sku: string
          unit_cost: number | null
          unit_code: string | null
          conversion_to_base: number
          unit_price: number
          variant_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      accounting_financial_statement: {
        Args: {
          p_branch_id: string
          p_end_date: string
          p_start_date: string
          p_statement_type: string
        }
        Returns: {
          account_id: string | null
          account_code: string
          account_name_ar: string
          account_name_en: string | null
          account_type: string
          base_currency: string
          closing_credit: number
          closing_debit: number
          is_synthetic: boolean
          normal_balance: string
          opening_credit: number
          opening_debit: number
          period_credit: number
          period_debit: number
        }[]
      }
      accounting_cost_center_statement: {
        Args: {
          p_branch_id: string
          p_end_date: string
          p_start_date: string
        }
        Returns: {
          base_currency: string
          cost_center_code: string
          cost_center_id: string | null
          cost_center_name_ar: string
          cost_center_name_en: string
          is_unallocated: boolean
          net_result: number
          operating_cost_debit: number
          revenue_credit: number
          total_credit: number
          total_debit: number
        }[]
      }
      accounting_cash_flow_statement: {
        Args: {
          p_branch_id: string
          p_end_date: string
          p_start_date: string
        }
        Returns: {
          account_code: string
          account_id: string
          account_name_ar: string
          account_name_en: string
          base_currency: string
          cash_flow_category: string
          cash_inflow: number
          cash_outflow: number
          net_cash_flow: number
        }[]
      }
      accounting_set_cash_flow_category: {
        Args: {
          p_account_id: string
          p_branch_id: string
          p_category: string
        }
        Returns: undefined
      }
      inventory_fifo_aging: {
        Args: {
          p_as_of_date: string
          p_branch_id: string
        }
        Returns: {
          age_bucket: string
          age_days: number
          base_currency: string
          color_code: string | null
          inventory_value: number
          layer_date: string
          product_id: string
          product_name_ar: string
          product_name_en: string | null
          quantity_remaining: number
          size_code: string | null
          sku: string
          unit_cost: number
          variant_id: string | null
          warehouse_code: string
          warehouse_id: string
          warehouse_name_ar: string
          warehouse_name_en: string
        }[]
      }
      add_bank_reconciliation_line: {
        Args: {
          p_description: string
          p_reconciliation_id: string
          p_reference?: string
          p_statement_credit: number
          p_statement_debit: number
          p_transaction_date: string
        }
        Returns: string
      }
      add_production_cost: {
        Args: {
          p_amount: number
          p_cost_date: string
          p_cost_type: string
          p_currency_code: string
          p_description: string
          p_exchange_rate: number
          p_order_id: string
        }
        Returns: string
      }
      add_production_cost_after_receipt: {
        Args: {
          p_amount: number
          p_cost_date: string
          p_cost_type: string
          p_currency_code: string
          p_description: string
          p_exchange_rate: number
          p_order_id: string
        }
        Returns: string
      }
      add_stock_count_line: {
        Args: {
          p_product_id: string
          p_stock_count_id: string
          p_unit_cost?: number
          p_variant_id?: string
        }
        Returns: string
      }
      add_subcontract_job_cost: {
        Args: {
          p_amount: number
          p_cost_date: string
          p_cost_type: string
          p_currency_code: string
          p_description: string
          p_exchange_rate: number
          p_job_id: string
        }
        Returns: string
      }
      add_subcontract_job_cost_after_receipt: {
        Args: {
          p_amount: number
          p_cost_date: string
          p_cost_type: string
          p_currency_code: string
          p_description: string
          p_exchange_rate: number
          p_job_id: string
        }
        Returns: string
      }
      add_subcontract_job_materials: {
        Args: { p_job_id: string; p_materials: Json }
        Returns: undefined
      }
      approve_cash_document: {
        Args: { p_cash_document_id: string }
        Returns: undefined
      }
      approve_purchase_order: {
        Args: { p_document_id: string }
        Returns: undefined
      }
      approve_sales_order: {
        Args: { p_document_id: string }
        Returns: undefined
      }
      cancel_cash_document: {
        Args: { p_cash_document_id: string }
        Returns: undefined
      }
      cancel_cash_transfer: {
        Args: { p_transfer_id: string }
        Returns: undefined
      }
      cancel_purchase_invoice: {
        Args: { p_invoice_id: string }
        Returns: undefined
      }
      cancel_sales_delivery: {
        Args: { p_delivery_id: string }
        Returns: undefined
      }
      cancel_sales_invoice: {
        Args: { p_invoice_id: string }
        Returns: undefined
      }
      cancel_stock_count: {
        Args: { p_stock_count_id: string }
        Returns: undefined
      }
      reopen_financial_period: {
        Args: { p_period_id: string; p_reason: string }
        Returns: undefined
      }
      close_financial_period: {
        Args: { p_period_id: string }
        Returns: undefined
      }
      complete_bank_reconciliation: {
        Args: { p_reconciliation_id: string }
        Returns: undefined
      }
      complete_subcontract_job_without_materials: {
        Args: { p_job_id: string }
        Returns: undefined
      }
      create_bank_reconciliation: {
        Args: {
          p_bank_account_id: string
          p_closing_balance: number
          p_notes?: string
          p_opening_balance: number
          p_statement_date: string
        }
        Returns: string
      }
      create_branch: {
        Args: {
          p_code: string
          p_name_ar: string
          p_name_en: string
          p_organization_id: string
        }
        Returns: string
      }
      create_bom: {
        Args: { p_lines: Json; p_output_quantity: number; p_product_id: string }
        Returns: string
      }
      create_bom_with_variant: {
        Args: { p_lines: Json; p_output_quantity: number; p_product_id: string; p_variant_id: string | null }
        Returns: string
      }
      create_color: {
        Args: {
          p_hex_code?: string | null
          p_name_ar: string
          p_name_en?: string | null
          p_notes?: string | null
          p_organization_id: string
        }
        Returns: string
      }
      ensure_product_color_variant: {
        Args: { p_color_id: string; p_product_id: string; p_size_code?: string | null }
        Returns: string
      }
      set_color_active: { Args: { p_color_id: string; p_is_active: boolean }; Returns: undefined }
      update_color: {
        Args: {
          p_color_id: string
          p_hex_code?: string | null
          p_name_ar: string
          p_name_en?: string | null
          p_notes?: string | null
        }
        Returns: undefined
      }
      create_return_cash_document_draft: {
        Args: {
          p_amount: number
          p_bank_account_id: string | null
          p_branch_id: string
          p_cash_box_id: string | null
          p_document_date: string
          p_document_number: string
          p_document_type: string
          p_exchange_rate: number
          p_notes?: string | null
          p_organization_id: string
          p_payment_method: string
          p_reference_number?: string | null
          p_return_id: string
          p_currency_code: string
        }
        Returns: string
      }
      create_cash_document_draft: {
        Args: {
          p_allocations: Json
          p_amount: number
          p_bank_account_id: string
          p_branch_id: string
          p_cash_box_id: string
          p_currency_code: string
          p_document_date: string
          p_document_number: string
          p_document_type: string
          p_exchange_rate: number
          p_notes: string
          p_organization_id: string
          p_party_id: string
          p_payment_method: string
          p_reference_number: string
        }
        Returns: string
      }
      create_cash_transfer_draft: {
        Args: {
          p_amount: number
          p_branch_id: string
          p_currency_code: string
          p_destination_id: string
          p_destination_type: string
          p_exchange_rate: number
          p_notes?: string
          p_organization_id: string
          p_reference_number?: string
          p_source_id: string
          p_source_type: string
          p_transfer_date: string
          p_transfer_number: string
        }
        Returns: string
      }
      create_draft_trade_document: {
        Args: {
          p_branch_id: string
          p_currency_code: string
          p_document_date: string
          p_document_number: string
          p_document_type: string
          p_exchange_rate: number
          p_lines: Json
          p_notes: string
          p_organization_id: string
          p_party_id: string
        }
        Returns: string
      }
      update_draft_trade_document_line: {
        Args: {
          p_document_id: string
          p_discount_amount: number
          p_line_id: string
          p_product_id: string
          p_quantity: number
          p_unit_price: number
          p_variant_id: string | null
        }
        Returns: undefined
      }
      update_draft_trade_document_line_with_reason: {
        Args: {
          p_document_id: string
          p_discount_amount: number
          p_line_id: string
          p_product_id: string
          p_quantity: number
          p_reason: string
          p_unit_price: number
          p_variant_id: string | null
        }
        Returns: undefined
      }
      update_draft_invoice_line_with_reason: {
        Args: {
          p_accepted_quantity: number
          p_conversion_to_base: number
          p_discount_amount: number
          p_invoice_id: string
          p_line_id: string
          p_product_id: string
          p_quantity: number
          p_reason: string
          p_received_quantity: number
          p_rejected_quantity: number
          p_unit_code: string
          p_unit_price: number
          p_variant_id: string | null
        }
        Returns: undefined
      }
      edit_draft_sales_return: {
        Args: {
          p_lines: Json
          p_notes: string | null
          p_reason: string
          p_return_date: string
          p_return_id: string
        }
        Returns: undefined
      }
      edit_draft_purchase_return: {
        Args: {
          p_lines: Json
          p_notes: string | null
          p_reason: string
          p_return_date: string
          p_return_id: string
        }
        Returns: undefined
      }
      create_external_production_operation: {
        Args: {
          p_contractor_party_id: string
          p_name_ar: string
          p_name_en: string
          p_operation_code: string
          p_order_id: string
          p_planned_quantity: number
          p_sequence_no: number
          p_service_notes?: string
          p_stage_currency_code?: string
          p_stage_discount?: number
          p_stage_exchange_rate?: number
          p_stage_unit_cost?: number
        }
        Returns: string
      }
      create_financial_period: {
        Args: {
          p_end_date: string
          p_organization_id: string
          p_period_code: string
          p_start_date: string
        }
        Returns: string
      }
      create_journal_draft: {
        Args: {
          p_branch_id: string
          p_description: string
          p_journal_date: string
          p_journal_number: string
          p_lines: Json
          p_organization_id: string
        }
        Returns: string
      }
      update_journal_draft: {
        Args: {
          p_journal_date: string
          p_journal_id: string
          p_description: string
          p_lines: Json
        }
        Returns: undefined
      }
      create_product_with_variants: {
        Args: {
          p_barcode?: string
          p_base_unit: string
          p_name_ar: string
          p_name_en: string
          p_organization_id: string
          p_product_kind: string
          p_reorder_level?: number
          p_sku: string
          p_variants?: Json
        }
        Returns: string
      }
      create_production_order: {
        Args: {
          p_bom_id: string
          p_branch_id: string
          p_manufacturing_unit_cost?: number
          p_notes?: string | null
          p_order_number: string
          p_organization_id: string
          p_planned_end?: string
          p_planned_quantity: number
          p_planned_start?: string
          p_product_id: string
        }
        Returns: string
      }
      create_production_order_with_variant: {
        Args: {
          p_bom_id: string
          p_branch_id: string
          p_manufacturing_unit_cost?: number
          p_notes?: string | null
          p_order_number: string
          p_organization_id: string
          p_planned_end?: string
          p_planned_quantity: number
          p_planned_start?: string
          p_product_id: string
          p_variant_id: string | null
        }
        Returns: string
      }
      create_purchase_invoice_draft: {
        Args: {
          p_allocations: Json
          p_invoice_date: string
          p_invoice_number: string
          p_purchase_order_id: string
        }
        Returns: string
      }
      create_purchase_invoice_one_step: {
        Args: {
          p_auto_stock_effect?: boolean
          p_branch_id: string
          p_currency_code: string
          p_exchange_rate: number
          p_freight_amount?: number
          p_invoice_date: string
          p_invoice_number: string
          p_lines: Json
          p_organization_id: string
          p_party_id: string
          p_warehouse_id: string
        }
        Returns: string
      }
      create_purchase_receipt_draft: {
        Args: {
          p_branch_id: string
          p_lines: Json
          p_notes: string
          p_organization_id: string
          p_purchase_order_id: string
          p_receipt_date: string
          p_receipt_number: string
          p_warehouse_id: string
        }
        Returns: string
      }
      create_sales_delivery_draft: {
        Args: {
          p_delivery_date: string
          p_delivery_number: string
          p_lines: Json
          p_notes?: string
          p_sales_order_id: string
          p_warehouse_id: string
        }
        Returns: string
      }
      create_sales_invoice_draft: {
        Args: {
          p_allocations: Json
          p_invoice_date: string
          p_invoice_number: string
          p_sales_order_id: string
        }
        Returns: string
      }
      restore_cancelled_purchase_invoice_draft: {
        Args: { p_invoice_id: string }
        Returns: undefined
      }
      set_purchase_invoice_draft_warehouse: {
        Args: { p_invoice_id: string; p_warehouse_id: string }
        Returns: undefined
      }
      set_sales_invoice_draft_warehouse: {
        Args: { p_invoice_id: string; p_warehouse_id: string }
        Returns: undefined
      }
      create_sales_invoice_one_step: {
        Args: {
          p_auto_stock_effect?: boolean
          p_branch_id: string
          p_currency_code: string
          p_exchange_rate: number
          p_invoice_date: string
          p_invoice_number: string
          p_lines: Json
          p_organization_id: string
          p_party_id: string
          p_warehouse_id: string
        }
        Returns: string
      }
      create_stock_count_draft: {
        Args: {
          p_branch_id: string
          p_count_date: string
          p_count_number: string
          p_notes?: string
          p_organization_id: string
          p_warehouse_id: string
        }
        Returns: string
      }
      create_subcontract_job: {
        Args: {
          p_branch_id: string
          p_expected_return_date: string
          p_job_number: string
          p_manufacturing_unit_cost?: number
          p_materials: Json
          p_notes?: string | null
          p_organization_id: string
          p_planned_quantity: number
          p_product_id: string
          p_subcontractor_id: string
        }
        Returns: string
      }
      cancel_purchase_return_draft: {
        Args: { p_return_id: string }
        Returns: undefined
      }
      cancel_sales_return_draft: {
        Args: { p_return_id: string }
        Returns: undefined
      }
      create_purchase_return_draft: {
        Args: {
          p_invoice_document_id: string
          p_lines: Json
          p_notes?: string | null
          p_reason?: string | null
          p_return_date: string
          p_return_number: string
          p_warehouse_id: string
        }
        Returns: string
      }
      create_sales_return_draft: {
        Args: {
          p_invoice_document_id: string
          p_lines: Json
          p_notes?: string | null
          p_reason?: string | null
          p_return_date: string
          p_return_number: string
          p_warehouse_id: string
        }
        Returns: string
      }
      post_purchase_return: {
        Args: { p_return_id: string }
        Returns: undefined
      }
      post_sales_return: {
        Args: { p_return_id: string }
        Returns: undefined
      }
      create_subcontract_job_with_variant: {
        Args: {
          p_branch_id: string
          p_expected_return_date: string
          p_job_number: string
          p_manufacturing_unit_cost?: number
          p_materials: Json
          p_notes?: string | null
          p_organization_id: string
          p_planned_quantity: number
          p_product_id: string
          p_subcontractor_id: string
          p_variant_id: string | null
        }
        Returns: string
      }
      edit_production_order_unit_cost: {
        Args: {
          p_manufacturing_unit_cost: number
          p_order_id: string
          p_reason: string
        }
        Returns: undefined
      }
      edit_subcontract_job_unit_cost: {
        Args: {
          p_job_id: string
          p_manufacturing_unit_cost: number
          p_reason: string
        }
        Returns: undefined
      }
      create_external_subcontract_operation: {
        Args: {
          p_contractor_party_id: string
          p_job_id: string
          p_name_ar: string
          p_name_en: string | null
          p_operation_code: string
          p_planned_quantity: number
          p_sequence_no: number
          p_service_notes?: string | null
          p_stage_currency_code?: string
          p_stage_discount?: number
          p_stage_exchange_rate?: number
          p_stage_unit_cost?: number
        }
        Returns: string
      }
      dispatch_subcontract_external_operation: {
        Args: {
          p_notes?: string | null
          p_operation_id: string
          p_quantity: number
          p_transaction_date?: string
          p_warehouse_id: string
        }
        Returns: string
      }
      receive_subcontract_external_operation: {
        Args: {
          p_cost_amount?: number | null
          p_currency_code?: string
          p_exchange_rate?: number
          p_notes?: string | null
          p_operation_id: string
          p_received_quantity: number
          p_rejected_quantity: number
          p_transaction_date?: string
          p_warehouse_id: string
        }
        Returns: string
      }
      dispatch_external_production_operation: {
        Args: {
          p_notes?: string
          p_operation_id: string
          p_quantity: number
          p_transaction_date?: string
          p_warehouse_id: string
        }
        Returns: string
      }
      dispatch_subcontract_materials: {
        Args: { p_job_id: string; p_warehouse_id: string }
        Returns: undefined
      }
      get_my_module_access: {
        Args: { p_branch_id: string }
        Returns: {
          access_level: string
          module_code: string
        }[]
      }
      get_treasury_balances: {
        Args: { p_branch_id: string }
        Returns: {
          account_id: string
          balance_base: number
          balance_currency: number
        }[]
      }
      issue_production_materials: {
        Args: { p_order_id: string; p_warehouse_id: string }
        Returns: undefined
      }
      issue_production_materials_selected: {
        Args: { p_order_id: string; p_warehouse_id: string; p_lines: Json }
        Returns: undefined
      }
      match_bank_reconciliation_line: {
        Args: { p_cash_document_id: string; p_line_id: string }
        Returns: undefined
      }
      match_bank_reconciliation_transfer_line: {
        Args: { p_cash_transfer_id: string; p_line_id: string }
        Returns: undefined
      }
      post_cash_document: {
        Args: { p_cash_document_id: string }
        Returns: string
      }
      post_cash_transfer: { Args: { p_transfer_id: string }; Returns: string }
      post_journal: { Args: { p_journal_id: string }; Returns: undefined }
      reverse_journal: {
        Args: { p_journal_id: string; p_reversal_date: string; p_reason: string }
        Returns: string
      }
      post_purchase_invoice: {
        Args: { p_invoice_id: string }
        Returns: undefined
      }
      post_purchase_receipt: {
        Args: { p_receipt_id: string }
        Returns: undefined
      }
      post_sales_delivery: {
        Args: { p_delivery_id: string }
        Returns: undefined
      }
      post_sales_invoice: { Args: { p_invoice_id: string }; Returns: undefined }
      post_stock_count: { Args: { p_stock_count_id: string }; Returns: string }
      post_stock_transfer: {
        Args: { p_transfer_id: string }
        Returns: undefined
      }
      post_treasury_opening_balance: {
        Args: {
          p_account_id: string
          p_account_type: string
          p_amount: number
          p_branch_id: string
          p_currency_code: string
          p_equity_account_id: string
          p_exchange_rate: number
          p_opening_date: string
        }
        Returns: string
      }
      receive_external_production_operation: {
        Args: {
          p_cost_amount?: number | null
          p_currency_code?: string
          p_exchange_rate?: number
          p_notes?: string
          p_operation_id: string
          p_received_quantity: number
          p_rejected_quantity: number
          p_transaction_date?: string
          p_warehouse_id: string
        }
        Returns: string
      }
      receive_production_output: {
        Args: {
          p_accepted_quantity: number
          p_notes?: string
          p_order_id: string
          p_receipt_date: string
          p_received_quantity: number
          p_rejected_quantity: number
          p_warehouse_id: string
        }
        Returns: string
      }
      receive_subcontract_output: {
        Args: {
          p_accepted_quantity: number
          p_job_id: string
          p_notes?: string
          p_receipt_date: string
          p_received_quantity: number
          p_rejected_quantity: number
          p_warehouse_id: string
        }
        Returns: string
      }
      release_production_order: {
        Args: { p_order_id: string }
        Returns: undefined
      }
      update_stock_count_line: {
        Args: {
          p_counted_quantity: number
          p_line_id: string
          p_notes?: string
          p_unit_cost?: number
        }
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
