const contactEmail = "contact@gusto-manager.com";
const contactPhone = "06 41 96 24 52";
const website = "www.gusto-manager.com";
const logoUrl = `https://${website}/img/logo-3.png`;
const fallbackLabel = "Si le bouton ne fonctionne pas, ouvrez ce lien :";

const messages = {
  INVITATION: {
    validityHours: 24,
    subject: "Bienvenue chez Gusto Manager — Activez votre compte",
    title: "Bienvenue chez Gusto Manager !",
    beforeAction: [
      "Nous sommes ravis de vous accueillir au sein de l’équipe commerciale Gusto Manager.",
      "Votre espace commercial personnel est désormais disponible. Vous pourrez y gérer vos prospects, organiser vos rendez-vous, créer vos documents commerciaux et suivre vos commissions.",
      "Pour commencer, il vous suffit de définir votre mot de passe en cliquant sur le bouton ci-dessous.",
    ],
    action: "Activer mon compte",
    afterAction: [
      "Si vous rencontrez des difficultés pour activer votre compte, notre équipe reste à votre disposition.",
      "À très bientôt,",
    ],
  },
  RESET: {
    validityHours: 1,
    subject: "Réinitialisation de votre mot de passe — Gusto Manager",
    title: "Réinitialisez votre mot de passe",
    beforeAction: [
      "Nous avons reçu une demande de réinitialisation du mot de passe de votre compte Gusto Manager.",
      "Pour définir un nouveau mot de passe, cliquez sur le bouton ci-dessous.",
    ],
    action: "Réinitialiser mon mot de passe",
    afterAction: [
      "Si vous n’êtes pas à l’origine de cette demande, vous pouvez ignorer cet email. Votre mot de passe actuel restera inchangé.",
    ],
  },
};

function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderParagraphs(paragraphs) {
  return paragraphs.map((paragraph) =>
    `<p style="margin:0 0 16px;">${escapeHtml(paragraph)}</p>`,
  ).join("\n");
}

function buildCommercialAccessEmail({ purpose, firstName, actionUrl }) {
  const { validityHours, subject, title, beforeAction, action, afterAction } = messages[purpose];
  const greeting = firstName ? `Bonjour ${firstName},` : "Bonjour,";
  const validity = validityHours === 1 ? "une heure" : `${validityHours} heures`;
  const validityNotice = `Ce lien est valable pendant ${validity} et ne peut être utilisé qu’une seule fois.`;
  const signature = "L’équipe Gusto Manager";
  const safeUrl = escapeHtml(actionUrl);

  const htmlContent = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${escapeHtml(subject)}</title>
  <style>
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    @media (max-width: 480px) {
      .email-gutter { padding: 16px 12px !important; }
      .email-content { padding: 24px 20px !important; }
      .email-title { font-size: 26px !important; }
    }
    @media (prefers-color-scheme: dark) {
      .email-background { background-color: #131e36 !important; }
      .email-card { background-color: #202b43 !important; }
      .email-content, .email-title { color: #ffffff !important; }
      .email-muted { color: #e3e0ef !important; }
      .email-footer { border-color: #48516a !important; }
      .email-link { color: #eee8ff !important; }
    }
  </style>
</head>
<body class="email-background" style="margin:0;padding:0;background-color:#f3f2f8;">
  <table role="presentation" class="email-background" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f3f2f8" style="background-color:#f3f2f8;">
    <tr>
      <td class="email-gutter" align="center" style="padding:32px 16px;">
        <!--[if mso]><table role="presentation" align="center" width="600" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
        <table role="presentation" class="email-card" align="center" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;table-layout:fixed;background-color:#ffffff;border-radius:20px;">
          <tr>
            <td class="email-content" style="padding:32px 40px;color:#131e36;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;overflow-wrap:break-word;word-wrap:break-word;">
              <table role="presentation" align="center" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;">
                <tr><td align="center" bgcolor="#f3f2f8" style="padding:12px 16px;background-color:#f3f2f8;border-radius:12px;">
                  <img src="${logoUrl}" alt="Gusto Manager" width="54" height="79" style="display:block;width:54px;height:79px;border:0;color:#131e36;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:16px;">
                </td></tr>
              </table>
              <h1 class="email-title" style="margin:24px 0 20px;color:#131e36;text-align:center;font-size:30px;line-height:1.2;">${escapeHtml(title)}</h1>
              ${renderParagraphs([greeting, ...beforeAction])}
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr><td align="center" bgcolor="#634fd2" style="background-color:#634fd2;border-radius:10px;mso-padding-alt:12px 20px;">
                  <a href="${safeUrl}" style="display:inline-block;padding:12px 20px;mso-padding-alt:0;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;line-height:22px;text-decoration:none;">${escapeHtml(action)}</a>
                </td></tr>
              </table>
              <p class="email-muted" style="margin:14px 0 20px;color:#515a70;font-size:13px;line-height:1.5;">
                ${escapeHtml(fallbackLabel)}<br>
                <a class="email-link" href="${safeUrl}" style="color:#4d399e;text-decoration:underline;overflow-wrap:anywhere;word-break:break-all;">${safeUrl}</a>
              </p>
              ${renderParagraphs([validityNotice, ...afterAction])}
              <p style="margin:0;font-weight:bold;">${escapeHtml(signature)}</p>
            </td>
          </tr>
          <tr>
            <td class="email-footer email-muted" align="center" style="padding:20px 16px 24px;border-top:1px solid #e6e3ee;color:#515a70;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.6;">
              <strong>Gusto Manager</strong><br>
              <a class="email-link" href="mailto:${contactEmail}" style="color:#4d399e;">${contactEmail}</a><br>
              <a class="email-link" href="tel:+33641962452" style="color:#4d399e;">${contactPhone}</a><br>
              <a class="email-link" href="https://${website}" style="color:#4d399e;">${website}</a>
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textContent = [
    title, greeting, ...beforeAction,
    `${action}\n${actionUrl}`,
    validityNotice, ...afterAction, signature,
    ["Gusto Manager", contactEmail, contactPhone, website].join("\n"),
  ].join("\n\n");

  return { validityHours, subject, htmlContent, textContent };
}

module.exports = { buildCommercialAccessEmail };
