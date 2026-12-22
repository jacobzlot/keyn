# Keyn email templates (Supabase)

Supabase → **Authentication → Emails → Templates**. For each template below, paste the subject
and replace the whole message body with the HTML, then **Save**. Send yourself a test afterwards
(sign up with a second address, or use "Forgot password").

The site sends only these three. Magic link, Invite user and Reauthentication are never sent by
Keyn, so leave them as they are.

The links stay `{{ .ConfirmationURL }}`: Supabase fills them in, and they work exactly like the
default emails.

## Confirm signup

Subject: `Confirm your Keyn account`

```html
<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:0;background:#f4f6f5;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f5;padding:32px 16px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e3e8e6;border-radius:12px;">
<tr><td style="padding:32px 32px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="font-size:22px;font-weight:700;letter-spacing:-0.01em;color:#7a2fe6;">Keyn</div>
<h1 style="margin:24px 0 12px;font-size:20px;line-height:1.3;font-weight:600;color:#14101c;">Confirm your email</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.55;color:#433f4d;">Thanks for signing up. Confirm that this is your email address to finish creating your Keyn account.</p>
<a href="{{ .ConfirmationURL }}" style="display:inline-block;background:#7a2fe6;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;border-radius:8px;">Confirm email</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#6f6a7a;">If the button doesn't work, copy this link into your browser:<br><a href="{{ .ConfirmationURL }}" style="color:#7a2fe6;word-break:break-all;">{{ .ConfirmationURL }}</a></p>
</td></tr>
<tr><td style="padding:24px 32px 32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#8e8a98;">
If you didn't create a Keyn account, you can ignore this email.<br>
Keyn · <a href="https://keyninvest.com" style="color:#8e8a98;">keyninvest.com</a> · support@keyninvest.com
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
```

## Reset password

Subject: `Reset your Keyn password`

```html
<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:0;background:#f4f6f5;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f5;padding:32px 16px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e3e8e6;border-radius:12px;">
<tr><td style="padding:32px 32px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="font-size:22px;font-weight:700;letter-spacing:-0.01em;color:#7a2fe6;">Keyn</div>
<h1 style="margin:24px 0 12px;font-size:20px;line-height:1.3;font-weight:600;color:#14101c;">Reset your password</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.55;color:#433f4d;">We got a request to reset the password for {{ .Email }}. Choose a new one with the button below.</p>
<a href="{{ .ConfirmationURL }}" style="display:inline-block;background:#7a2fe6;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;border-radius:8px;">Choose a new password</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#6f6a7a;">If the button doesn't work, copy this link into your browser:<br><a href="{{ .ConfirmationURL }}" style="color:#7a2fe6;word-break:break-all;">{{ .ConfirmationURL }}</a></p>
</td></tr>
<tr><td style="padding:24px 32px 32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#8e8a98;">
If you didn't ask for this, ignore this email. Your password stays the same.<br>
Keyn · <a href="https://keyninvest.com" style="color:#8e8a98;">keyninvest.com</a> · support@keyninvest.com
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
```

## Change email address

Subject: `Confirm your new email for Keyn`

With Secure email change on, both the old and the new address get this email, and the change
happens once both links are clicked.

```html
<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:0;background:#f4f6f5;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f5;padding:32px 16px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e3e8e6;border-radius:12px;">
<tr><td style="padding:32px 32px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="font-size:22px;font-weight:700;letter-spacing:-0.01em;color:#7a2fe6;">Keyn</div>
<h1 style="margin:24px 0 12px;font-size:20px;line-height:1.3;font-weight:600;color:#14101c;">Confirm your email change</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.55;color:#433f4d;">You asked to change the email on your Keyn account from {{ .Email }} to {{ .NewEmail }}. Confirm to finish the change.</p>
<a href="{{ .ConfirmationURL }}" style="display:inline-block;background:#7a2fe6;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;border-radius:8px;">Confirm change</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#6f6a7a;">If the button doesn't work, copy this link into your browser:<br><a href="{{ .ConfirmationURL }}" style="color:#7a2fe6;word-break:break-all;">{{ .ConfirmationURL }}</a></p>
</td></tr>
<tr><td style="padding:24px 32px 32px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#8e8a98;">
If you didn't ask for this, don't click the link, and change your password in Keyn Settings.<br>
Keyn · <a href="https://keyninvest.com" style="color:#8e8a98;">keyninvest.com</a> · support@keyninvest.com
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
```
