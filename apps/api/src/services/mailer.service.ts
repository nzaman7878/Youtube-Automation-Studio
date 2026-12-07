import { type UserRole } from '@yt-studio/shared';
import { logger } from '../logger/index.js';

export interface EmailDispatchPayload {
  to: string;
  name: string;
  type: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET' | 'WORKSPACE_INVITATION';
  token: string;
  workspaceName?: string;
  role?: UserRole;
}

export interface IMailerService {
  sendVerificationEmail(to: string, name: string, token: string): Promise<void>;
  sendPasswordResetEmail(to: string, name: string, token: string): Promise<void>;
  sendWorkspaceInvitationEmail?(
    to: string,
    workspaceName: string,
    inviterName: string,
    role: UserRole,
    token: string,
  ): Promise<void>;
  sendNotificationEmail?(
    to: string,
    subject: string,
    body: string,
    category: string,
  ): Promise<void>;
}

/**
 * Default structured-log mailer adapter (replaced by SMTP/Resend transport in production).
 * Never logs raw verification, reset, or invitation tokens to keep logs secret-free.
 */
export class LoggerMailerService implements IMailerService {
  public async sendVerificationEmail(to: string, _name: string, _token: string): Promise<void> {
    logger.info({ to, emailType: 'EMAIL_VERIFICATION' }, 'Verification email dispatched');
  }

  public async sendPasswordResetEmail(to: string, _name: string, _token: string): Promise<void> {
    logger.info({ to, emailType: 'PASSWORD_RESET' }, 'Password reset email dispatched');
  }

  public async sendWorkspaceInvitationEmail(
    to: string,
    workspaceName: string,
    _inviterName: string,
    role: UserRole,
    _token: string,
  ): Promise<void> {
    logger.info(
      { to, workspaceName, role, emailType: 'WORKSPACE_INVITATION' },
      'Workspace invitation email dispatched',
    );
  }

  public async sendNotificationEmail(
    to: string,
    subject: string,
    _body: string,
    category: string,
  ): Promise<void> {
    logger.info(
      { to, subject, category, emailType: 'WORKSPACE_NOTIFICATION' },
      'Notification email dispatched',
    );
  }
}

export const mailerService: IMailerService = new LoggerMailerService();
