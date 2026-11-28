// Public pages for Google's OAuth branding: home page (/about), privacy policy (/privacy) and terms
// (/terms). Plain HTML in the Paper/Ink look, readable without signing in. The contact address comes
// from HOURS_CONTACT_EMAIL.

import { Hono } from "hono";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function contact(): string {
  const e = process.env.HOURS_CONTACT_EMAIL;
  return e ? `<a href="mailto:${esc(e)}">${esc(e)}</a>` : "the person who runs this server";
}

function page(title: string, body: string): string {
  const updated = "28 November 2026";
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Hours</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
:root{--ground:#F3F0E8;--text:#17160F;--quiet:#66625A;--rule:#DEDAD0;--accent:#B04A22}
@media (prefers-color-scheme:dark){:root{--ground:#12110F;--text:#EEEAE0;--quiet:#9B968A;--rule:#2B2A26;--accent:#F07A4A}}
*{box-sizing:border-box}body{margin:0;background:var(--ground);color:var(--text);font:17px/1.6 'Inter Tight','Helvetica Neue',Arial,sans-serif}
main{max-width:720px;margin:0 auto;padding:56px 22px 80px}
h1{font-weight:300;font-size:clamp(36px,6vw,52px);letter-spacing:-.03em;line-height:1.08;margin:24px 0 8px}
h2{font-weight:400;font-size:22px;margin:40px 0 8px;letter-spacing:-.01em}
p,li{color:var(--text)}.quiet{color:var(--quiet);font-size:15px}
a{color:var(--accent)}nav{display:flex;gap:20px;font-size:15px;flex-wrap:wrap}nav a{color:var(--quiet);text-decoration:none}
hr{border:none;border-top:1px solid var(--rule);margin:40px 0}
.brand{display:flex;align-items:center;gap:12px;font-size:28px;font-weight:300;text-decoration:none;color:var(--text)}
</style></head><body><main>
<a class="brand" href="/about"><img src="/favicon.svg" width="36" height="36" alt="">Hours</a>
<h1>${esc(title)}</h1>
<p class="quiet">Last updated ${updated}</p>
${body}
<hr><nav><a href="/about">About</a><a href="/privacy">Privacy policy</a><a href="/terms">Terms</a><a href="/">Open Hours</a></nav>
</main></body></html>`;
}

const ABOUT = () => page("Your hours, planned and spent.", `
<p>Hours is a calm task, calendar and habit planner. It shows your day as a sentence, your tasks and meetings on one line,
and your habits as a row of dots, on the web, on desktop and on Android.</p>
<p>This copy of Hours is self-hosted by its owner for themselves and a few friends. There is no public sign-up: accounts
are created by the person who runs the server.</p>
<h2>Google Calendar</h2>
<p>If you choose to connect a Google account, Hours shows your calendar events next to your tasks and can put tasks
you schedule onto your calendar. You choose, per calendar, whether events come in, tasks go out, both, or neither.
Hours only ever edits events it created itself.</p>
<p>See the <a href="/privacy">privacy policy</a> for exactly what is stored and how to remove it.</p>
<p><a href="/">Sign in to Hours</a></p>`);

const PRIVACY = () => page("Privacy policy", `
<p>This policy covers this Hours server at the address in your browser. It is run privately by its owner for themselves
and people they invite. Questions: ${contact()}.</p>

<h2>What Hours stores</h2>
<ul>
<li><strong>Your account:</strong> your email address, a one-way (argon2id) hash of your password, and the devices you are signed in on.</li>
<li><strong>What you put in:</strong> tasks, projects, categories, habits and habit check-ins, reminders, time entries and settings.</li>
<li><strong>Google Calendar data, only if you connect it:</strong> the list of your calendars, the events on the calendars you
choose to bring in (title, start and end time), and the events Hours created for your tasks.</li>
<li><strong>Assistant key, only if you add one:</strong> your AI provider key, encrypted.</li>
</ul>
<p>Everything is stored on this server. Google sign-in tokens and AI keys are encrypted at rest and never leave the server;
they are not included in exports. Hours uses your browser's local storage to keep you signed in and to work offline. It uses
no advertising, no analytics and no third-party trackers.</p>

<h2>How Google user data is used</h2>
<p>Hours requests access to your Google Calendar so it can show your events next to your tasks and write tasks you schedule
onto the calendar you choose. Specifically it reads your calendar list and events, and creates, updates and deletes only
the events it created for your tasks. It never edits or deletes events it did not create.</p>
<p>Google user data is used only to provide these features to you. It is not sold, not used for advertising, not used to
train AI models, and not shared with anyone, except as described under "The assistant" below when you turn that on.
No person reads your Google data unless you ask for help with a problem, it is needed for security, or the law requires it.</p>
<p><strong>Hours' use and transfer of information received from Google APIs adheres to the
<a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>,
including the Limited Use requirements.</strong></p>

<h2>The assistant (optional, off by default)</h2>
<p>If you turn on the assistant and add a key, Hours sends requests to the AI provider you choose (for example OpenRouter).
By default it sends only totals (how many hours per category), not task titles, notes or event names. You can choose to
include titles, or titles and notes, in Settings. Free models offered by some providers may keep prompts; Settings says so
when you choose a provider. Data from Google Calendar is only included when you allow titles to be shared.</p>

<h2>Keeping and deleting your data</h2>
<ul>
<li>Disconnect a Google account in Settings › Calendars at any time: Hours revokes its access and removes that account's calendars and events.</li>
<li>Delete your account in Settings › Account: everything you stored is deleted from the server.</li>
<li>Export everything at any time from Settings › Data.</li>
<li>Nightly backups are kept on this server for 30 days, then deleted.</li>
</ul>
<p>You can also revoke Hours' access from your Google account at
<a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</p>

<h2>Security</h2>
<p>Connections use HTTPS. Passwords are hashed, secrets are encrypted, and the database keeps each person's data separate.
The server owner can technically access the server's data; Hours does not offer end-to-end encryption.</p>

<h2>Changes</h2>
<p>If this policy changes, the date at the top changes too. Questions or requests: ${contact()}.</p>`);

const TERMS = () => page("Terms of use", `
<p>Hours on this server is a private, self-hosted service. By using it you agree to these terms.</p>
<h2>Accounts</h2>
<p>Accounts are created by the server owner. Keep your password to yourself. The owner may remove accounts, for example if
the server is shut down; you can export your data at any time from Settings › Data.</p>
<h2>Your content</h2>
<p>What you put in Hours stays yours. You are responsible for it and for the calendars you connect. Hours only uses it to
run the service for you, as described in the <a href="/privacy">privacy policy</a>.</p>
<h2>No warranty</h2>
<p>Hours is provided as is, free of charge, without guarantees of availability or fitness for any purpose. Reminders may be
late or missed; do not rely on Hours for anything safety-critical, such as medication you cannot miss.</p>
<h2>Third-party services</h2>
<p>Connecting Google Calendar or an AI provider is optional and also subject to those providers' own terms.</p>
<h2>Contact</h2>
<p>${contact()}</p>`);

export function legalRoutes() {
  const r = new Hono();
  r.get("/about", (c) => c.html(ABOUT()));
  r.get("/privacy", (c) => c.html(PRIVACY()));
  r.get("/terms", (c) => c.html(TERMS()));
  return r;
}
