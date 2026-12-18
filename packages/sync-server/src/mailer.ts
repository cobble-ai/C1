import nodemailer from "nodemailer";

export interface Mailer {
  sendCode(to: string, code: string, minutes: number): Promise<void>;
}

/** Sends the sign-in code over SMTP. SMTP_URL is e.g. smtps://user:pass@smtp.example.com:465. */
export function smtpMailer(smtpURL: string, from: string): Mailer {
  const transport = nodemailer.createTransport(smtpURL);
  return {
    async sendCode(to, code, minutes) {
      await transport.sendMail({
        from,
        to,
        subject: `Your Cobble code: ${code}`,
        text: `Your Cobble sign-in code is ${code}\n\nIt works once, for ${minutes} minutes. If you did not ask for it, ignore this email.\n`,
      });
    },
  };
}
