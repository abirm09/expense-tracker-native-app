# Expense Tracker

Multi-user Expo/React Native expense tracker backed by Supabase. Every signed-in
account owns a fully isolated set of accounts, categories, transactions, budgets,
contacts and its own 5-digit PIN.

## Database setup

Run these files in the Supabase SQL Editor in order:

1. `supabase/schema.sql` — base tables, RLS and RPCs.
2. `supabase/multiuser_migration.sql` — per-user defaults, tighter RLS and
   multi-account safety (recommended for every existing project).
3. `supabase/fix_multiuser_queries.sql` — **run this on an existing project**
   if accounts/categories/transactions are empty or signup fails with
   `Database error saving new user`. It repairs the legacy `accounts` table,
   backfills per-user defaults and re-links old global categories. It is
   idempotent, so it is safe to run more than once.
4. `supabase/add_receivable_payable_ledger.sql` — contacts and the
   Receivable & Payable ledger.
5. `supabase/security_hardening.sql` — **required on every project.** Hides
   the PIN hash from the client, rate-limits PIN guesses, blocks transactions
   and budgets that reference another user's accounts/categories/contacts,
   locks down the seed helpers and fixes balance recalculation. Idempotent.
6. `supabase/ai_settings.sql` — AI providers, encrypted API keys (Supabase
   Vault), the model catalog with prices, usage tracking and the owner-only
   admin RPCs. Idempotent. Then make yourself the owner:

   ```sql
   insert into public.app_admins (user_id)
   select id from auth.users where email = 'you@example.com'
   on conflict do nothing;
   ```

7. `supabase/ai_user_keys_and_tools.sql` — each user's own AI keys, the
   assistant's tools, MCP access tokens and approvals. Run it after
   `ai_settings.sql`. Idempotent.

Then deploy the Edge Functions from `apps/mobile`:

```sh
supabase functions deploy ai-settings ai-chat --project-ref <your-project-ref>
supabase functions deploy mcp --no-verify-jwt --project-ref <your-project-ref>
```

`mcp` needs `--no-verify-jwt` because MCP apps send the user's access token, not
a Supabase login. The function checks that token itself.

## AI assistant

**Your own key.** Everyone adds a key for Anthropic, OpenAI or Gemini under
**AI Settings**, tests it and picks a model. The provider bills that person
directly, so set a spending limit there.

- Keys are write-only: they are stored in Supabase Vault and the app only ever
  sees the last four characters. Only the Edge Functions use the decrypted key.
- Whoever operates the Supabase project can technically read stored keys. Say
  so to your users, or have them host their own copy.

**Shared key (owner, optional).** The owner also manages the model catalog and
can add shared keys on the same screen. Sharing is off by default. When it is
on, people without a key use the owner's, up to a daily number of messages each.
A user's own key is never replaced by the shared one when it fails.

**Chat.** The assistant answers from the user's real entries and prepares new
ones as drafts. Nothing is saved until the user presses Save.

## Connect Claude or another MCP app

1. In the app, open **AI Assistant → AI Tools & MCP** and create an access token.
2. Add a remote MCP server with the URL
   `https://<your-project-ref>.supabase.co/functions/v1/mcp` and the header
   `Authorization: Bearer <token>`. For Claude Code:

   ```sh
   claude mcp add --transport http expense-tracker <url> --header "Authorization: Bearer <token>"
   ```

Entries from MCP apps wait for approval on that screen. Users can turn approval
off; a daily limit then applies. They also choose which tools apps may use, and
can remove a token at any time. Tokens last 90 days and only their hash is stored.

ChatGPT is not supported yet: its connectors need OAuth.

## Accounts

The app's login screen supports **Sign In**, **Create Account**, and **Forgot password**. Each new account is seeded with its own default accounts and categories by the database trigger.

## Authentication setup (required)

In **Supabase Dashboard → Authentication**:

1. **Providers → Email**: enable Email. Decide whether **Confirm email** is on.
2. **URL Configuration**:
   - **Site URL**: your production web URL, or `http://localhost:8081` for local web.
     This is Supabase's **fallback** redirect. If it is left at the default
     `http://localhost:3000`, every auth email whose redirect is not
     allow-listed will point there instead of at the app.
   - **Redirect URLs** — add all of these:
     - `expensetracker://**` (production/development builds)
     - `exp://**` (Expo Go)
     - `http://localhost:8081/auth/callback` (web)

The app builds its redirect from `Linking.createURL('auth/callback')` (see `src/lib/auth-redirect.ts`), so changing the `scheme` in `app.json` also requires updating the allow-list above. In development, the app logs the exact URL it sends to Supabase (`[auth] password reset redirectTo: ...`).

**What the flow does**

- Confirmation, recovery and magic-link emails open the app directly.
- The deep link is exchanged for a session (`?code=` for PKCE, `?token_hash=`, or `#access_token=`), so a confirmed user lands inside the app already signed in.
- Password reset opens a dedicated **Set a New Password** screen; no password is ever sent by email.
- If a confirmation email never arrives, the sign-in screen offers **Resend confirmation email**.

### Password reset troubleshooting

- **The email links to `localhost:3000`** — the redirect sent by the app is not
  in **Redirect URLs**, so Supabase replaced it with the **Site URL**. Add the
  URL printed in the dev console (or the wildcards above) and update the Site URL.
- **The link opens but the app shows no reset screen** — make sure the link was
  opened on the **same device** that requested the reset. The PKCE code verifier
  is stored on that device, so a link opened on another phone or computer cannot
  complete the exchange.
- **The email template was customized** — keep the button pointing at
  `{{ .ConfirmationURL }}`. If it uses `{{ .SiteURL }}` instead, Supabase ignores
  the app's redirect and always uses the Site URL.

> Supabase's built-in email service is rate-limited to a few messages per hour. Configure **custom SMTP** before production use.

## Get started

This app lives in a pnpm workspace (`apps/mobile`). From the repository root:

1. Install dependencies

   ```bash
   corepack enable
   pnpm install
   ```

2. Start the app

   ```bash
   pnpm start            # or: pnpm --filter mobile start
   ```

Run EAS commands from this folder (`apps/mobile`), where `eas.json` lives:

```bash
cd apps/mobile
pnpm dlx eas-cli@latest build --profile preview
```

In the output, you'll find options to open the app in a

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

### Other setup steps

- To set up ESLint for linting, run `pnpm lint`, or follow our guide on ["Using ESLint and Prettier"](https://docs.expo.dev/guides/using-eslint/)
- If you'd like to set up unit testing, follow our guide on ["Unit Testing with Jest"](https://docs.expo.dev/develop/unit-testing/)
- Learn more about the TypeScript setup in this template in our guide on ["Using TypeScript"](https://docs.expo.dev/guides/typescript/)

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.
