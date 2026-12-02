
const supabase = window.supabaseClient;

export async function login(email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password
    });

    if (error) throw error;

    const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("id, full_name, role")
        .eq("id", data.user.id)
        .single();

    if (profileError || profile?.role !== "admin") {
        await supabase.auth.signOut();
        throw new Error("This account is not authorised to access THEOS LEDGER.");
    }

    return {
        user: data.user,
        profile
    };
}

export async function getAuthenticatedUser() {
    const { data, error } = await supabase.auth.getSession();

    if (error) throw error;

    if (!data.session) return null;

    const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("id, full_name, role")
        .eq("id", data.session.user.id)
        .single();

    if (profileError || profile?.role !== "admin") {
        await supabase.auth.signOut();
        return null;
    }

    return {
        user: data.session.user,
        profile
    };
}

export async function logout() {
    const { error } = await supabase.auth.signOut();

    if (error) throw error;
}

export function watchAuthentication(callback) {
    return supabase.auth.onAuthStateChange((event, session) => {
        callback(event, session);
    });
}
