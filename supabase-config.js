// Isi dengan Project URL dan anon/publishable key dari Supabase Dashboard.
// Jangan pernah menaruh service_role/secret key di file browser.
window.RUANGUJI_SUPABASE_CONFIG = {
  url: "https://uqniyqzwjuqxayaduagl.supabase.co",
  anonKey: "sb_publishable_n00kgIb_B-9tlAcGYlj52w_srJtgFGH"
};

const config = window.RUANGUJI_SUPABASE_CONFIG;
const configured = config.url.startsWith("https://") &&
  !config.url.includes("PROJECT_ID") &&
  config.anonKey &&
  !config.anonKey.includes("YOUR_SUPABASE");
window.ruangujiSupabase = configured && window.supabase
  ? window.supabase.createClient(config.url, config.anonKey)
  : null;


