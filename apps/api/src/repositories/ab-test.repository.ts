import { type QueryFilter } from 'mongoose';
import {
  type ABTestStatus,
  type ABTestType,
  type ABTestVariant,
  type ListABTestsQueryInput,
} from '@yt-studio/shared';
import { BaseRepository, type PaginatedResult } from './base.repository.js';
import { ABTestModel, type IABTestDocument } from '../models/ab-test.model.js';

export interface CreateABTestRecord {
  workspaceId: string;
  channelId: string;
  videoId: string;
  testType: ABTestType;
  status: ABTestStatus;
  variants: ABTestVariant[];
  rotationIntervalHours: number;
  confidenceThresholdPercent: number;
  currentVariantIndex: number;
}

export interface IABTestRepository {
  createTest(data: CreateABTestRecord): Promise<IABTestDocument>;
  findByIdInWorkspace(
    workspaceId: string,
    testId: string,
  ): Promise<IABTestDocument | null>;
  listByWorkspace(
    workspaceId: string,
    query?: Partial<ListABTestsQueryInput>,
  ): Promise<PaginatedResult<IABTestDocument>>;
  saveTest(doc: IABTestDocument): Promise<IABTestDocument>;
}

export class ABTestRepository
  extends BaseRepository<IABTestDocument>
  implements IABTestRepository
{
  constructor() {
    super(ABTestModel);
  }

  public async createTest(data: CreateABTestRecord): Promise<IABTestDocument> {
    return this.create({
      ...data,
      isDeleted: false,
    });
  }

  public async findByIdInWorkspace(
    workspaceId: string,
    testId: string,
  ): Promise<IABTestDocument | null> {
    return this.model
      .findOne({ _id: testId, workspaceId, isDeleted: false })
      .exec();
  }

  public async listByWorkspace(
    workspaceId: string,
    query: Partial<ListABTestsQueryInput> = {},
  ): Promise<PaginatedResult<IABTestDocument>> {
    const filter: QueryFilter<IABTestDocument> = {
      workspaceId,
      isDeleted: false,
    };

    if (query.channelId) filter.channelId = query.channelId;
    if (query.videoId) filter.videoId = query.videoId;
    if (query.status) filter.status = query.status;

    return this.findMany(filter, {
      page: query.page,
      limit: query.limit ?? 24,
      sort: { createdAt: -1 },
    });
  }

  public async saveTest(doc: IABTestDocument): Promise<IABTestDocument> {
    return doc.save();
  }
}

export const abTestRepository = new ABTestRepository();
