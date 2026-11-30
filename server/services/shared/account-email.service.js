const Brevo = require("sib-api-v3-sdk");

function transactionalEmails() {
  Brevo.ApiClient.instance.authentications["api-key"].apiKey = process.env.BREVO_API_KEY;
  return new Brevo.TransactionalEmailsApi();
}

function sendAccountEmail({ email, subject, htmlContent, textContent, headers, tags }) {
  return transactionalEmails().sendTransacEmail({
    sender: { email: "no-reply@gusto-manager.com", name: "Gusto Manager" },
    to: [{ email }],
    subject,
    htmlContent,
    ...(textContent && { textContent }),
    ...(headers && { headers }),
    ...(tags && { tags }),
  });
}

async function hasAccountEmailEvent(tag) {
  const report = await transactionalEmails().getEmailEventReport({
    tags: JSON.stringify([tag]), limit: 1,
  });
  return Boolean(report.events?.some((event) => event.tag === tag));
}

function isValidNewPassword(password, minimumLength = 12) {
  return typeof password === "string" && password.trim().length >= minimumLength &&
    Buffer.byteLength(password, "utf8") <= 72;
}

module.exports = { sendAccountEmail, hasAccountEmailEvent, isValidNewPassword };
