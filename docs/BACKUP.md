# Backup
Weekly: owner exports CSV from dashboard; admin exports customers/transactions/cafes from Supabase Table Editor; store two copies (Drive + local), test restore quarterly. Free Supabase pauses after inactivity and has no PITR backups — CSV is the safety net. Never export service_role key.
