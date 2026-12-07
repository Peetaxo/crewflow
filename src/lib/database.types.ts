export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type AppRole = 'crew' | 'crewhead' | 'coo';
export type EventStatus = 'planning' | 'upcoming' | 'full' | 'past';
export type TimelogType = 'pripravy' | 'instal' | 'provoz' | 'deinstal';
export type TimelogStatus = 'draft' | 'pending_crew_confirmation' | 'pending_ch' | 'pending_coo' | 'approved' | 'invoiced' | 'paid' | 'rejected';
export type TimelogApprovalStatus = 'pending' | 'approved' | 'returned';
export type InvoiceStatus = 'draft' | 'sent' | 'paid';
export type InvoiceApprovalDocumentSource = 'powerapps_document_approval';
export type PowerAppsApprovalStatus = 'pending' | 'approved' | 'rejected' | 'unknown';
export type ReceiptStatus = 'draft' | 'submitted' | 'approved' | 'attached' | 'reimbursed' | 'rejected';
export type RecruitmentStage = 'new' | 'interview_scheduled' | 'decision' | 'accepted' | 'rejected';
export type FleetVehicleStatus = 'available' | 'reserved' | 'service' | 'out_of_order';
export type CrewRatingSource = 'initial' | 'event';

export interface Database {
  public: {
    // Relationships describe public-schema foreign keys; auth.users is outside this contract.
    Tables: {
      shift_workflow_events: {
        Row: {
          event_id: string
          position: number
          workflow_id: string
        }
        Insert: {
          event_id: string
          position: number
          workflow_id: string
        }
        Update: {
          event_id?: string
          position?: number
          workflow_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_workflow_events_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_workflow_events_workflow_id_fkey"
            columns: ["workflow_id"]
            isOneToOne: false
            referencedRelation: "shift_workflows"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_workflow_requests: {
        Row: {
          actor_id: string
          created_at: string
          kind: string
          payload: Json
          request_id: string
          result: Json
        }
        Insert: {
          actor_id: string
          created_at?: string
          kind: string
          payload: Json
          request_id: string
          result: Json
        }
        Update: {
          actor_id?: string
          created_at?: string
          kind?: string
          payload?: Json
          request_id?: string
          result?: Json
        }
        Relationships: []
      }
      shift_workflow_round_actions: {
        Row: {
          action: string
          actor_id: string
          before_snapshot: Json | null
          created_at: string
          event_id: string | null
          from_status: string | null
          id: string
          note: string
          round_id: string
          to_status: string
        }
        Insert: {
          action: string
          actor_id: string
          before_snapshot?: Json | null
          created_at?: string
          event_id?: string | null
          from_status?: string | null
          id?: string
          note?: string
          round_id: string
          to_status: string
        }
        Update: {
          action?: string
          actor_id?: string
          before_snapshot?: Json | null
          created_at?: string
          event_id?: string | null
          from_status?: string | null
          id?: string
          note?: string
          round_id?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_workflow_round_actions_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_workflow_round_actions_round_id_fkey"
            columns: ["round_id"]
            isOneToOne: false
            referencedRelation: "shift_workflow_rounds"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_workflow_round_items: {
        Row: {
          event_id: string
          position: number
          released_at: string | null
          round_id: string
          timelog_id: string
        }
        Insert: {
          event_id: string
          position: number
          released_at?: string | null
          round_id: string
          timelog_id: string
        }
        Update: {
          event_id?: string
          position?: number
          released_at?: string | null
          round_id?: string
          timelog_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_workflow_round_items_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_workflow_round_items_round_id_fkey"
            columns: ["round_id"]
            isOneToOne: false
            referencedRelation: "shift_workflow_rounds"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_workflow_round_items_timelog_id_fkey"
            columns: ["timelog_id"]
            isOneToOne: false
            referencedRelation: "timelogs"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_workflow_rounds: {
        Row: {
          contractor_id: string
          contractor_user_id: string
          created_at: string
          created_by: string
          expected_item_count: number
          id: string
          note: string
          status: string
          updated_at: string
          workflow_id: string | null
        }
        Insert: {
          contractor_id: string
          contractor_user_id: string
          created_at?: string
          created_by: string
          expected_item_count: number
          id?: string
          note?: string
          status: string
          updated_at?: string
          workflow_id?: string | null
        }
        Update: {
          contractor_id?: string
          contractor_user_id?: string
          created_at?: string
          created_by?: string
          expected_item_count?: number
          id?: string
          note?: string
          status?: string
          updated_at?: string
          workflow_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shift_workflow_rounds_contractor_id_fkey"
            columns: ["contractor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_workflow_rounds_workflow_id_fkey"
            columns: ["workflow_id"]
            isOneToOne: false
            referencedRelation: "shift_workflows"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_workflow_state: {
        Row: {
          revision: number
          singleton: boolean
        }
        Insert: {
          revision?: number
          singleton?: boolean
        }
        Update: {
          revision?: number
          singleton?: boolean
        }
        Relationships: []
      }
      shift_workflows: {
        Row: {
          created_at: string
          created_by: string
          id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      billing_group_members: {
        Row: {
          event_id: string
          group_id: string
        }
        Insert: {
          event_id: string
          group_id: string
        }
        Update: {
          event_id?: string
          group_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "billing_group_members_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "billing_group_members_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "billing_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_group_requests: {
        Row: {
          actor_id: string
          created_at: string
          payload: Json
          request_id: string
          result: Json
        }
        Insert: {
          actor_id: string
          created_at?: string
          payload: Json
          request_id: string
          result: Json
        }
        Update: {
          actor_id?: string
          created_at?: string
          payload?: Json
          request_id?: string
          result?: Json
        }
        Relationships: []
      }
      billing_group_state: {
        Row: {
          revision: number
          singleton: boolean
        }
        Insert: {
          revision?: number
          singleton?: boolean
        }
        Update: {
          revision?: number
          singleton?: boolean
        }
        Relationships: []
      }
      billing_groups: {
        Row: {
          id: string
          name: string
        }
        Insert: {
          id: string
          name: string
        }
        Update: {
          id?: string
          name?: string
        }
        Relationships: []
      }
      budget_items: {
        Row: {
          id: string;
          project_id: string;
          budget_package_id: string | null;
          event_id: string | null;
          section: string;
          name: string;
          units: string;
          amount: number;
          quantity: number;
          unit_price: number;
          note: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          budget_package_id?: string | null;
          event_id?: string | null;
          section: string;
          name: string;
          units?: string;
          amount?: number;
          quantity?: number;
          unit_price?: number;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          project_id?: string;
          budget_package_id?: string | null;
          event_id?: string | null;
          section?: string;
          name?: string;
          units?: string;
          amount?: number;
          quantity?: number;
          unit_price?: number;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'budget_items_project_id_fkey';
            columns: ['project_id'];
            isOneToOne: false;
            referencedRelation: 'projects';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'budget_items_budget_package_id_fkey';
            columns: ['budget_package_id'];
            isOneToOne: false;
            referencedRelation: 'budget_packages';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'budget_items_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
        ];
      };
      budget_package_events: {
        Row: {
          budget_package_id: string;
          event_id: string;
          created_at: string;
        };
        Insert: {
          budget_package_id: string;
          event_id: string;
          created_at?: string;
        };
        Update: {
          budget_package_id?: string;
          event_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'budget_package_events_budget_package_id_fkey';
            columns: ['budget_package_id'];
            isOneToOne: false;
            referencedRelation: 'budget_packages';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'budget_package_events_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
        ];
      };
      budget_packages: {
        Row: {
          id: string;
          project_id: string;
          name: string;
          note: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          name: string;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          project_id?: string;
          name?: string;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'budget_packages_project_id_fkey';
            columns: ['project_id'];
            isOneToOne: false;
            referencedRelation: 'projects';
            referencedColumns: ['id'];
          },
        ];
      };
      candidates: {
        Row: {
          id: string;
          first_name: string;
          last_name: string;
          phone: string | null;
          email: string | null;
          tally_submission_id: string | null;
          tally_respondent_id: string | null;
          submitted_at: string | null;
          is_adult: boolean | null;
          has_ico: boolean | null;
          has_driving_license: boolean | null;
          can_drive_van: boolean | null;
          has_event_experience: boolean | null;
          source: string | null;
          utm_source: string | null;
          utm_content: string | null;
          cal_booking_url: string | null;
          cal_booking_uid: string | null;
          cal_booking_status: string | null;
          cal_event_type: string | null;
          stage: RecruitmentStage;
          interview_date: string | null;
          note: string | null;
          raw_payload: Json | null;
          cal_raw_payload: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          first_name: string;
          last_name: string;
          phone?: string | null;
          email?: string | null;
          tally_submission_id?: string | null;
          tally_respondent_id?: string | null;
          submitted_at?: string | null;
          is_adult?: boolean | null;
          has_ico?: boolean | null;
          has_driving_license?: boolean | null;
          can_drive_van?: boolean | null;
          has_event_experience?: boolean | null;
          source?: string | null;
          utm_source?: string | null;
          utm_content?: string | null;
          cal_booking_url?: string | null;
          cal_booking_uid?: string | null;
          cal_booking_status?: string | null;
          cal_event_type?: string | null;
          stage?: RecruitmentStage;
          interview_date?: string | null;
          note?: string | null;
          raw_payload?: Json | null;
          cal_raw_payload?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          first_name?: string;
          last_name?: string;
          phone?: string | null;
          email?: string | null;
          tally_submission_id?: string | null;
          tally_respondent_id?: string | null;
          submitted_at?: string | null;
          is_adult?: boolean | null;
          has_ico?: boolean | null;
          has_driving_license?: boolean | null;
          can_drive_van?: boolean | null;
          has_event_experience?: boolean | null;
          source?: string | null;
          utm_source?: string | null;
          utm_content?: string | null;
          cal_booking_url?: string | null;
          cal_booking_uid?: string | null;
          cal_booking_status?: string | null;
          cal_event_type?: string | null;
          stage?: RecruitmentStage;
          interview_date?: string | null;
          note?: string | null;
          raw_payload?: Json | null;
          cal_raw_payload?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      clients: {
        Row: {
          id: string;
          name: string;
          ico: string | null;
          dic: string | null;
          street: string | null;
          zip: string | null;
          city: string | null;
          country: string | null;
          contact_person: string | null;
          email: string | null;
          phone: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          ico?: string | null;
          dic?: string | null;
          street?: string | null;
          zip?: string | null;
          city?: string | null;
          country?: string | null;
          contact_person?: string | null;
          email?: string | null;
          phone?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          ico?: string | null;
          dic?: string | null;
          street?: string | null;
          zip?: string | null;
          city?: string | null;
          country?: string | null;
          contact_person?: string | null;
          email?: string | null;
          phone?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      crew_ratings: {
        Row: {
          id: string;
          profile_id: string;
          event_id: string | null;
          source: CrewRatingSource;
          rating: number;
          note: string | null;
          rated_by_profile_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          profile_id: string;
          event_id?: string | null;
          source: CrewRatingSource;
          rating: number;
          note?: string | null;
          rated_by_profile_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          profile_id?: string;
          event_id?: string | null;
          source?: CrewRatingSource;
          rating?: number;
          note?: string | null;
          rated_by_profile_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'crew_ratings_profile_id_fkey';
            columns: ['profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'crew_ratings_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'crew_ratings_rated_by_profile_id_fkey';
            columns: ['rated_by_profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      event_assignments: {
        Row: {
          id: string;
          event_id: string;
          profile_id: string;
          assigned_at: string;
        };
        Insert: {
          id?: string;
          event_id: string;
          profile_id: string;
          assigned_at?: string;
        };
        Update: {
          id?: string;
          event_id?: string;
          profile_id?: string;
          assigned_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_assignments_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_assignments_profile_id_fkey';
            columns: ['profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      event_applications: {
        Row: {
          id: string;
          event_id: string;
          profile_id: string;
          status: 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'withdrawal_requested';
          note: string | null;
          planned_from: string | null;
          planned_to: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          event_id: string;
          profile_id: string;
          status?: 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'withdrawal_requested';
          note?: string | null;
          planned_from?: string | null;
          planned_to?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          event_id?: string;
          profile_id?: string;
          status?: 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'withdrawal_requested';
          note?: string | null;
          planned_from?: string | null;
          planned_to?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'event_applications_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'event_applications_profile_id_fkey';
            columns: ['profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      events: {
        Row: {
          id: string;
          name: string;
          project_id: string | null;
          job_number: string | null;
          client_name: string | null;
          date_from: string | null;
          date_to: string | null;
          time_from: string | null;
          time_to: string | null;
          city: string | null;
          address: string | null;
          place_id: string | null;
          location_lat: number | null;
          location_lng: number | null;
          crew_needed: number | null;
          crew_filled: number | null;
          status: EventStatus;
          description: string | null;
          contact_profile_id: string | null;
          coordinator_profile_id?: string | null;
          contact_approves_hours: boolean;
          allow_approver_timelog_edits: boolean;
          timelog_approver_profile_id: string | null;
          contact_person: string | null;
          contact_phone: string | null;
          contact_email: string | null;
          dresscode: string | null;
          meeting_point: string | null;
          meal_allowance_enabled: boolean;
          show_day_types: boolean | null;
          schedule_version?: 1 | 2;
          free_days?: string[] | null;
          allow_crew_time_proposal: boolean | null;
          day_types: Json | null;
          phase_times: Json | null;
          phase_schedules: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          project_id?: string | null;
          job_number?: string | null;
          client_name?: string | null;
          date_from?: string | null;
          date_to?: string | null;
          time_from?: string | null;
          time_to?: string | null;
          city?: string | null;
          address?: string | null;
          place_id?: string | null;
          location_lat?: number | null;
          location_lng?: number | null;
          crew_needed?: number | null;
          crew_filled?: number | null;
          status?: EventStatus;
          description?: string | null;
          contact_profile_id?: string | null;
          coordinator_profile_id?: string | null;
          contact_approves_hours?: boolean;
          allow_approver_timelog_edits?: boolean;
          timelog_approver_profile_id?: string | null;
          contact_person?: string | null;
          contact_phone?: string | null;
          contact_email?: string | null;
          dresscode?: string | null;
          meeting_point?: string | null;
          meal_allowance_enabled?: boolean;
          show_day_types?: boolean | null;
          schedule_version?: 1 | 2;
          free_days?: string[];
          allow_crew_time_proposal?: boolean;
          day_types?: Json | null;
          phase_times?: Json | null;
          phase_schedules?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          project_id?: string | null;
          job_number?: string | null;
          client_name?: string | null;
          date_from?: string | null;
          date_to?: string | null;
          time_from?: string | null;
          time_to?: string | null;
          city?: string | null;
          address?: string | null;
          place_id?: string | null;
          location_lat?: number | null;
          location_lng?: number | null;
          crew_needed?: number | null;
          crew_filled?: number | null;
          status?: EventStatus;
          description?: string | null;
          contact_profile_id?: string | null;
          coordinator_profile_id?: string | null;
          contact_approves_hours?: boolean;
          allow_approver_timelog_edits?: boolean;
          timelog_approver_profile_id?: string | null;
          contact_person?: string | null;
          contact_phone?: string | null;
          contact_email?: string | null;
          dresscode?: string | null;
          meeting_point?: string | null;
          meal_allowance_enabled?: boolean;
          show_day_types?: boolean | null;
          schedule_version?: 1 | 2;
          free_days?: string[];
          allow_crew_time_proposal?: boolean;
          day_types?: Json | null;
          phase_times?: Json | null;
          phase_schedules?: Json | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'events_project_id_fkey';
            columns: ['project_id'];
            isOneToOne: false;
            referencedRelation: 'projects';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'events_contact_profile_id_fkey';
            columns: ['contact_profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'events_timelog_approver_profile_id_fkey';
            columns: ['timelog_approver_profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'events_coordinator_profile_id_fkey';
            columns: ['coordinator_profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      invoices: {
        Row: {
          billing_kind: 'self_billing' | 'uploaded';
          billing_statement_id: string | null;
          billing_document_id: string | null;
          paid_by_user_id: string | null;
          paid_by_profile_id: string | null;
          payment_recorded_at: string | null;
          id: string;
          contractor_id: string;
          event_id: string | null;
          timelog_id: string | null;
          job_number: string | null;
          total_hours: number | null;
          amount_hours: number | null;
          amount_km: number | null;
          amount_meals: number | null;
          amount_receipts: number | null;
          total_amount: number | null;
          invoice_number: string | null;
          issue_date: string | null;
          taxable_supply_date: string | null;
          due_date: string | null;
          currency: string;
          supplier_snapshot: Json | null;
          customer_snapshot: Json | null;
          vat_snapshot: Json | null;
          pdf_path: string | null;
          pdf_generated_at: string | null;
          status: InvoiceStatus;
          sent_at: string | null;
          paid_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          billing_kind?: 'self_billing' | 'uploaded';
          billing_statement_id?: string | null;
          billing_document_id?: string | null;
          paid_by_user_id?: string | null;
          paid_by_profile_id?: string | null;
          payment_recorded_at?: string | null;
          id?: string;
          contractor_id: string;
          event_id?: string | null;
          timelog_id?: string | null;
          job_number?: string | null;
          total_hours?: number | null;
          amount_hours?: number | null;
          amount_km?: number | null;
          amount_meals?: number | null;
          amount_receipts?: number | null;
          total_amount?: number | null;
          invoice_number?: string | null;
          issue_date?: string | null;
          taxable_supply_date?: string | null;
          due_date?: string | null;
          currency?: string;
          supplier_snapshot?: Json | null;
          customer_snapshot?: Json | null;
          vat_snapshot?: Json | null;
          pdf_path?: string | null;
          pdf_generated_at?: string | null;
          status?: InvoiceStatus;
          sent_at?: string | null;
          paid_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          billing_kind?: 'self_billing' | 'uploaded';
          billing_statement_id?: string | null;
          billing_document_id?: string | null;
          paid_by_user_id?: string | null;
          paid_by_profile_id?: string | null;
          payment_recorded_at?: string | null;
          id?: string;
          contractor_id?: string;
          event_id?: string | null;
          timelog_id?: string | null;
          job_number?: string | null;
          total_hours?: number | null;
          amount_hours?: number | null;
          amount_km?: number | null;
          amount_meals?: number | null;
          amount_receipts?: number | null;
          total_amount?: number | null;
          invoice_number?: string | null;
          issue_date?: string | null;
          taxable_supply_date?: string | null;
          due_date?: string | null;
          currency?: string;
          supplier_snapshot?: Json | null;
          customer_snapshot?: Json | null;
          vat_snapshot?: Json | null;
          pdf_path?: string | null;
          pdf_generated_at?: string | null;
          status?: InvoiceStatus;
          sent_at?: string | null;
          paid_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'invoices_contractor_id_fkey';
            columns: ['contractor_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invoices_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invoices_timelog_id_fkey';
            columns: ['timelog_id'];
            isOneToOne: false;
            referencedRelation: 'timelogs';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invoices_billing_statement_id_fkey';
            columns: ['billing_statement_id'];
            isOneToOne: false;
            referencedRelation: 'invoice_billing_statements';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invoices_billing_document_id_fkey';
            columns: ['billing_document_id'];
            isOneToOne: false;
            referencedRelation: 'invoice_billing_documents';
            referencedColumns: ['id'];
          },
        ];
      };
      invoice_approval_documents: {
        Row: {
          id: string;
          source: InvoiceApprovalDocumentSource;
          external_id: string | null;
          document_name: string;
          company: string | null;
          job_number: string | null;
          invoice_number: string | null;
          supplier_name: string | null;
          approval_status: PowerAppsApprovalStatus;
          approval_status_label: string | null;
          comment: string | null;
          approvers: string[] | null;
          requester: string | null;
          raw_payload: Json | null;
          matched_invoice_id: string | null;
          last_synced_at: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          source?: InvoiceApprovalDocumentSource;
          external_id?: string | null;
          document_name: string;
          company?: string | null;
          job_number?: string | null;
          invoice_number?: string | null;
          supplier_name?: string | null;
          approval_status?: PowerAppsApprovalStatus;
          approval_status_label?: string | null;
          comment?: string | null;
          approvers?: string[];
          requester?: string | null;
          raw_payload?: Json | null;
          matched_invoice_id?: string | null;
          last_synced_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          source?: InvoiceApprovalDocumentSource;
          external_id?: string | null;
          document_name?: string;
          company?: string | null;
          job_number?: string | null;
          invoice_number?: string | null;
          supplier_name?: string | null;
          approval_status?: PowerAppsApprovalStatus;
          approval_status_label?: string | null;
          comment?: string | null;
          approvers?: string[];
          requester?: string | null;
          raw_payload?: Json | null;
          matched_invoice_id?: string | null;
          last_synced_at?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'invoice_approval_documents_matched_invoice_id_fkey';
            columns: ['matched_invoice_id'];
            isOneToOne: false;
            referencedRelation: 'invoices';
            referencedColumns: ['id'];
          },
        ];
      };
      fleet_reservations: {
        Row: {
          id: string;
          vehicle_id: string;
          project_id: string;
          event_id: string | null;
          responsible_profile_id: string;
          starts_at: string;
          ends_at: string;
          note: string | null;
          has_conflict: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          vehicle_id: string;
          project_id: string;
          event_id?: string | null;
          responsible_profile_id: string;
          starts_at: string;
          ends_at: string;
          note?: string | null;
          has_conflict?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          vehicle_id?: string;
          project_id?: string;
          event_id?: string | null;
          responsible_profile_id?: string;
          starts_at?: string;
          ends_at?: string;
          note?: string | null;
          has_conflict?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'fleet_reservations_vehicle_id_fkey';
            columns: ['vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'fleet_vehicles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'fleet_reservations_project_id_fkey';
            columns: ['project_id'];
            isOneToOne: false;
            referencedRelation: 'projects';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'fleet_reservations_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'fleet_reservations_responsible_profile_id_fkey';
            columns: ['responsible_profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      fleet_vehicle_documents: {
        Row: {
          id: string;
          vehicle_id: string;
          file_name: string;
          storage_path: string | null;
          content_type: string | null;
          size_bytes: number | null;
          uploaded_by_profile_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          vehicle_id: string;
          file_name: string;
          storage_path?: string | null;
          content_type?: string | null;
          size_bytes?: number | null;
          uploaded_by_profile_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          vehicle_id?: string;
          file_name?: string;
          storage_path?: string | null;
          content_type?: string | null;
          size_bytes?: number | null;
          uploaded_by_profile_id?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'fleet_vehicle_documents_vehicle_id_fkey';
            columns: ['vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'fleet_vehicles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'fleet_vehicle_documents_uploaded_by_profile_id_fkey';
            columns: ['uploaded_by_profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      fleet_vehicles: {
        Row: {
          id: string;
          slug: string;
          name: string;
          plate: string;
          type: string;
          status: FleetVehicleStatus;
          capacity: string;
          inspection_valid_until: string;
          insurance_valid_until: string | null;
          service_due_at: string | null;
          note: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          slug: string;
          name: string;
          plate: string;
          type: string;
          status?: FleetVehicleStatus;
          capacity?: string;
          inspection_valid_until: string;
          insurance_valid_until?: string | null;
          service_due_at?: string | null;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          slug?: string;
          name?: string;
          plate?: string;
          type?: string;
          status?: FleetVehicleStatus;
          capacity?: string;
          inspection_valid_until?: string;
          insurance_valid_until?: string | null;
          service_due_at?: string | null;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      invoice_items: {
        Row: {
          id: string;
          invoice_id: string;
          job_number: string;
          event_id: string | null;
          hours: number;
          amount_hours: number;
          km: number;
          amount_km: number;
          amount_receipts: number;
          amount_meals: number;
          total_amount: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          invoice_id: string;
          job_number: string;
          event_id?: string | null;
          hours?: number;
          amount_hours?: number;
          km?: number;
          amount_km?: number;
          amount_receipts?: number;
          amount_meals?: number;
          total_amount?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          invoice_id?: string;
          job_number?: string;
          event_id?: string | null;
          hours?: number;
          amount_hours?: number;
          km?: number;
          amount_km?: number;
          amount_receipts?: number;
          amount_meals?: number;
          total_amount?: number;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'invoice_items_invoice_id_fkey';
            columns: ['invoice_id'];
            isOneToOne: false;
            referencedRelation: 'invoices';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invoice_items_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
        ];
      };
      invoice_timelogs: {
        Row: {
          id: string;
          invoice_id: string;
          timelog_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          invoice_id: string;
          timelog_id: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          invoice_id?: string;
          timelog_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'invoice_timelogs_invoice_id_fkey';
            columns: ['invoice_id'];
            isOneToOne: false;
            referencedRelation: 'invoices';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invoice_timelogs_timelog_id_fkey';
            columns: ['timelog_id'];
            isOneToOne: true;
            referencedRelation: 'timelogs';
            referencedColumns: ['id'];
          },
        ];
      };
      invoice_receipts: {
        Row: {
          id: string;
          invoice_id: string;
          receipt_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          invoice_id: string;
          receipt_id: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          invoice_id?: string;
          receipt_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'invoice_receipts_invoice_id_fkey';
            columns: ['invoice_id'];
            isOneToOne: false;
            referencedRelation: 'invoices';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invoice_receipts_receipt_id_fkey';
            columns: ['receipt_id'];
            isOneToOne: true;
            referencedRelation: 'receipts';
            referencedColumns: ['id'];
          },
        ];
      };
      profile_activity: {
        Row: { profile_id: string; last_active_at: string };
        Insert: {
          profile_id: string;
          last_active_at: string;
        };
        Update: {
          profile_id?: string;
          last_active_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'profile_activity_profile_id_fkey';
            columns: ['profile_id'];
            isOneToOne: true;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      profiles: {
        Row: {
          id: string;
          user_id: string | null;
          first_name: string;
          last_name: string;
          phone: string | null;
          email: string | null;
          ico: string | null;
          dic: string | null;
          bank_account: string | null;
          iban: string | null;
          billing_street: string | null;
          billing_zip: string | null;
          billing_city: string | null;
          billing_country: string | null;
          hourly_rate: number | null;
          tags: string[] | null;
          avatar_color: string | null;
          avatar_bg: string | null;
          note: string | null;
          reliable: boolean | null;
          rating: number | null;
          reliability: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          first_name?: string;
          last_name?: string;
          phone?: string | null;
          email?: string | null;
          ico?: string | null;
          dic?: string | null;
          bank_account?: string | null;
          iban?: string | null;
          billing_street?: string | null;
          billing_zip?: string | null;
          billing_city?: string | null;
          billing_country?: string | null;
          hourly_rate?: number | null;
          tags?: string[] | null;
          avatar_color?: string | null;
          avatar_bg?: string | null;
          note?: string | null;
          reliable?: boolean;
          rating?: number | null;
          reliability?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          first_name?: string;
          last_name?: string;
          phone?: string | null;
          email?: string | null;
          ico?: string | null;
          dic?: string | null;
          bank_account?: string | null;
          iban?: string | null;
          billing_street?: string | null;
          billing_zip?: string | null;
          billing_city?: string | null;
          billing_country?: string | null;
          hourly_rate?: number | null;
          tags?: string[] | null;
          avatar_color?: string | null;
          avatar_bg?: string | null;
          note?: string | null;
          reliable?: boolean;
          rating?: number | null;
          reliability?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      projects: {
        Row: {
          id: string;
          job_number: string;
          name: string;
          client_id: string | null;
          note: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          job_number: string;
          name: string;
          client_id?: string | null;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          job_number?: string;
          name?: string;
          client_id?: string | null;
          note?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'projects_client_id_fkey';
            columns: ['client_id'];
            isOneToOne: false;
            referencedRelation: 'clients';
            referencedColumns: ['id'];
          },
        ];
      };
      receipts: {
        Row: {
          id: string;
          contractor_id: string;
          event_id: string | null;
          job_number: string | null;
          name: string;
          supplier: string | null;
          amount: number;
          paid_at: string | null;
          note: string | null;
          status: ReceiptStatus;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          contractor_id: string;
          event_id?: string | null;
          job_number?: string | null;
          name: string;
          supplier?: string | null;
          amount?: number;
          paid_at?: string | null;
          note?: string | null;
          status?: ReceiptStatus;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          contractor_id?: string;
          event_id?: string | null;
          job_number?: string | null;
          name?: string;
          supplier?: string | null;
          amount?: number;
          paid_at?: string | null;
          note?: string | null;
          status?: ReceiptStatus;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'receipts_contractor_id_fkey';
            columns: ['contractor_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'receipts_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
        ];
      };
      timelog_days: {
        Row: {
          id: string;
          timelog_id: string;
          date: string;
          time_from: string | null;
          time_to: string | null;
          day_type: TimelogType;
          meal: string | null;
          meals: string[];
          note: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          timelog_id: string;
          date: string;
          time_from?: string | null;
          time_to?: string | null;
          day_type?: TimelogType;
          meal?: string | null;
          meals?: string[];
          note?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          timelog_id?: string;
          date?: string;
          time_from?: string | null;
          time_to?: string | null;
          day_type?: TimelogType;
          meal?: string | null;
          meals?: string[];
          note?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'timelog_days_timelog_id_fkey';
            columns: ['timelog_id'];
            isOneToOne: false;
            referencedRelation: 'timelogs';
            referencedColumns: ['id'];
          },
        ];
      };
      timelog_approvals: {
        Row: {
          id: string;
          handoff_batch_id: string;
          approval_round_id: string;
          timelog_id: string;
          approver_profile_id: string;
          approver_user_id: string;
          requested_by_profile_id: string;
          requested_by_user_id: string;
          status: TimelogApprovalStatus;
          requested_at: string;
          resolved_at: string | null;
          resolved_timelog_expected_updated_at: string | null;
          resolved_approval_expected_updated_at: string | null;
          superseded_at: string | null;
          note: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          handoff_batch_id: string;
          approval_round_id: string;
          timelog_id: string;
          approver_profile_id: string;
          approver_user_id: string;
          requested_by_profile_id: string;
          requested_by_user_id: string;
          status: TimelogApprovalStatus;
          requested_at?: string;
          resolved_at?: string | null;
          resolved_timelog_expected_updated_at?: string | null;
          resolved_approval_expected_updated_at?: string | null;
          superseded_at?: string | null;
          note?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          handoff_batch_id?: string;
          approval_round_id?: string;
          timelog_id?: string;
          approver_profile_id?: string;
          approver_user_id?: string;
          requested_by_profile_id?: string;
          requested_by_user_id?: string;
          status?: TimelogApprovalStatus;
          requested_at?: string;
          resolved_at?: string | null;
          resolved_timelog_expected_updated_at?: string | null;
          resolved_approval_expected_updated_at?: string | null;
          superseded_at?: string | null;
          note?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'timelog_approvals_timelog_id_fkey';
            columns: ['timelog_id'];
            isOneToOne: false;
            referencedRelation: 'timelogs';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'timelog_approvals_approver_profile_id_fkey';
            columns: ['approver_profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'timelog_approvals_requested_by_profile_id_fkey';
            columns: ['requested_by_profile_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      timelogs: {
        Row: {
          id: string;
          event_id: string;
          contractor_id: string;
          returned_by_role: string | null;
          crew_disputed_at: string | null;
          crew_confirmation_snapshot: Json | null;
          km: number | null;
          travel?: Json | null;
          note: string | null;
          review_note: string | null;
          status: TimelogStatus;
          submitted_at: string | null;
          approved_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          event_id: string;
          contractor_id: string;
          returned_by_role?: never;
          crew_disputed_at?: string | null;
          crew_confirmation_snapshot?: Json | null;
          km?: number | null;
          travel?: Json | null;
          note?: string | null;
          review_note?: string | null;
          status?: TimelogStatus;
          submitted_at?: string | null;
          approved_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          event_id?: string;
          contractor_id?: string;
          returned_by_role?: never;
          crew_disputed_at?: string | null;
          crew_confirmation_snapshot?: Json | null;
          km?: number | null;
          travel?: Json | null;
          note?: string | null;
          review_note?: string | null;
          status?: TimelogStatus;
          submitted_at?: string | null;
          approved_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'timelogs_event_id_fkey';
            columns: ['event_id'];
            isOneToOne: false;
            referencedRelation: 'events';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'timelogs_contractor_id_fkey';
            columns: ['contractor_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      user_roles: {
        Row: {
          id: string;
          user_id: string;
          role: AppRole;
        };
        Insert: {
          id?: string;
          user_id: string;
          role: AppRole;
        };
        Update: {
          id?: string;
          user_id?: string;
          role?: AppRole;
        };
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      confirm_invoice_billing_vat: {
        Args: {
          p_request_id: string;
          p_statement_id: string;
          p_expected_updated_at: string;
          p_expected_total_amount: number;
          p_confirmed: boolean;
        };
        Returns: Json;
      };
      record_my_activity: { Args: Record<string, never>; Returns: undefined }
      read_shift_workflows: { Args: never; Returns: Json }
      save_shift_workflow_atomic: {
        Args: {
          p_confirm_cross_project: boolean
          p_confirm_moves: boolean
          p_delete: boolean
          p_event_ids: string[]
          p_event_versions: Json
          p_expected_revision: number
          p_request_id: string
          p_workflow_id: string
        }
        Returns: Json
      }
      save_shift_workflow_drafts_atomic: {
        Args: {
          p_include_travel?: boolean;
          p_anchor_event_id: string
          p_contractor_id: string
          p_request_id: string
          p_round_id?: string
          p_timelogs: Json
          p_workflow_id: string
        }
        Returns: Json
      }
      submit_shift_workflow_round_atomic: {
        Args: {
          p_include_travel?: boolean;
          p_anchor_event_id: string
          p_contractor_id: string
          p_request_id: string
          p_round_id: string
          p_timelogs: Json
          p_workflow_id: string
        }
        Returns: Json
      }
      transition_shift_workflow_round_atomic: {
        Args: {
          p_include_travel?: boolean;
          p_billing_quote?: string | null
          p_action: string
          p_affected_event_id: string
          p_corrections: Json
          p_expected_round_updated_at: string
          p_note: string
          p_request_id: string
          p_round_id: string
          p_targets: Json
        }
        Returns: Json
      }
      can_manage_billing_groups: { Args: never; Returns: boolean }
      read_billing_groups: { Args: never; Returns: Json }
      save_billing_group_atomic: {
        Args: {
          p_confirm_cross_project: boolean
          p_confirm_moves: boolean
          p_delete: boolean
          p_event_ids: string[]
          p_event_versions: Json
          p_expected_revision: number
          p_group_id: string
          p_name: string
          p_request_id: string
        }
        Returns: Json
      }
      approve_event_withdrawal: {
        Args: {
          p_event_id: string;
          p_profile_id: string;
          p_application_id: string;
        };
        Returns: Json;
      };
      create_invoice_atomic: {
        Args: {
          p_invoice: Json;
          p_items: Json;
          p_timelogs: Json;
          p_receipts: Json;
        };
        Returns: Array<{
          invoice_id: string;
          invoice_status: InvoiceStatus;
          invoice_updated_at: string;
          paid_at: string | null;
          timelogs: Json;
          receipts: Json;
        }>;
      };
      delete_event_atomic: {
        Args: {
          p_event_id: string;
          p_expected_updated_at: string;
        };
        Returns: Array<{
          event_id: string;
        }>;
      };
      delete_invoice_atomic: {
        Args: {
          p_invoice_id: string;
          p_expected_status: InvoiceStatus;
          p_expected_updated_at: string;
        };
        Returns: Array<{
          invoice_id: string;
          invoice_status: InvoiceStatus;
          invoice_updated_at: string;
          paid_at: string | null;
          timelogs: Json;
          receipts: Json;
        }>;
      };
      delete_timelog_atomic: {
        Args: {
          p_timelog_id: string;
          p_expected_updated_at: string;
          p_expected_status: TimelogStatus;
        };
        Returns: Json;
      };
      mark_invoice_paid_atomic: {
        Args: {
          p_invoice_id: string;
          p_expected_status: InvoiceStatus;
          p_expected_updated_at: string;
          p_paid_at: string;
        };
        Returns: Array<{
          invoice_id: string;
          invoice_status: InvoiceStatus;
          invoice_updated_at: string;
          paid_at: string | null;
          timelogs: Json;
          receipts: Json;
        }>;
      };
      mark_invoice_sent_atomic: {
        Args: {
          p_invoice_id: string;
          p_expected_updated_at: string;
          p_sent_at: string;
        };
        Returns: Array<{
          invoice_id: string;
          invoice_status: InvoiceStatus;
          invoice_updated_at: string;
          paid_at: string | null;
          timelogs: Json;
          receipts: Json;
        }>;
      };
      import_approved_timelog_atomic: {
        Args: {
          p_timelog_id: string | null;
          p_event_id: string;
          p_contractor_id: string;
          p_expected_updated_at: string | null;
          p_expected_status: TimelogStatus | null;
          p_km: number;
          p_note: string;
          p_days: Json;
        };
        Returns: Json;
      };
      assign_event_crew: {
        Args: {
          p_event_id: string;
          p_profile_id: string;
          p_application_id?: string | null;
          p_days?: Json;
        };
        Returns: Json;
      };
      list_event_crew_assignments: {
        Args: Record<string, never>;
        Returns: Array<{
          event_id: string;
          profile_id: string;
          first_name: string | null;
          last_name: string | null;
        }>;
      };
      list_event_contact_options: {
        Args: Record<string, never>;
        Returns: Array<{
          profile_id: string;
          name: string;
          phone: string | null;
          can_approve_hours: boolean;
        }>;
      };
      handoff_timelogs_for_approval_atomic: {
        Args: {
          p_targets: Json;
        };
        Returns: Json;
      };
      resolve_timelog_approvals_atomic: {
        Args: {
          p_targets: Json;
          p_resolution: 'approved' | 'returned';
          p_note?: string;
          p_billing_quote?: string | null;
        };
        Returns: Json;
      };
      next_self_billing_invoice_sequence: {
        Args: {
          p_invoice_year: number;
          p_supplier_profile_id: string;
        };
        Returns: number;
      };
      remove_event_crew: {
        Args: {
          p_event_id: string;
          p_profile_id: string;
        };
        Returns: Json;
      };
      review_timelog_correction: {
        Args: { p_id: string; p_expected_updated_at: string; p_action: string; p_reason: string; p_report?: Json };
        Returns: Json;
      };
      save_timelog_atomic: {
        Args: {
          p_timelog_id: string | null;
          p_event_id: string;
          p_contractor_id: string;
          p_expected_updated_at: string | null;
          p_expected_status: TimelogStatus | null;
          p_travel?: Json;
          p_km: number;
          p_note: string;
          p_status: TimelogStatus;
          p_days: Json;
        };
        Returns: Json;
      };
      set_current_user_role: {
        Args: {
          p_role: AppRole;
        };
        Returns: void;
      };
      return_ch_timelogs_atomic: {
        Args: { p_targets: Json; p_reason: string };
        Returns: Json;
      };
      transition_timelog_statuses_atomic: {
        Args: {
          p_targets: Json;
          p_expected_status: TimelogStatus;
          p_next_status: TimelogStatus;
        };
        Returns: Json;
      };
      transition_receipt_statuses_atomic: {
        Args: {
          p_receipts: Json;
          p_expected_status: ReceiptStatus;
          p_next_status: ReceiptStatus;
        };
        Returns: Json;
      };
      save_budget_package_events: {
        Args: {
          p_budget_package_id: string;
          p_event_ids: string[];
        };
        Returns: void;
      };
    };
  };
}
