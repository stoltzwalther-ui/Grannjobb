# Grannjobb

En marknadsplats där grannar lägger upp småjobb (snöskottning, gräsklippning, hundpromenader m.m.) och ungdomar från 13 år tar jobben och får betalt via Swish.

**Teknik:** Vite + vanlig JavaScript, med [Supabase](https://supabase.com) för inloggning, databas och realtid. Sidan är statisk och kan ligga gratis på Vercel eller Netlify.

## Funktioner

- Konton för **ungdomar** (tar jobb) och **beställare** (lägger upp jobb). Inloggning med e-post och lösenord.
- Åldersgräns per jobb (13, 15, 16 eller 18 år). Databasen stoppar för unga ungdomar.
- Under 16 år krävs att målsman har godkänt (i dag en kryssruta, se "Innan lansering").
- **Adress och telefon visas bara** för den ungdom som har bokat jobbet.
- Flöde: Ledigt → Bokat → Klart → Betalt. Ungdomen ser sina intäkter.
- Listan uppdateras direkt (realtid) när någon lägger upp eller bokar ett jobb.

## Kom igång

### 1. Skapa databasen i Supabase

1. Skapa ett konto och ett nytt projekt på [supabase.com](https://supabase.com). Välj region **Stockholm (eu-north-1)** om den finns, annars Frankfurt.
2. Gå till **SQL Editor → New query**, klistra in hela innehållet i [`supabase/schema.sql`](supabase/schema.sql) och tryck **Run**.
3. Gå till **Project Settings → API** och kopiera **Project URL** och nyckeln **anon public**.

### 2. Kör sidan på din dator (valfritt)

Du behöver [Node.js](https://nodejs.org) version 20 eller senare.

```bash
cp .env.example .env    # fyll sedan i dina två värden från Supabase
npm install
npm run dev
```

Öppna http://localhost:5173.

### 3. Publicera på internet med Vercel

1. Lägg koden i ett repo på GitHub.
2. Logga in på [vercel.com](https://vercel.com) med ditt GitHub-konto → **Add New → Project** → välj repot.
3. Vercel känner igen Vite automatiskt. Lägg till två **Environment Variables**:
   - `VITE_SUPABASE_URL` = din Project URL
   - `VITE_SUPABASE_ANON_KEY` = din anon public-nyckel
4. Tryck **Deploy**. Sidan får en adress som `grannjobb.vercel.app`.

(Netlify fungerar likadant: build command `npm run build`, publish directory `dist`.)

### 4. Berätta för Supabase var sidan ligger

I Supabase: **Authentication → URL Configuration**
- **Site URL**: din adress, t.ex. `https://grannjobb.vercel.app`
- **Redirect URLs**: lägg till samma adress (och `http://localhost:5173` om du kör lokalt)

Annars hamnar bekräftelselänken i mejlet på fel ställe.

### 5. Egen domän (valfritt)

Köp t.ex. `grannjobb.se` hos ett domänföretag. I Vercel: **Project → Settings → Domains → Add** och följ instruktionerna för DNS. Uppdatera sedan Site URL i Supabase till den nya adressen.

## Innan lansering med riktiga användare

- [ ] **Integritetspolicy (GDPR).** Ni sparar namn, e-post, födelseår, adresser och telefonnummer, delvis om barn. Skriv en policy och länka den i sidfoten.
- [ ] **Användarvillkor.** Vem ansvarar om något går sönder eller någon skadar sig?
- [ ] **Riktigt målsmansgodkännande.** I dag kryssar ungdomen själv i att målsman godkänt. Bättre: målsman får ett mejl och godkänner, eller identifierar sig med BankID.
- [ ] **Identifiering av vuxna** med BankID (t.ex. via Criipto, Signicat eller Freja eID).
- [ ] **Egen e-postavsändare.** Supabase inbyggda mejl är begränsade till några få i timmen. Koppla en SMTP-tjänst (t.ex. Resend eller Postmark) under Authentication → Emails.
- [ ] **Omdömen och rapportera-knapp** så att dåliga användare kan stoppas.
- [ ] Kolla Arbetsmiljöverkets regler (AFS om minderåriga) och Skatteverket om ersättning till ungdomar.

## Filer

| Fil | Innehåll |
|---|---|
| `index.html` | Sidans struktur |
| `src/main.js` | All logik: inloggning, jobblista, lägga upp och ta jobb |
| `src/style.css` | Utseende (mörkblå `#142B4A`, limegrön `#A8E65C`, vit) |
| `supabase/schema.sql` | Tabeller, säkerhetsregler och funktioner för databasen |
