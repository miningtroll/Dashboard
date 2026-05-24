# MiningTroll online veröffentlichen

Diese Version läuft lokal mit SQLite und online mit Supabase/Postgres, sobald die Supabase-Variablen gesetzt sind.

Empfohlener Weg:

- GitHub: Code sicher speichern
- Supabase: Datenbank für Work-Daten, Einstellungen, Lohn und Bibliothek
- Render: Node.js-App öffentlich hosten

So bekommst du überall denselben Stand auf PC und Handy.

## 1. GitHub vorbereiten

1. Auf GitHub ein neues privates Repository erstellen, z.B. `miningtroll-dashboard`.
2. Den kompletten Projektordner hochladen:
   `C:\Users\alex\Documents\Codex\2026-05-23\files-mentioned-by-the-user-html`
3. Diese Dateien müssen dabei mit hoch:
   - `server.js`
   - `package.json`
   - `render.yaml`
   - `public/`
   - `supabase-schema.sql`
   - `.gitignore`

Nicht hochladen:
   - `.env`
   - `data/miningtroll.sqlite`

## 2. Supabase-Datenbank erstellen

1. Auf https://supabase.com einloggen.
2. Neues Projekt erstellen.
3. Im Supabase-Projekt links auf `SQL Editor`.
4. Inhalt aus `supabase-schema.sql` einfügen und ausführen.
5. Danach zu `Project Settings` -> `API`.
6. Diese Werte kopieren:
   - `Project URL`
   - `service_role key`

Wichtig: Den `service_role key` niemals öffentlich posten und niemals in GitHub einchecken.

## 3. Render-Webservice erstellen

1. Auf https://render.com einloggen.
2. `New` -> `Web Service`.
3. GitHub-Repository `miningtroll-dashboard` verbinden.
4. Einstellungen:
   - Runtime: `Node`
   - Build Command: leer lassen
   - Start Command: `node server.js`
5. Environment Variables setzen:
   - `NODE_ENV` = `production`
   - `JWT_SECRET` = ein langer zufälliger Text
   - `LOGIN_USERNAME` = `Alex Becker`
   - `LOGIN_PASSWORD_HASH` = SHA-256-Hash deines Passworts
   - `SUPABASE_URL` = deine Supabase Project URL
   - `SUPABASE_SERVICE_ROLE_KEY` = dein Supabase service_role key
6. Deploy starten.

## 4. Domain miningtroll.com verbinden

1. In Render beim Webservice auf `Settings` -> `Custom Domains`.
2. `miningtroll.com` hinzufügen.
3. Render zeigt dir die DNS-Einträge an.
4. Beim Domainanbieter diese DNS-Einträge setzen.
5. Warten, bis Render HTTPS aktiviert hat.

## 5. Test nach dem Deployment

1. Deine Render-URL oder `https://miningtroll.com` öffnen.
2. Mit `Alex Becker` einloggen.
3. Im Work-Bereich einen Testeintrag speichern.
4. Am Handy dieselbe URL öffnen und prüfen, ob der Eintrag erscheint.

## Lokal weiterarbeiten

Lokal einfach:

```powershell
node server.js
```

Dann:

```text
http://localhost:3000
```

Ohne Supabase-Variablen nutzt die App automatisch SQLite in `data/miningtroll.sqlite`.
