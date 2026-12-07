import { type QueryFilter } from 'mongoose';
import {
  type ListNotificationsQueryInput,
  type NotificationCategory,
  type NotificationSeverity,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import {
  NotificationModel,
  type INotificationDocument,
} from '../models/notification.model.js';

export interface CreateNotificationRecord {
  workspaceId: string;
  userId?: string;
  channelId?: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  message: string;
  actionUrl?: string;
  isRead: boolean;
  emailDispatched: boolean;
  emailRecipient?: string;
  emailSentAt?: Date;
  metadata?: Record<string, unknown>;
}

export interface INotificationRepository {
  createNotification(
    data: CreateNotificationRecord,
  ): Promise<INotificationDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    notificationId: string,
  ): Promise<INotificationDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListNotificationsQueryInput>,
  ): Promise<PaginatedResult<INotificationDocument>>;
  markAsRead(
    workspaceId: string,
    notificationId: string,
  ): Promise<INotificationDocument | null>;
  markAllAsRead(workspaceId: string): Promise<number>;
  softDeleteInWorkspace(
    workspaceId: string,
    notificationId: string,
  ): Promise<INotificationDocument | null>;
}

export class NotificationRepository
  extends BaseRepository<INotificationDocument>
  implements INotificationRepository
{
  constructor() {
    super(NotificationModel);
  }

  public async createNotification(
    data: CreateNotificationRecord,
  ): Promise<INotificationDocument> {
    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    notificationId: string,
  ): Promise<INotificationDocument | null> {
    return this.model
      .findOne({ _id: notificationId, workspaceId, isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListNotificationsQueryInput> = {},
  ): Promise<PaginatedResult<INotificationDocument>> {
    const filter: QueryFilter<INotificationDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.category) filter.category = query.category;
    if (query.severity) filter.severity = query.severity;
    if (query.channelId) filter.channelId = query.channelId;
    if (query.unreadOnly) filter.isRead = false;

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit ?? 24,
      sort: { createdAt: -1 },
    });
  }

  public async markAsRead(
    workspaceId: string,
    notificationId: string,
  ): Promise<INotificationDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: notificationId, workspaceId, isDeleted: false },
        { $set: { isRead: true, readAt: new Date() } },
        { new: true },
      )
      .exec();
  }

  public async markAllAsRead(workspaceId: string): Promise<number> {
    const res = await this.model
      .updateMany(
        { workspaceId, isRead: false, isDeleted: false },
        { $set: { isRead: true, readAt: new Date() } },
      )
      .exec();
    return res.modifiedCount ?? 0;
  }

  public async softDeleteInWorkspace(
    workspaceId: string,
    notificationId: string,
  ): Promise<INotificationDocument | null> {
    return this.model
      .findOneAndUpdate(
        { _id: notificationId, workspaceId, isDeleted: false },
        { $set: { isDeleted: true, deletedAt: new Date() } },
        { new: true },
      )
      .exec();
  }
}

export const notificationRepository = new NotificationRepository();
