import {
  AuditAction,
  AuditTarget,
  RealtimeEventType,
  type CreateNotificationInput,
  type ListNotificationsQueryInput,
  type NotificationDigestFrequency,
  type UpdateNotificationPreferencesInput,
} from '@yt-studio/shared';
import { NotFoundError } from '../errors/app-error.js';
import {
  notificationRepository,
  type INotificationRepository,
} from '../repositories/notification.repository.js';
import { auditService, type IAuditService } from './audit.service.js';
import { mailerService, type IMailerService } from './mailer.service.js';
import { realtimeService, type RealtimeService } from './realtime.service.js';
import { type WorkspaceAuditContext } from './workspace.service.js';

export interface NotificationPreferencesState {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  recipientEmail?: string;
  digestFrequency: NotificationDigestFrequency;
}

export interface ListNotificationsResult {
  notifications: Record<string, unknown>[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: {
    total: number;
    unreadCount: number;
    emailDispatchedCount: number;
    criticalCount: number;
  };
  preferences: NotificationPreferencesState;
}

function serializeDocument<T extends { toJSON?: () => unknown }>(doc: T): Record<string, unknown> {
  return (typeof doc.toJSON === 'function' ? doc.toJSON() : doc) as Record<string, unknown>;
}

export class NotificationService {
  private readonly notifications: INotificationRepository;
  private readonly mailer: IMailerService;
  private readonly realtime: RealtimeService;
  private readonly audit: IAuditService;
  private readonly prefsByWorkspace = new Map<string, NotificationPreferencesState>();

  constructor(deps?: {
    notificationRepo?: INotificationRepository;
    mailer?: IMailerService;
    realtime?: RealtimeService;
    audit?: IAuditService;
  }) {
    this.notifications = deps?.notificationRepo ?? notificationRepository;
    this.mailer = deps?.mailer ?? mailerService;
    this.realtime = deps?.realtime ?? realtimeService;
    this.audit = deps?.audit ?? auditService;
  }

  public getPreferences(workspaceId: string): NotificationPreferencesState {
    return (
      this.prefsByWorkspace.get(workspaceId) ?? {
        inAppEnabled: true,
        emailEnabled: true,
        digestFrequency: 'INSTANT',
      }
    );
  }

  public async updatePreferences(
    workspaceId: string,
    input: UpdateNotificationPreferencesInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ preferences: NotificationPreferencesState }> {
    const current = this.getPreferences(workspaceId);
    const updated: NotificationPreferencesState = {
      inAppEnabled: input.inAppEnabled ?? current.inAppEnabled,
      emailEnabled: input.emailEnabled ?? current.emailEnabled,
      recipientEmail: input.recipientEmail ?? current.recipientEmail,
      digestFrequency: input.digestFrequency ?? current.digestFrequency,
    };
    this.prefsByWorkspace.set(workspaceId, updated);

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.UPDATE,
      targetType: AuditTarget.SETTINGS,
      targetId: workspaceId,
      newState: {
        inAppEnabled: updated.inAppEnabled,
        emailEnabled: updated.emailEnabled,
        digestFrequency: updated.digestFrequency,
      },
      metadata: { event: 'NOTIFICATION_PREFERENCES_UPDATED' },
    });

    return { preferences: updated };
  }

  public async dispatchNotification(
    workspaceId: string,
    input: CreateNotificationInput,
    auditContext?: WorkspaceAuditContext,
  ): Promise<{ notification: Record<string, unknown>; emailDispatched: boolean }> {
    const prefs = this.getPreferences(workspaceId);
    const recipientEmail = input.recipientEmail ?? prefs.recipientEmail;
    const shouldSendEmail =
      Boolean(input.deliverEmail) &&
      prefs.emailEnabled &&
      Boolean(recipientEmail) &&
      typeof this.mailer.sendNotificationEmail === 'function';

    let emailDispatched = false;
    let emailSentAt: Date | undefined;

    if (shouldSendEmail && recipientEmail) {
      await this.mailer.sendNotificationEmail!(
        recipientEmail,
        input.title.trim(),
        input.message.trim(),
        input.category,
      );
      emailDispatched = true;
      emailSentAt = new Date();
    }

    const created = await this.notifications.createNotification({
      workspaceId,
      ...(input.userId ? { userId: input.userId } : {}),
      ...(input.channelId ? { channelId: input.channelId } : {}),
      category: input.category,
      severity: input.severity ?? 'INFO',
      title: input.title.trim(),
      message: input.message.trim(),
      ...(input.actionUrl ? { actionUrl: input.actionUrl } : {}),
      isRead: false,
      emailDispatched,
      ...(emailDispatched && recipientEmail ? { emailRecipient: recipientEmail } : {}),
      ...(emailSentAt ? { emailSentAt } : {}),
      ...(input.metadata ? { metadata: input.metadata } : {}),
    });

    const serialized = serializeDocument(created);

    if (prefs.inAppEnabled) {
      await this.realtime.emitEvent({
        type: RealtimeEventType.NOTIFICATION_CREATED,
        workspaceId,
        ...(input.channelId ? { channelId: input.channelId } : {}),
        data: serialized,
      });
    }

    await this.audit.recordSafe({
      workspaceId,
      userId: auditContext?.actorUserId,
      action: AuditAction.CREATE,
      targetType: AuditTarget.WORKSPACE,
      targetId: String(created._id),
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      newState: {
        category: created.category,
        severity: created.severity,
        emailDispatched,
      },
      metadata: { event: 'NOTIFICATION_DISPATCHED' },
    });

    return { notification: serialized, emailDispatched };
  }

  public async listNotifications(
    workspaceId: string,
    query: ListNotificationsQueryInput,
  ): Promise<ListNotificationsResult> {
    const [pageResult, summarySource] = await Promise.all([
      this.notifications.listByWorkspace(workspaceId, query),
      this.notifications.listByWorkspace(workspaceId, {
        ...(query.channelId ? { channelId: query.channelId } : {}),
        page: 1,
        limit: 100,
      }),
    ]);

    let unreadCount = 0;
    let emailDispatchedCount = 0;
    let criticalCount = 0;

    for (const item of summarySource.data) {
      if (!item.isRead) unreadCount += 1;
      if (item.emailDispatched) emailDispatchedCount += 1;
      if (item.severity === 'CRITICAL') criticalCount += 1;
    }

    return {
      notifications: pageResult.data.map((doc) => serializeDocument(doc)),
      total: pageResult.total,
      page: pageResult.page,
      limit: pageResult.limit,
      totalPages: pageResult.totalPages,
      summary: {
        total: summarySource.total,
        unreadCount,
        emailDispatchedCount,
        criticalCount,
      },
      preferences: this.getPreferences(workspaceId),
    };
  }

  public async markRead(
    workspaceId: string,
    notificationId: string,
  ): Promise<{ notification: Record<string, unknown> }> {
    const updated = await this.notifications.markAsRead(workspaceId, notificationId);
    if (!updated) {
      throw new NotFoundError('Notification not found in workspace');
    }
    return { notification: serializeDocument(updated) };
  }

  public async markAllRead(
    workspaceId: string,
  ): Promise<{ updatedCount: number }> {
    const updatedCount = await this.notifications.markAllAsRead(workspaceId);
    return { updatedCount };
  }

  public async deleteNotification(
    workspaceId: string,
    notificationId: string,
  ): Promise<{ deleted: true; notificationId: string }> {
    const deleted = await this.notifications.softDeleteInWorkspace(
      workspaceId,
      notificationId,
    );
    if (!deleted) {
      throw new NotFoundError('Notification not found in workspace');
    }
    return { deleted: true, notificationId };
  }
}

export const notificationService = new NotificationService();
