// THEOS LEDGER SUPABASE CONFIGURATION

// Replace these with your own Supabase project details.
// Use the publishable key (or legacy anon key), NEVER the service-role key.

window.SUPABASE_URL = "https://dplxphiynsfzrcwujuhw.supabase.co";

window.SUPABASE_ANON_KEY = "sb_publishable_HvCgVjbA7mdh8bcPN7bS5A_JyWuByTZ";

if (
    !window.SUPABASE_URL ||
    !window.SUPABASE_ANON_KEY ||
    window.SUPABASE_URL.includes("YOUR_") ||
    window.SUPABASE_ANON_KEY.includes("YOUR_")
) {
    console.error("THEOS LEDGER: Supabase configuration is incomplete.");
}

window.supabaseClient = window.supabase.createClient(
    window.SUPABASE_URL,
    window.SUPABASE_ANON_KEY,
    {
        auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true
        }
    }
);