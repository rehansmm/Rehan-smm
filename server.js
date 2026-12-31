import express from 'express';
import QRCode from 'qrcode';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import fs from 'node:fs';
import path from 'node:path';

const app = express();
app.use(express.json({ limit: '1mb' }));

const PORT = Number(process.env.PORT || 3000);
const BRIDGE_KEY = process.env.BRIDGE_KEY;
const SESSION_DIR = process.env.SESSION_DIR || './data/session';

if (!BRIDGE_KEY || BRIDGE_KEY.length < 32) {
  console.error('Set BRIDGE_KEY to a random secret of at least 32 characters.');
  process.exit(1);
}
fs.mkdirSync(path.dirname(SESSION_DIR), { recursive: true });

let sock = null;
let saveCreds = null;
let qrDataUrl = null;
let pairingCode = null;
let status = 'disconnected';
let phoneNumber = null;
let lastError = null;
let connectPromise = null;
let reconnectTimer = null;

function auth(req, res, next) {
  const supplied = req.get('authorization') || '';
  const expected = `Bearer ${BRIDGE_KEY}`;
  if (supplied.length !== expected.length ||
      !Buffer.from(supplied).equals(Buffer.from(expected))) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  next();
}
app.use('/api', auth);

function safeStatus() {
  return {
    ok: true,
    status,
    phoneNumber,
    qr: qrDataUrl,
    pairingCode,
    lastError,
    connected: status === 'connected'
  };
}

async function startSocket() {
  if (connectPromise) return connectPromise;
  connectPromise = (async () => {
    status = 'connecting';
    lastError = null;
    const { state, saveCreds: persistCreds } = await useMultiFileAuthState(SESSION_DIR);
    saveCreds = persistCreds;

    sock = makeWASocket({
      auth: state,
      browser: Browsers.ubuntu('ViralJet Admin'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      logger: (await import('pino')).default({ level: 'silent' })
    });

    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async (update) => {
      const { connection, qr, lastDisconnect } = update;
      if (qr) {
        qrDataUrl = await QRCode.toDataURL(qr);
        pairingCode = null;
        status = 'awaiting_scan';
      }
      if (connection === 'open') {
        status = 'connected';
        qrDataUrl = null;
        pairingCode = null;
        phoneNumber = sock?.user?.id?.split(':')[0]?.split('@')[0] || phoneNumber;
        lastError = null;
      }
      if (connection === 'close') {
        status = 'disconnected';
        const code = lastDisconnect?.error?.output?.statusCode;
        lastError = code ? `Connection closed (${code})` : 'Connection closed';
        sock = null;
        if (code !== DisconnectReason.loggedOut) {
          clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => startSocket().catch(e => {
            lastError = e.message;
          }), 3000);
        } else {
          qrDataUrl = null;
          pairingCode = null;
        }
      }
    });
    return sock;
  })();
  try { return await connectPromise; }
  finally { connectPromise = null; }
}

app.get('/health', (_req, res) => res.json({ ok: true, service: 'ViralJet WhatsApp Bridge' }));
app.get('/api/status', (_req, res) => res.json(safeStatus()));

app.post('/api/connect/qr', async (_req, res) => {
  try {
    if (status === 'connected') return res.json(safeStatus());
    if (!sock) await startSocket();
    res.json({ ok: true, message: 'QR is being generated. Poll /api/status.', ...safeStatus() });
  } catch (e) {
    lastError = e.message;
    res.status(500).json({ ok: false, error: 'Could not start WhatsApp session' });
  }
});

app.post('/api/connect/pair', async (req, res) => {
  try {
    const raw = String(req.body?.phoneNumber || '');
    const number = raw.replace(/\D/g, '');
    if (number.length < 10 || number.length > 15) {
      return res.status(400).json({ ok: false, error: 'Use international format with country code, digits only.' });
    }
    if (status === 'connected') return res.status(409).json({ ok: false, error: 'WhatsApp is already connected.' });
    phoneNumber = number;
    if (!sock) await startSocket();

    // WhatsApp requires the socket to be initialized before requesting a pairing code.
    await new Promise(resolve => setTimeout(resolve, 1800));
    if (!sock || sock.authState?.creds?.registered) {
      return res.status(409).json({ ok: false, error: 'Session is already registered or not ready. Check status.' });
    }
    pairingCode = await sock.requestPairingCode(number);
    status = 'awaiting_pairing';
    res.json({ ok: true, pairingCode, status });
  } catch (e) {
    lastError = e.message;
    res.status(500).json({ ok: false, error: 'Could not generate pairing code. Check server logs and try again.' });
  }
});

app.post('/api/send', async (req, res) => {
  try {
    if (status !== 'connected' || !sock) {
      return res.status(409).json({ ok: false, error: 'WhatsApp is not connected.' });
    }
    const number = String(req.body?.to || '').replace(/\D/g, '');
    const message = String(req.body?.message || '').trim();
    if (number.length < 10 || number.length > 15 || !message || message.length > 4000) {
      return res.status(400).json({ ok: false, error: 'Provide a valid international number and message (max 4000 chars).' });
    }
    const result = await sock.sendMessage(`${number}@s.whatsapp.net`, { text: message });
    res.json({ ok: true, messageId: result?.key?.id || null });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'Message send failed.' });
  }
});

app.post('/api/disconnect', async (_req, res) => {
  try {
    clearTimeout(reconnectTimer);
    if (sock) {
      await sock.logout();
      sock = null;
    }
    fs.rmSync(SESSION_DIR, { recursive: true, force: true });
    qrDataUrl = null;
    pairingCode = null;
    phoneNumber = null;
    status = 'disconnected';
    res.json({ ok: true, status });
  } catch {
    res.status(500).json({ ok: false, error: 'Disconnect failed.' });
  }
});

app.listen(PORT, async () => {
  console.log(`ViralJet WhatsApp Bridge listening on ${PORT}`);
  if (process.env.AUTO_RESTORE !== 'false' && fs.existsSync(SESSION_DIR)) {
    try { await startSocket(); } catch (e) { lastError = e.message; }
  }
});
