import net from "node:net";
import type { Pool } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import { encryptJsonSecret } from "./secrets.js";
import { buildMimeMessage, sendSmtpMail } from "./smtp-client.js";
import { normalizeWhatsAppPhone, sendOnPremWhatsApp } from "./whatsapp-client.js";

describe("On-Premise Native SMTP & Customer-Owned WhatsApp Cloud API (#76)", () => {
  it("builds valid MIME message with HTML + plain text + base64 PDF attachment", () => {
    const mime = buildMimeMessage({
      fromEmail: "erp@acme.local",
      fromName: "Acme ERP",
      to: "customer@example.com",
      cc: "sales@acme.local",
      subject: "GST Invoice INV-001",
      text: "Please find attached your invoice.",
      html: "<p>Please find attached your <b>invoice</b>.</p>",
      attachment: {
        filename: "INV-001.pdf",
        base64: Buffer.from("%PDF-1.4 mock").toString("base64"),
      },
    });
    expect(mime).toContain('From: "Acme ERP" <erp@acme.local>');
    expect(mime).toContain("To: customer@example.com");
    expect(mime).toContain("Cc: sales@acme.local");
    expect(mime).toContain("multipart/mixed");
    expect(mime).toContain("multipart/alternative");
    expect(mime).toContain('filename="INV-001.pdf"');
  });

  it("delivers mail with AUTH PLAIN and PDF attachment over raw TCP SMTP", async () => {
    const commands: string[] = [];
    let receivedData = "";

    const server = net.createServer((socket) => {
      let inData = false;
      let buf = "";
      socket.write("220 mock-smtp.local ESMTP Ready\r\n");
      socket.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        if (inData) {
          const endIdx = buf.indexOf("\r\n.\r\n");
          if (endIdx !== -1) {
            receivedData += buf.slice(0, endIdx);
            buf = buf.slice(endIdx + 5);
            inData = false;
            socket.write("250 2.0.0 Ok: queued as MSG-123\r\n");
          }
          return;
        }
        let nl: number;
        while ((nl = buf.indexOf("\r\n")) !== -1) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 2);
          commands.push(line);
          if (line.startsWith("EHLO")) {
            socket.write("250-mock-smtp.local\r\n250 AUTH PLAIN LOGIN\r\n");
          } else if (line.startsWith("AUTH PLAIN")) {
            socket.write("235 2.7.0 Authentication successful\r\n");
          } else if (line.startsWith("MAIL FROM:") || line.startsWith("RCPT TO:")) {
            socket.write("250 2.1.0 Ok\r\n");
          } else if (line === "DATA") {
            inData = true;
            socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
            break;
          } else if (line === "QUIT") {
            socket.write("221 2.0.0 Bye\r\n");
            socket.end();
          }
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as net.AddressInfo).port;

    try {
      const res = await sendSmtpMail(
        { host: "127.0.0.1", port, secure: false, username: "erp@acme.local", password: "secret!" },
        {
          fromEmail: "erp@acme.local",
          to: "buyer@client.com",
          subject: "Quotation Q-100",
          text: "Hello buyer.\n.Leading dot line.",
          attachment: { filename: "Q-100.pdf", base64: Buffer.from("%PDF-test").toString("base64") },
        },
      );
      expect(res.messageId).toContain("MSG-123");
      expect(commands.some((c) => c.startsWith("AUTH PLAIN "))).toBe(true);
      expect(commands).toContain("MAIL FROM:<erp@acme.local>");
      expect(commands).toContain("RCPT TO:<buyer@client.com>");
      expect(receivedData).toContain("Q-100.pdf");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("normalizes Indian/international WhatsApp numbers and sends PDF document via Meta Cloud API", async () => {
    expect(normalizeWhatsAppPhone("98765-43210", "91")).toBe("919876543210");
    expect(normalizeWhatsAppPhone("+91 98765 43210")).toBe("919876543210");
    expect(normalizeWhatsAppPhone("123")).toBeNull();

    const encKey = "test-whatsapp-enc-key-32-chars-minimum!";
    const enc = encryptJsonSecret(
      { phoneNumberId: "123456789", accessToken: "EAAG-secret", apiVersion: "v21.0", defaultCountryCode: "91" },
      encKey,
    );
    const db = {
      query: vi.fn(async () => [[{ whatsapp_config_enc: enc }], []]),
    } as unknown as Pool;

    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body });
      if (url.endsWith("/media")) {
        return new Response(JSON.stringify({ id: "media-999" }), { status: 200 });
      }
      return new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200 });
    });

    const result = await sendOnPremWhatsApp(
      db,
      {
        phones: ["9876543210"],
        message: "Here is your GST Invoice INV-55",
        kind: "invoice",
        filename: "INV-55.pdf",
        pdfBase64: Buffer.from("%PDF-1.4").toString("base64"),
      },
      { fetchImpl: mockFetch, encryptionKey: encKey },
    );

    expect(result.delivered).toBe(true);
    expect(result.via).toBe("whatsapp_cloud");
    expect(result.sent).toEqual(["919876543210"]);
    expect(calls.length).toBe(2);
    expect(calls[0].url).toBe("https://graph.facebook.com/v21.0/123456789/media");
    expect(calls[1].url).toBe("https://graph.facebook.com/v21.0/123456789/messages");
    expect(String(calls[1].body)).toContain("media-999");
  });
});
