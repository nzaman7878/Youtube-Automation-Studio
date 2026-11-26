import { logger } from '../logger/index.js';

export interface EmailDispatchPayload {
  to: string;
  name: string;
  type: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET';
  token: string;
}

export interface IMailerService {
  sendVerificationEmail(to: string, name: string, token: string): Promise<void>;
  sendPasswordResetEmail(to: string, name: string, token: string): Promise<void>;
}

/**
 * Default structured-log mailer adapter (replaced by SMTP/Resend transport in production).
 * Never logs raw verification or reset tokens to keep logs secret-free.
 */
export class LoggerMailerService implements IMailerService {
  public async sendVerificationEmail(to: string, _name: string, _token: string): Promise<void> {
    logger.info({ to, emailType: 'EMAIL_VERIFICATION' }, 'Verification email dispatched');
  }

  public async sendPasswordResetEmail(to: string, _name: string, _token: string): Promise<void> {
    logger.info({ to, emailType: 'PASSWORD_RESET' }, 'Password reset email dispatched');
  }
}

export const mailerService: IMailerService = new LoggerMailerService();
