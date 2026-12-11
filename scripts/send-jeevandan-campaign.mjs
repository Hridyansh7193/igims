import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  MARKETING_EMAIL_SUBJECT,
  MARKETING_PROMO_CODE,
  MARKETING_PROMO_CAPTION,
  buildJeevandanMarketingHtml,
  sendResendBatch,
  sendResendSingle,
} from '../api/_marketingEmail.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const SENT_LOG_PATH = path.join(__dirname, '.jeevandan-sent-log.jsonl');

function loadEnvFiles() {
  for (const name of ['.env', '.env.local']) {
    const filePath = path.join(ROOT_DIR, name);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

function parseArgs(argv) {
  const args = {
    dryRun: true,
    send: false,
    testTo: '',
    testName: 'Delegate',
    csvPath: '',
    limit: 0,
    ignoreLog: false,
    batchSize: 50,
    delayMs: 600,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--send') {
      args.send = true;
      args.dryRun = false;
    } else if (token === '--dry-run') {
      args.dryRun = true;
      args.send = false;
    } else if (token === '--test-to') {
      args.testTo = (argv[++i] || '').trim();
      args.dryRun = false;
    } else if (token === '--name') {
      args.testName = (argv[++i] || 'Delegate').trim() || 'Delegate';
    } else if (token === '--csv') {
      args.csvPath = (argv[++i] || '').trim();
    } else if (token === '--limit') {
      const num = Number(argv[++i]);
      if (Number.isFinite(num) && num > 0) args.limit = Math.floor(num);
    } else if (token === '--ignore-log' || token === '--repeat') {
      args.ignoreLog = true;
    } else if (token === '--help' || token === '-h') {
      printUsageAndExit(0);
    }
  }
  return args;
}

function printUsageAndExit(code = 0) {
  console.log(`
Usage:
  node scripts/send-jeevandan-campaign.mjs [options]

Options:
  --dry-run            Default. Shows recipient count, sample recipients, and promo status without sending.
  --test-to <email>    Sends a single test email using Resend so you can inspect images and layout first.
  --name <firstName>   First name to use with --test-to (default: "Delegate").
  --csv <path>         Read recipients from a CSV file (columns: email,first_name) instead of querying Supabase.
  --limit <n>          Only send to the first N recipients when running --send.
  --repeat             Send again even to emails already recorded in scripts/.jeevandan-sent-log.jsonl (alias: --ignore-log).
  --send               Send the campaign to unpaid registrants via Resend.
`);
  process.exit(code);
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function extractFirstName(rawName, fallbackEmail = '') {
  const cleaned = String(rawName || '').trim();
  if (cleaned) {
    const first = cleaned.split(/\s+/)[0];
    if (first) return first.charAt(0).toUpperCase() + first.slice(1);
  }
  const local = String(fallbackEmail || '').split('@')[0]?.replace(/[._0-9-]+/g, ' ').trim();
  if (local) {
    const first = local.split(/\s+/)[0];
    if (first && first.length >= 2) return first.charAt(0).toUpperCase() + first.slice(1);
  }
  return 'Delegate';
}

function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

function loadRecipientsFromCsv(csvPath) {
  const resolved = path.isAbsolute(csvPath) ? csvPath : path.resolve(process.cwd(), csvPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`CSV file not found: ${resolved}`);
  }
  const lines = fs.readFileSync(resolved, 'utf8').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length === 0) return [];

  const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/^["']|["']$/g, ''));
  const emailIdx = header.findIndex((h) => h === 'email' || h === 'attendee_email');
  const nameIdx = header.findIndex((h) => h === 'first_name' || h === 'name' || h === 'full_name');
  const startRow = emailIdx !== -1 ? 1 : 0;

  const deduped = new Map();
  for (let i = startRow; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const email = normalizeEmail(cols[emailIdx !== -1 ? emailIdx : 0]);
    if (!isValidEmail(email)) continue;
    const rawName = nameIdx !== -1 ? cols[nameIdx] : cols[1] || '';
    if (!deduped.has(email)) {
      deduped.set(email, {
        email,
        firstName: extractFirstName(rawName, email),
      });
    }
  }
  return [...deduped.values()];
}

async function fetchAllRows(supabase, table, selectCols) {
  const rows = [];
  const pageSize = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select(selectCols)
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`Failed reading ${table}: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

async function fetchAllAuthUsers(supabase) {
  const users = [];
  let page = 1;
  const perPage = 1000;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error(`Failed listing auth.users: ${error.message}`);
    const batch = data?.users || [];
    users.push(...batch);
    if (batch.length < perPage) break;
    page += 1;
  }
  return users;
}

function addPaidRows(rows, paidUserIds, paidEmails) {
  for (const row of rows || []) {
    if (row.payment_status !== 'PAID') continue;
    if (row.user_id) paidUserIds.add(row.user_id);
    const email = normalizeEmail(row.email || row.attendee_email);
    if (email) paidEmails.add(email);
  }
}

async function loadRecipientsFromSupabase() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    process.env.SERVICE_ROLE_KEY;

  if (!url) {
    throw new Error('Missing VITE_SUPABASE_URL / SUPABASE_URL in environment or .env');
  }
  if (!serviceKey) {
    throw new Error(
      'Missing SUPABASE_SERVICE_ROLE_KEY in environment or .env.\n' +
      'Either set SUPABASE_SERVICE_ROLE_KEY, OR run scripts/unpaid-br-registrants.sql in Supabase SQL Editor, download CSV, and run with --csv <file.csv>.'
    );
  }

  const supabase = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const urlB = (process.env.SUPABASE_B_URL || '').trim();
  const keyB = (process.env.SUPABASE_B_SERVICE_ROLE_KEY || '').trim();
  const supabaseB =
    urlB && keyB
      ? createClient(urlB, keyB, { auth: { autoRefreshToken: false, persistSession: false } })
      : null;

  const queries = [
    fetchAllAuthUsers(supabase),
    fetchAllRows(supabase, 'participants', 'user_id, email, first_name, payment_status'),
    fetchAllRows(supabase, 'basic_registrations', 'user_id, payment_status'),
    fetchAllRows(supabase, 'tickets', 'user_id, attendee_email, payment_status'),
  ];
  if (supabaseB) {
    queries.push(
      fetchAllRows(supabaseB, 'participants', 'user_id, email, payment_status'),
      fetchAllRows(supabaseB, 'basic_registrations', 'user_id, payment_status'),
      fetchAllRows(supabaseB, 'tickets', 'user_id, attendee_email, payment_status')
    );
  }

  const [authUsers, participants, basicRegs, tickets, partB, brB, tktB] = await Promise.all(queries);

  const paidUserIds = new Set();
  const paidEmails = new Set();

  addPaidRows(participants, paidUserIds, paidEmails);
  addPaidRows(basicRegs, paidUserIds, paidEmails);
  addPaidRows(tickets, paidUserIds, paidEmails);
  if (supabaseB) {
    addPaidRows(partB, paidUserIds, paidEmails);
    addPaidRows(brB, paidUserIds, paidEmails);
    addPaidRows(tktB, paidUserIds, paidEmails);
  }

  const participantByUserId = new Map();
  for (const p of participants) {
    if (p.user_id) participantByUserId.set(p.user_id, p);
  }

  const unpaidByEmail = new Map();

  for (const u of authUsers) {
    const email = normalizeEmail(u.email);
    if (!isValidEmail(email)) continue;
    if (paidUserIds.has(u.id) || paidEmails.has(email)) continue;

    const p = participantByUserId.get(u.id);
    const metaName = u.user_metadata?.full_name || u.user_metadata?.name || '';
    unpaidByEmail.set(email, {
      email,
      firstName: extractFirstName(p?.first_name || metaName, email),
    });
  }

  for (const p of participants) {
    const email = normalizeEmail(p.email);
    if (!isValidEmail(email)) continue;
    if ((p.user_id && paidUserIds.has(p.user_id)) || paidEmails.has(email)) continue;

    if (!unpaidByEmail.has(email)) {
      unpaidByEmail.set(email, {
        email,
        firstName: extractFirstName(p.first_name, email),
      });
    }
  }

  return [...unpaidByEmail.values()];
}

async function verifyPromoActive() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (url && key) {
    try {
      const supabase = createClient(url, key, { auth: { persistSession: false } });
      const { data } = await supabase
        .from('promo_codes')
        .select('code, is_active')
        .ilike('code', MARKETING_PROMO_CODE)
        .limit(1)
        .maybeSingle();

      if (data && !data.is_active) {
        console.warn(`[Warning] Promo code ${MARKETING_PROMO_CODE} exists in Supabase but is currently INACTIVE!`);
      }
    } catch (err) {
      console.warn('[Warning] Could not check JEEVANDAN status in Supabase:', err.message);
    }
  }

  return MARKETING_PROMO_CAPTION;
}

function loadSentLog() {
  if (!fs.existsSync(SENT_LOG_PATH)) return new Set();
  const sent = new Set();
  const lines = fs.readFileSync(SENT_LOG_PATH, 'utf8').split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    try {
      const entry = JSON.parse(line);
      if (entry.email) sent.add(normalizeEmail(entry.email));
    } catch (_) {}
  }
  return sent;
}

function appendSentLog(entries) {
  if (!entries.length) return;
  const lines = entries.map((e) => JSON.stringify(e)).join('\n') + '\n';
  fs.appendFileSync(SENT_LOG_PATH, lines, 'utf8');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  loadEnvFiles();
  const args = parseArgs(process.argv.slice(2));
  const promoCaption = await verifyPromoActive();

  const fromEmail = (process.env.RESEND_FROM_EMAIL || '').trim();
  const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
  const replyTo = (process.env.GMAIL_USER || '').trim();

  if (args.testTo) {
    if (!isValidEmail(args.testTo)) throw new Error(`Invalid --test-to email: ${args.testTo}`);
    if (!resendApiKey) throw new Error('RESEND_API_KEY is empty in .env');
    if (!fromEmail) throw new Error('RESEND_FROM_EMAIL is empty in .env');

    const html = buildJeevandanMarketingHtml({
      firstName: args.testName,
      promoCode: MARKETING_PROMO_CODE,
      promoCaption,
    });

    console.log(`Sending test email to ${args.testTo} from ${fromEmail}...`);
    const result = await sendResendSingle(resendApiKey, {
      from: fromEmail,
      ...(replyTo ? { reply_to: replyTo } : {}),
      to: [args.testTo],
      subject: `[TEST] ${MARKETING_EMAIL_SUBJECT}`,
      html,
    });
    console.log('Test email sent successfully. Resend ID:', result?.id || result);
    return;
  }

  const recipients = args.csvPath
    ? loadRecipientsFromCsv(args.csvPath)
    : await loadRecipientsFromSupabase();

  const alreadySent = args.ignoreLog ? new Set() : loadSentLog();
  const pending = recipients.filter((r) => !alreadySent.has(r.email));
  const targetList = args.limit > 0 ? pending.slice(0, args.limit) : pending;

  console.log("--- Cerebrexia '26 — JEEVANDAN Resend Campaign ---");
  console.log(`Source:           ${args.csvPath ? `CSV (${args.csvPath})` : 'Supabase (auth.users + participants)'}`);
  console.log(`From:             ${fromEmail || '(NOT SET)'}`);
  console.log(`RESEND_API_KEY:   ${resendApiKey ? 'SET' : 'EMPTY (required to send)'}`);
  console.log(`Promo Caption:    ${promoCaption}`);
  console.log(`Unpaid Total:     ${recipients.length}`);
  console.log(`Already Logged:   ${recipients.length - pending.length}${args.ignoreLog ? ' (ignored via --repeat)' : ''}`);
  console.log(`To Send Now:      ${targetList.length}`);
  console.log('Sample Recipients:', targetList.slice(0, 5));

  if (args.dryRun) {
    console.log('\n[DRY RUN] No emails were sent.');
    console.log('Next: run `--test-to you@example.com`, `--send`, or `--repeat --send` to re-send.');
    return;
  }

  if (!resendApiKey) throw new Error('RESEND_API_KEY is empty in .env');
  if (!fromEmail) throw new Error('RESEND_FROM_EMAIL is empty in .env');
  if (targetList.length === 0) {
    console.log('All unpaid recipients were already logged. Re-run with `--repeat --send` to send again.');
    return;
  }

  let sentCount = 0;
  for (let i = 0; i < targetList.length; i += args.batchSize) {
    const chunk = targetList.slice(i, i + args.batchSize);
    const payloads = chunk.map((r) => ({
      from: fromEmail,
      ...(replyTo ? { reply_to: replyTo } : {}),
      to: [r.email],
      subject: MARKETING_EMAIL_SUBJECT,
      html: buildJeevandanMarketingHtml({
        firstName: r.firstName,
        promoCode: MARKETING_PROMO_CODE,
        promoCaption,
      }),
    }));

    let result;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        result = await sendResendBatch(resendApiKey, payloads);
        break;
      } catch (err) {
        if (err.status === 429 && attempt < 3) {
          console.warn(`Rate limited (429), waiting 2s before retry ${attempt}/3...`);
          await sleep(2000);
          continue;
        }
        throw err;
      }
    }

    const ids = Array.isArray(result?.data) ? result.data : [];
    const nowIso = new Date().toISOString();
    appendSentLog(
      chunk.map((r, idx) => ({
        email: r.email,
        firstName: r.firstName,
        id: ids[idx]?.id || null,
        sentAt: nowIso,
      }))
    );

    sentCount += chunk.length;
    console.log(`Sent batch ${sentCount}/${targetList.length}`);
    if (i + args.batchSize < targetList.length) {
      await sleep(args.delayMs);
    }
  }

  console.log(`Done! Dispatched ${sentCount} emails.`);
}

main().catch((err) => {
  console.error('\n[Campaign Error]', err.message);
  process.exit(1);
});
