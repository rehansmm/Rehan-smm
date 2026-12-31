# ViralJet Admin WhatsApp Bridge

A single-admin WhatsApp Web companion-device bridge using the open-source Baileys library. This is **not** the official WhatsApp Business Platform/API and is not affiliated with WhatsApp.

## Important cautions

- Linking through Baileys uses WhatsApp Web's unofficial protocol. It may stop working after protocol changes and may expose the account to restrictions under WhatsApp's terms.
- Use only for your own admin account and messages to people who have agreed to receive them. Do not bulk-message, spam, or contact people without consent.
- The bridge key is a secret. Never put it in browser/frontend code or share it in screenshots.
- Use persistent storage for `/app/data`; otherwise the linked session can be lost on redeploy.
- The simple multi-file auth store is suitable for a small single-admin deployment, not a high-scale production system.

## Deploy

1. Create a new Railway project and deploy this ZIP/repository using the included Dockerfile.
2. Add environment variable `BRIDGE_KEY` with a long random secret (at least 32 characters). Keep it private.
3. Add a persistent volume mounted at `/app/data`.
4. Generate a public HTTPS domain.
5. Open `https://YOUR-DOMAIN/health`. It should return `{"ok":true,...}`.
6. In Base44 secrets set:
   - `WHATSAPP_BRIDGE_URL` = `https://YOUR-DOMAIN` (no trailing slash)
   - `WHATSAPP_BRIDGE_KEY` = exactly the same value as Railway `BRIDGE_KEY`

## API

All `/api/*` routes require header `Authorization: Bearer YOUR_BRIDGE_KEY`.

- `GET /health` — public health check
- `GET /api/status` — current connection status, QR data URL and pairing code
- `POST /api/connect/qr` — start QR connection
- `POST /api/connect/pair` JSON: `{"phoneNumber":"923001234567"}` — request pairing code
- `POST /api/send` JSON: `{"to":"923001234567","message":"Hello"}` — send a text message
- `POST /api/disconnect` — log out and delete the saved session

Phone numbers must include country code and digits only. For Pakistan use `92` followed by the mobile number without the leading `0`.

## Base44 integration note

The Base44 backend must call these endpoints server-side and pass the bridge key as a Bearer token. Do not call protected endpoints directly from public browser code. Poll `/api/status` while connecting; display Connected only when `connected: true`.

## Pairing

In WhatsApp on the phone:
Settings → Linked Devices → Link a Device → Link with phone number instead.
Enter the code returned by `POST /api/connect/pair`.

## Troubleshooting

- If pairing code generation fails, check Railway logs and ensure the server has finished initializing the socket.
- If the QR changes, use the newest QR from `/api/status`.
- If the account is logged out, reconnect by QR or pairing code.
- Keep the Railway service and persistent volume running.
