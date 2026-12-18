# TrackPro — full-stack delivery tracking platform

This project includes:
- Public customer tracking portal.
- Administrator sign-in with bcrypt password verification and rate limiting.
- Server-side sessions stored in PostgreSQL.
- Automatic unique tracking number generation.
- Shipment creation, status updates, history, and deletion.
- Optional email (SMTP), SMS, and WhatsApp notifications via configured providers.
- Responsive website branding for TrackPro.

## Important: domain and hosting
A free domain *name* such as `trackpro.com` is not included. A free hosting subdomain such as `your-app.onrender.com` may be available from a hosting provider, subject to its current plan and terms. You must create the hosting/database accounts and deploy the project yourself; this package cannot register a domain or publish the site on your behalf. Check current free-tier limits before launch.

## Run locally
1. Install Node.js 20 or newer and PostgreSQL.
2. Copy `.env.example` to `.env`.
3. Create a PostgreSQL database and set `DATABASE_URL`.
4. Create a long random `SESSION_SECRET` (at least 32 characters).
5. Set `ADMIN_EMAIL`.
6. Generate a password hash:
   `node make-password-hash.js 'Use-a-unique-long-password'`
   Copy the printed hash into `ADMIN_PASSWORD_HASH` in `.env`.
7. Install and start:
   `npm install`
   `npm start`
8. Open `http://localhost:3000`.

The first administrator is configured through environment variables. There is no public admin registration page.

## Email, SMS and WhatsApp
- Email: configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`.
- SMS: configure Twilio account SID, auth token, and an approved sender number.
- WhatsApp: configure a Twilio WhatsApp sender and follow the provider's WhatsApp template/consent rules. WhatsApp delivery generally requires an approved sender and, for business-initiated messages, approved templates.
- Add the customer's email/phone/WhatsApp number when creating a shipment. On shipment updates, configured channels are attempted. Failed notifications are logged by the server.

Provider messaging fees, sender approvals, and local regulations may apply. Never send messages to people who have not agreed to receive them.

## Deploy using a free subdomain
A typical low-cost deployment is:
1. Create a PostgreSQL database with a provider that offers a free tier (for example, Neon; check its current terms).
2. Create a Node web service with a provider that offers a free web-service tier (for example, Render; check its current terms and sleeping/availability limits).
3. Connect your Git repository and set the build/start command to `npm install` / `npm start`.
4. Add all required environment variables from `.env.example` in the hosting dashboard. Set `BASE_URL` to your assigned HTTPS service URL and `COOKIE_SECURE=true`.
5. Use the free provider subdomain assigned to your service, such as `your-service.onrender.com`, if available. A custom domain usually costs money.
6. Test admin login, create a test shipment, update it, and test customer tracking before sharing the URL.

## Production checklist
- Use HTTPS and `COOKIE_SECURE=true`.
- Keep `.env`, database URLs, admin password and provider tokens private.
- Use a strong unique administrator password and rotate it if exposed.
- Configure database backups and monitoring.
- Configure SPF/DKIM/DMARC for reliable email delivery.
- Obtain consent for customer notifications and publish privacy/terms information.
- Add staff roles, audit logs, data retention policy and operational support before handling real customer shipments.
- This app tracks updates entered by your staff; it does not automatically receive carrier scan events. A courier API integration is required for automatic carrier tracking.
