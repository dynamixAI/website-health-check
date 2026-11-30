# Deploying

## One-time setup

1. In the Cloudflare dashboard go to **Turnstile**, add a widget for `check.dynamixai.co.uk`, and copy the site key and secret key.
2. Put the site key in `wrangler.toml` under `[vars]` as `TURNSTILE_SITE_KEY`. The site key is public.
3. Store the secret key (this one is private):

   ```bash
   npx wrangler login
   npx wrangler secret put TURNSTILE_SECRET
   ```

4. Deploy:

   ```bash
   npm run deploy
   ```

The address `check.dynamixai.co.uk` is set in `wrangler.toml` under `routes`, so Cloudflare connects it and issues the certificate on deploy. The `workers.dev` address and preview links are turned off there too, so the checker has only one way in.

## Every release

```bash
npm test
npm run audit
npm run deploy
```

## Checking it's live

```bash
curl -sI https://check.dynamixai.co.uk/ | grep -i content-security-policy
curl -s https://check.dynamixai.co.uk/api/config
```

The second command should show your site key and nothing else.

## If something goes wrong

```bash
npx wrangler tail
npx wrangler rollback
```

`tail` shows live logs. `rollback` puts the previous version back.
