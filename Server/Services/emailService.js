import dotenv from 'dotenv';

dotenv.config();

/**
 * Checks whether SMTP / email delivery environment variables are configured.
 * Does not fabricate credentials or fall back to fake providers.
 */
export const isEmailConfigured = () => {
    return Boolean(
        process.env.SMTP_HOST &&
        process.env.SMTP_PORT &&
        process.env.SMTP_USER &&
        process.env.SMTP_PASS &&
        process.env.EMAIL_FROM
    );
};

/**
 * Attempts to dispatch a password reset email when an SMTP provider is configured.
 * Never logs or exposes raw reset tokens.
 */
export const sendPasswordResetEmail = async ({ toEmail, resetUrl }) => {
    if (!isEmailConfigured()) {
        return {
            configured: false,
            delivered: false,
            reason: 'No SMTP/email provider is configured on this server.'
        };
    }

    // Dynamic optional import so environments without nodemailer still run cleanly
    try {
        const nodemailerModule = await import('nodemailer');
        const nodemailer = nodemailerModule.default || nodemailerModule;
        const transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: Number(process.env.SMTP_PORT) || 587,
            secure: Number(process.env.SMTP_PORT) === 465,
            auth: {
                user: process.env.SMTP_USER,
                pass: process.env.SMTP_PASS,
            },
        });

        await transporter.sendMail({
            from: process.env.EMAIL_FROM,
            to: toEmail,
            subject: 'Nexora Password Reset Request',
            text: `You requested a password reset for your Nexora account. Open the following link within 20 minutes to reset your password:\n\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
            html: `<p>You requested a password reset for your Nexora account.</p><p><a href="${resetUrl}">Reset your password</a> (valid for 20 minutes, single-use).</p><p>If you did not request this, you can safely ignore this email.</p>`,
        });

        return {
            configured: true,
            delivered: true
        };
    } catch (error) {
        return {
            configured: true,
            delivered: false,
            reason: error.message
        };
    }
};
