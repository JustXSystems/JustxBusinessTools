import crypto from "node:crypto";
import net from "node:net";
import tls from "node:tls";

export type SmtpTransportOptions = {
  host: string;
  port?: number;
  /** True for implicit TLS (typically port 465). When false, upgrades via STARTTLS if advertised. */
  secure?: boolean;
  username?: string;
  password?: string;
  timeoutMs?: number;
  /** Set false only for internal/self-signed enterprise mail relays. Defaults to true. */
  rejectUnauthorized?: boolean;
};

export type SmtpMailMessage = {
  fromEmail: string;
  fromName?: string;
  to: string;
  cc?: string;
  replyTo?: string;
  subject: string;
  text?: string;
  html?: string;
  attachment?: {
    filename: string;
    contentType?: string;
    base64: string;
  };
};

function sanitizeHeader(v: string): string {
  return v.replace(/[\r\n]+/g, " ").trim();
}

function extractAddresses(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[;,]/)
    .map((part) => {
      const m = part.match(/<([^>]+)>/);
      return (m ? m[1] : part).trim();
    })
    .filter((a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a));
}

function wrapBase64(b64: string): string {
  const clean = b64.replace(/\s+/g, "");
  return clean.replace(/.{1,76}/g, "$&\r\n").replace(/\r\n$/, "");
}

/** Build an RFC 5322 + MIME message (supports plain text, HTML, and optional PDF attachment). */
export function buildMimeMessage(msg: SmtpMailMessage): string {
  const fromAddr = sanitizeHeader(msg.fromEmail);
  const fromHeader = msg.fromName ? `"${sanitizeHeader(msg.fromName).replace(/"/g, '\\"')}" <${fromAddr}>` : fromAddr;
  const msgId = `<${crypto.randomUUID()}@${fromAddr.split("@")[1] || "justx.local"}>`;
  const headers: string[] = [
    `From: ${fromHeader}`,
    `To: ${sanitizeHeader(msg.to)}`,
    ...(msg.cc ? [`Cc: ${sanitizeHeader(msg.cc)}`] : []),
    ...(msg.replyTo ? [`Reply-To: ${sanitizeHeader(msg.replyTo)}`] : []),
    `Subject: =?UTF-8?B?${Buffer.from(sanitizeHeader(msg.subject), "utf8").toString("base64")}?=`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${msgId}`,
    `MIME-Version: 1.0`,
  ];

  const textBody = msg.text ?? "";
  const htmlBody = msg.html;
  const hasAtt = Boolean(msg.attachment?.base64);

  const buildBodyPart = (): { header: string; body: string } => {
    if (htmlBody && textBody) {
      const altBoundary = `alt_${crypto.randomBytes(8).toString("hex")}`;
      return {
        header: `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
        body: [
          `--${altBoundary}`,
          `Content-Type: text/plain; charset="UTF-8"`,
          `Content-Transfer-Encoding: base64`,
          ``,
          wrapBase64(Buffer.from(textBody, "utf8").toString("base64")),
          `--${altBoundary}`,
          `Content-Type: text/html; charset="UTF-8"`,
          `Content-Transfer-Encoding: base64`,
          ``,
          wrapBase64(Buffer.from(htmlBody, "utf8").toString("base64")),
          `--${altBoundary}--`,
        ].join("\r\n"),
      };
    }
    if (htmlBody) {
      return {
        header: `Content-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64`,
        body: wrapBase64(Buffer.from(htmlBody, "utf8").toString("base64")),
      };
    }
    return {
      header: `Content-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64`,
      body: wrapBase64(Buffer.from(textBody, "utf8").toString("base64")),
    };
  };

  const bodyPart = buildBodyPart();
  if (!hasAtt) {
    return `${headers.join("\r\n")}\r\n${bodyPart.header}\r\n\r\n${bodyPart.body}\r\n`;
  }

  const mixBoundary = `mix_${crypto.randomBytes(8).toString("hex")}`;
  const att = msg.attachment!;
  const safeFilename = sanitizeHeader(att.filename || "document.pdf").replace(/"/g, "");
  const cleanB64 = att.base64.replace(/^data:[^;]+;base64,/, "");

  const parts = [
    `--${mixBoundary}`,
    bodyPart.header,
    ``,
    bodyPart.body,
    `--${mixBoundary}`,
    `Content-Type: ${att.contentType || "application/pdf"}; name="${safeFilename}"`,
    `Content-Disposition: attachment; filename="${safeFilename}"`,
    `Content-Transfer-Encoding: base64`,
    ``,
    wrapBase64(cleanB64),
    `--${mixBoundary}--`,
  ].join("\r\n");

  return `${headers.join("\r\n")}\r\nContent-Type: multipart/mixed; boundary="${mixBoundary}"\r\n\r\n${parts}\r\n`;
}

/** Dot-stuffing per RFC 5321 Section 4.5.2 */
function dotStuff(data: string): string {
  return data.replace(/\r?\n/g, "\r\n").replace(/(^|\r\n)\./g, "$1..");
}

class SmtpLineReader {
  private buffer = "";
  private socket: net.Socket | tls.TLSSocket;
  private queue: Array<{ resolve: (res: { code: number; lines: string[] }) => void; reject: (err: Error) => void }> = [];
  private ready: Array<{ code: number; lines: string[] }> = [];
  private currentLines: string[] = [];
  private closedError: Error | null = null;

  constructor(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket;
    this.attach(socket);
  }

  attach(socket: net.Socket | tls.TLSSocket): void {
    this.socket = socket;
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => this.onData(chunk));
    socket.on("error", (err) => this.failAll(err));
    socket.on("close", () => this.failAll(new Error("SMTP connection closed unexpectedly")));
    socket.on("timeout", () => this.failAll(new Error("SMTP connection timed out")));
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let idx: number;
    while ((idx = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, "");
      this.buffer = this.buffer.slice(idx + 1);
      if (line.length < 3) continue;
      this.currentLines.push(line);
      // Multi-line responses have '-' at index 3; final line has ' ' or end-of-line
      if (line.length === 3 || line[3] === " ") {
        const code = Number(line.slice(0, 3));
        const lines = this.currentLines;
        this.currentLines = [];
        const waiter = this.queue.shift();
        if (waiter) waiter.resolve({ code, lines });
        else this.ready.push({ code, lines });
      }
    }
  }

  private failAll(err: Error): void {
    if (!this.closedError) this.closedError = err;
    while (this.queue.length > 0) {
      this.queue.shift()!.reject(err);
    }
  }

  readResponse(): Promise<{ code: number; lines: string[] }> {
    if (this.ready.length > 0) return Promise.resolve(this.ready.shift()!);
    if (this.closedError) return Promise.reject(this.closedError);
    return new Promise((resolve, reject) => {
      this.queue.push({ resolve, reject });
    });
  }

  async command(cmd: string, expectedCodes: number[]): Promise<{ code: number; lines: string[] }> {
    this.socket.write(`${cmd}\r\n`);
    const res = await this.readResponse();
    if (!expectedCodes.includes(res.code)) {
      throw new Error(`SMTP error ${res.code}: ${res.lines.join(" | ")}`);
    }
    return res;
  }
}

/**
 * Pure Node zero-dependency SMTP client supporting implicit TLS (465), STARTTLS (587),
 * AUTH PLAIN / AUTH LOGIN, HTML + plain text, and PDF attachments.
 */
export async function sendSmtpMail(transport: SmtpTransportOptions, msg: SmtpMailMessage): Promise<{ messageId: string }> {
  const host = transport.host.trim();
  const port = transport.port ?? (transport.secure ? 465 : 587);
  const timeoutMs = transport.timeoutMs ?? 15_000;
  const rejectUnauthorized = transport.rejectUnauthorized ?? (process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== "false");

  const recipients = [...extractAddresses(msg.to), ...extractAddresses(msg.cc)];
  if (recipients.length === 0) {
    throw new Error("No valid recipient email address provided");
  }
  const envelopeFrom = extractAddresses(msg.fromEmail)[0];
  if (!envelopeFrom) {
    throw new Error("Valid SMTP From email address is required");
  }

  let socket: net.Socket | tls.TLSSocket = transport.secure
    ? tls.connect({ host, port, servername: host, rejectUnauthorized })
    : net.createConnection({ host, port });
  socket.setTimeout(timeoutMs);
  const reader = new SmtpLineReader(socket);

  try {
    await new Promise<void>((resolve, reject) => {
      const readyEvent = transport.secure ? "secureConnect" : "connect";
      socket.once(readyEvent, () => resolve());
      socket.once("error", reject);
    });
    const banner = await reader.readResponse();
    if (banner.code !== 220) {
      throw new Error(`Unexpected SMTP greeting ${banner.code}: ${banner.lines.join(" ")}`);
    }

    const ehloHost = "justx-onprem.local";
    let ehlo = await reader.command(`EHLO ${ehloHost}`, [250]);

    // Upgrade to TLS via STARTTLS when offered on non-implicit connection
    const supportsStartTls = ehlo.lines.some((l) => /\bSTARTTLS\b/i.test(l));
    if (!transport.secure && supportsStartTls) {
      await reader.command("STARTTLS", [220]);
      socket.removeAllListeners("data");
      socket.removeAllListeners("error");
      socket.removeAllListeners("close");
      socket.removeAllListeners("timeout");
      socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const upgraded = tls.connect(
          { socket: socket as net.Socket, servername: host, rejectUnauthorized },
          () => resolve(upgraded),
        );
        upgraded.setTimeout(timeoutMs);
        upgraded.once("error", reject);
      });
      reader.attach(socket);
      ehlo = await reader.command(`EHLO ${ehloHost}`, [250]);
    }

    // Authenticate if credentials are configured
    if (transport.username && transport.password) {
      const authLine = ehlo.lines.find((l) => /\bAUTH\b/i.test(l)) ?? "";
      if (/\bPLAIN\b/i.test(authLine) || !/\bLOGIN\b/i.test(authLine)) {
        const token = Buffer.from(`\0${transport.username}\0${transport.password}`, "utf8").toString("base64");
        await reader.command(`AUTH PLAIN ${token}`, [235]);
      } else {
        await reader.command("AUTH LOGIN", [334]);
        await reader.command(Buffer.from(transport.username, "utf8").toString("base64"), [334]);
        await reader.command(Buffer.from(transport.password, "utf8").toString("base64"), [235]);
      }
    }

    await reader.command(`MAIL FROM:<${envelopeFrom}>`, [250]);
    for (const rcpt of recipients) {
      await reader.command(`RCPT TO:<${rcpt}>`, [250, 251]);
    }
    await reader.command("DATA", [354]);

    const mime = buildMimeMessage(msg);
    const stuffed = dotStuff(mime);
    socket.write(`${stuffed}\r\n.\r\n`);
    const dataRes = await reader.readResponse();
    if (dataRes.code !== 250) {
      throw new Error(`SMTP DATA rejected (${dataRes.code}): ${dataRes.lines.join(" ")}`);
    }

    await reader.command("QUIT", [221, 250]).catch(() => undefined);
    return { messageId: dataRes.lines.join(" ") };
  } finally {
    socket.destroy();
  }
}
