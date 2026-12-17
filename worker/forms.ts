import { createTransport } from "nodemailer";
import { connect } from "node:tls";

export interface MailEnv {
  SMTP_HOST: string;
  SMTP_PORT?: string;
  SMTP_USER: string;
  SMTP_PASS: string;
  SMTP_SECURE?: string;
  SMTP_FROM?: string;
  CONTACT_TO?: string;
}

type Mail = { from: string; to: string; replyTo: string; subject: string; text: string };
type SendMail = (mail: Mail, env: MailEnv) => Promise<void>;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const field = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
const oneLine = (value: unknown, max: number) => field(value, max).replace(/[\r\n]+/g, " ");
const json = (status: number, value: object, headers?: HeadersInit) =>
  Response.json(value, { status, headers });

const sendMail: SendMail = async (mail, env) => {
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) throw new Error("SMTP is not configured");
  const port = Number(env.SMTP_PORT || 587);
  const secure = env.SMTP_SECURE ? env.SMTP_SECURE === "true" : port === 465;
  if (!secure) throw new Error("Implicit TLS is required for SMTP");
  // Connect by hostname: Nodemailer's DNS pre-resolution can hand Workers an
  // IP address that its outbound socket proxy cannot reach.
  const connection = connect({ host: env.SMTP_HOST, port, servername: env.SMTP_HOST });
  connection.setTimeout(20000, () => connection.destroy(new Error("SMTP connection timed out")));
  try {
    await new Promise<void>((resolve, reject) => {
      connection.once("secureConnect", resolve);
      connection.once("error", reject);
    });
    await createTransport({
      host: env.SMTP_HOST, port, secure: true, secured: true, connection,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    }).sendMail(mail);
  } finally {
    connection.destroy();
  }
};

export async function handleForm(request: Request, env: MailEnv, send: SendMail = sendMail): Promise<Response> {
  if (request.method !== "POST") return json(405, { error: "Method not allowed" }, { Allow: "POST" });
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 16384) return json(413, { error: "Request too large" });
  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > 16384) return json(413, { error: "Request too large" });
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid body");
    body = parsed as Record<string, unknown>;
  } catch { return json(400, { error: "Invalid request body" }); }
  if (field(body.company, 120)) return json(400, { error: "Unable to submit the form. Please try again." });

  const email = oneLine(body.email, 254).toLowerCase();
  const demo = new URL(request.url).pathname === "/api/demo-booking";
  const first = oneLine(body.firstName, 60);
  const last = oneLine(body.lastName, 60);
  const name = oneLine(body.name, 120);
  const subject = oneLine(body.subject, 200) || "New contact form submission";
  const message = field(body.message, 5000);
  const page = oneLine(body.page, 500);
  if (demo && (!first || !last || !email)) return json(400, { error: "First name, last name, and email are required" });
  if (!demo && (!email || !message)) return json(400, { error: "Email and message are required" });
  if (!emailPattern.test(email)) return json(400, { error: "Please provide a valid email address" });

  const submitted = new Date().toISOString();
  const mail: Mail = demo ? {
    from: env.SMTP_FROM || env.SMTP_USER, to: "connect@observeri.com", replyTo: email,
    subject: `Demo booking: ${first} ${last}`,
    text: `New demo booking from the Observeri website chatbot\n\nFirst name: ${first}\nLast name: ${last}\nBusiness email: ${email}\nPage: ${page || "Not provided"}\nSubmitted at: ${submitted}`,
  } : {
    from: env.SMTP_FROM || env.SMTP_USER, to: env.CONTACT_TO || "saim2018live@gmail.com", replyTo: email,
    subject: `[Observeri contact] ${subject}`,
    text: `New contact form submission\n\nName: ${name || "Not provided"}\nEmail: ${email}\nSubject: ${subject}\nSubmitted at: ${submitted}\n\nMessage:\n${message}`,
  };
  try { await send(mail, env); return json(200, { ok: true }); }
  catch { console.error("Form email delivery failed"); return json(500, { error: demo ? "Unable to send the demo request" : "Unable to send message" }); }
}
