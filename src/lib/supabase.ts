import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const rememberPreferenceKey = "ms-factory-remember-me";

const authStorage = {
  getItem(key: string) {
    const preference = localStorage.getItem(rememberPreferenceKey);
    if (preference === "true") return localStorage.getItem(key);
    if (preference === "false") return sessionStorage.getItem(key);
    return localStorage.getItem(key) ?? sessionStorage.getItem(key);
  },
  setItem(key: string, value: string) {
    const storage = localStorage.getItem(rememberPreferenceKey) === "true" ? localStorage : sessionStorage;
    storage.setItem(key, value);
  },
  removeItem(key: string) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  },
};

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey);

export const supabase = isSupabaseConfigured
  ? createClient<Database>(supabaseUrl, supabasePublishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        storage: authStorage,
      },
    })
  : null;
