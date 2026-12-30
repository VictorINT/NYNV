# Organizator personal 2027

Aplicația React rulează pe GitHub Pages. Datele rămân în Supabase, iar website-ul și pluginul personal folosesc aceeași funcție Postgres pentru validare și salvare. Calendarul și săptămâna de progres folosesc fusul orar `Europe/Bucharest`.

## Dezvoltare locală

Folosește Node.js 22 sau mai recent.

```sh
npm ci
npm test
npm run build
npm run dev
```

Copiază `.env.example` în `.env.local` și completează URL-ul proiectului, cheia publicabilă Supabase și cheia publică VAPID pentru a folosi un proiect real. Testele folosesc o bază Postgres locală prin PGlite și conturi fictive. Site-ul ChatGPT se verifică separat cu `npm --prefix chatgpt-site run build` și `npm --prefix chatgpt-site run validate`.

## Configurare inițială

### Supabase și Google

1. Creează un proiect **Free** în [Supabase Dashboard](https://supabase.com/dashboard). Alege o regiune europeană disponibilă. Instalează Supabase CLI, autentifică-te cu `supabase login`, conectează proiectul cu `supabase link --project-ref <ref>` și aplică migrările cu `supabase db push`.
2. În SQL Editor, adaugă adresa Google autorizată. Folosește adresa personală doar în editorul proiectului.

   ```sql
   insert into organizer_private.settings (owner_email)
   values (lower(trim('<adresa Google autorizată>')))
   on conflict (singleton) do update set owner_email = excluded.owner_email;
   ```

3. Creează un client OAuth Google de tip **Web application**, cu callback-ul indicat de Supabase, `https://<ref>.supabase.co/auth/v1/callback`. În Supabase Authentication activează numai Google. Dezactivează Email, Phone, sign-in anonim și ceilalți provideri. Lasă înscrierea activă pentru prima conectare Google, cu hook-ul de mai jos activ înaintea oricărei conectări.
4. În **Authentication → Hooks**, configurează `public.organizer_before_user_created` pentru **Before User Created** și `public.organizer_access_token` pentru **Custom Access Token**. În **URL Configuration** setează ca Site URL adresa finală, de exemplu `https://victorint.github.io/NYNV/`, și permite explicit callback-ul aplicației locale dacă îl folosești, de exemplu `http://localhost:5173/`. Conectează-te o dată cu contul aprobat și verifică domeniul Sport și sănătate. [Configurarea Google OAuth](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) · [Hook-uri de autentificare](https://supabase.com/docs/guides/auth/auth-hooks)
5. Configurează secretele Edge Functions în Supabase. Generează două valori aleatoare distincte, fiecare de cel puțin 32 de caractere, pentru `ORGANIZER_CHAT_TOKEN` și `ORGANIZER_CRON_TOKEN`. Pentru Web Push, generează o pereche VAPID cu `npx --yes web-push@3.6.7 generate-vapid-keys`. Setează `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` și `VAPID_SUBJECT` (de exemplu, `mailto:<adresă de contact>`). Setează `ORGANIZER_APP_URL` la adresa finală a aplicației. Supabase furnizează automat `SUPABASE_URL` și `SUPABASE_SERVICE_ROLE_KEY` în funcții.
6. Livrează funcțiile cu `supabase functions deploy chat` și `supabase functions deploy reminders`. În **Vault** adaugă `organizer_url` cu URL-ul Supabase și `organizer_cron_token` cu aceeași valoare ca `ORGANIZER_CRON_TOKEN`. Rulează [supabase/cron.sql](supabase/cron.sql) în SQL Editor ca `postgres`. Cron verifică din minut în minut și invocă funcția de push când există remindere de trimis. Prima încercare pornește la următoarea rulare după ora reminderului. [Supabase Cron și Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions)

Pentru a invita pe cineva în propriul spațiu, adaugă adresa Google verificată în SQL Editor, după aplicarea migrărilor:

```sql
insert into organizer_private.invitations (email)
values (lower(trim('<adresa Google invitată>')))
on conflict (email) do nothing;
```

Invitatul se conectează la același URL și primește propriile date. Ghidul **Getting started** apare la prima logare și rămâne disponibil din **Account**. Dacă autentificarea Google este în modul Testing, adaugă adresa și în lista de testeri a clientului OAuth; adaug-o și la clientul Google Health dacă acesta este configurat separat în Testing. Pluginul ChatGPT existent continuă să folosească spațiul proprietarului configurat în `organizer_private.settings`.

### GitHub Pages

Pentru GitHub Free, repository-ul trebuie să fie public. Verifică sursele înainte de a-l face public și păstrează adresele personale, datele și secretele în configurările serviciilor. În **Settings → Pages**, alege **GitHub Actions**. Setează următoarele variabile de repository în **Settings → Secrets and variables → Actions → Variables**:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY` (cheia publicabilă)
- `VITE_VAPID_PUBLIC_KEY` (cheia publică)

Workflow-ul **GitHub Pages** verifică migrările și construiește site-ul. Poate fi pornit manual. Linkurile intrărilor folosesc fragmentul `#intrare/<id>`, astfel încât GitHub Pages să încarce aceeași aplicație la deschiderea directă a unui link. [Configurarea publicării prin GitHub Actions](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

### Pluginul personal

Sursa Site-ului privat este în [chatgpt-site](chatgpt-site). Configurează în mediul Site-ului:

| Variabilă | Valoare |
| --- | --- |
| `OWNER_CHAT_EMAIL` | Adresa verificată a contului ChatGPT care poate folosi pluginul |
| `ORGANIZER_BACKEND_URL` | URL-ul proiectului Supabase |
| `ORGANIZER_APP_URL` | URL-ul GitHub Pages al aplicației |
| `ORGANIZER_CHAT_TOKEN` | Același secret ca la funcția Supabase `chat` |

Marchează `OWNER_CHAT_EMAIL` și `ORGANIZER_CHAT_TOKEN` ca secrete în Sites. Publică Site-ul cu audiență **doar proprietarul**. Conectează pluginul din **Plugins → Personal → Created by you**. Supabase verifică existența proprietarului Google la fiecare operațiune. Site-ul verifică separat identitatea contului ChatGPT pe fiecare apel de instrument. [Pluginuri găzduite cu ChatGPT Sites](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites)

Poți cere „Setează 5 story points și marchează urgent taskul «Trimite oferta»”. Pluginul caută taskul, îl actualizează prin `modifica_intrare` și returnează linkul. Poți seta sau scoate un termen, modifica dependențele, finaliza sau redeschide taskul și înregistra motivul amânării. Pentru un subtask sau un pas următor, `salveaza_intrari` primește și ID-ul taskului părinte.

### Sarcini Dot

Pentru un eveniment pe care vrei să îl urmărești, alege sursa și frecvența în conversația cu Dot. Poți folosi următoarea instrucțiune:

> Verifică [sursa oficială] [frecvența] pentru programarea confirmată a [meciului sau turneului]. Când apare data și ora de start, salvează evenimentul prin instrumentul `actualizeaza_meci` al organizatorului 2027. Include URL-ul sursei și ora de start cu offset. Refolosește aceeași cheie stabilă pentru meci, fără dată, oră sau URL în cheie, și actualizează intrarea dacă se schimbă programarea. Trimite-mi linkul returnat în ChatGPT. Dacă scrierea cere aprobare, spune-mi că salvarea este în așteptare. Dacă instrumentul nu este disponibil în fundal, spune-mi și include sursa și ora ca să pot salva din conversație.

**Watchlist → Sports** și **Calendar** afișează aceeași programare salvată prin `actualizeaza_meci`. Folosește prefixul `football:`, `tennis:` sau `f1:` în `tracking_key`, urmat de identificatorul stabil al evenimentului. De exemplu, `f1:2027:monaco:race` păstrează cursa separată de calificări și rămâne identic dacă ora se schimbă.

Dot folosește permisiunile asociate pluginului. Salvează manual din conversație dacă o rulare în fundal nu poate scrie. [Sarcini Dot](https://learn.chatgpt.com/docs/dots/tasks-and-memory)

### Google Health pentru Fitbit

**Areas → Health** afișează pașii și pulsul în repaus din ziua curentă, somnul principal încheiat azi și graficele ultimelor șapte zile complete din datele Fitbit și Google, separat de bifele manuale din organizator. Integrarea citește la deschiderea paginii sau la **Refresh**. Serverul păstrează doar credentialul de conectare criptat, iar valorile nu sunt salvate în organizator sau trimise pluginului ChatGPT.

1. În Google Cloud, activează **Google Health API**, adaugă contul personal Google autorizat al organizatorului ca utilizator de test și creează un client OAuth **Web application** separat pentru Google Health. Contul trebuie să fie și cel conectat la aplicația Google Health. Adaugă callback-ul `https://<project-ref>.supabase.co/functions/v1/google-health`. [Configurare Google Cloud și OAuth](https://developers.google.com/health/setup)
2. În **Data Access** alege doar scope-urile Google Health `activity_and_fitness.readonly`, `sleep.readonly` și `health_metrics_and_measurements.readonly`. Conectarea folosește și `openid` și `email` pentru verificarea contului. În **Testing**, Google expiră refresh token-ul după șapte zile și pagina oferă reconectare. [Permisiuni Google Health](https://developers.google.com/health/scopes)
3. Configurează în Supabase `GOOGLE_HEALTH_CLIENT_ID`, `GOOGLE_HEALTH_CLIENT_SECRET` și `GOOGLE_HEALTH_ENCRYPTION_KEY`. Pentru cheia de criptare folosește `openssl rand -hex 32`. Păstrează cheia între deploy-uri, deoarece protejează credentialele deja salvate. `ORGANIZER_APP_URL` trebuie să fie URL-ul paginii GitHub Pages.
4. Aplică migrările și publică funcția `google-health` pe proiectul Supabase. Deschide **Areas → Health → Connect Google Health** și acordă acces. **Disconnect** revocă accesul și elimină credentialul local.

## Verificare cu conturile reale

1. Autentifică-te cu Google și salvează o intrare fictivă. Dintr-un profil separat, confirmă că al doilea cont Google este refuzat. Cu doar cheia publicabilă și fără sesiune verifică faptul că atât `snapshot`, cât și `save` sunt refuzate de RPC.
2. Pe telefon, activează pluginul și trimite un mesaj cu un task, un documentar și o intrare ambiguă. Deschide linkurile confirmate din ChatGPT. Mută intrarea ambiguă din Inbox și verifică textul original. Caut-o apoi în aplicație și în chat.
3. Pe iPhone, instalează aplicația pe ecranul principal din Safari, apoi apasă **Notificări → Activează notificările**. Confirmă că un reminder se vede în calendar și fără push pe un al doilea dispozitiv. [Web Push pe iPhone](https://webkit.org/blog/13878/)
4. Folosește un eveniment fictiv cu o oră de start la mai mult de 30 de minute în viitor și o sursă de probă declarată. Într-o sarcină Dot în fundal, cere salvarea intrării prin plugin și verifică linkul returnat. Cere o reprogramare cu aceeași cheie stabilă, înainte de reminderul inițial. Confirmă că în calendar există o singură intrare și că dispozitivul primește reminderul actualizat cu aplicația închisă. Dacă scrierea este blocată, verificarea Dot rămâne neconfirmată și poți reface capturarea din conversație.
5. Supabase Free poate pune proiectul pe pauză după o săptămână de inactivitate. Cât timp este în pauză, salvările și reminderele sunt indisponibile. [Condițiile Supabase Free](https://supabase.com/pricing)

### Idei de startup

În ChatGPT, activează pluginul organizatorului și spune „Salvează ideea asta la Startup Ideas, cu documentele pe care le-am pregătit”. Pluginul poate salva textul integral al documentelor sau linkuri HTTPS către fișiere existente. Deschide linkul pe care îl returnează sau intră în **Startup Ideas** din meniul site-ului.
