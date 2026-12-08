import { DataTypes } from 'sequelize';

export const REVIEW_SOURCES = Object.freeze({
  CUSTOMER: 'customer',
  ADMIN: 'admin',
});

export const ALL_REVIEW_SOURCES = Object.freeze(Object.values(REVIEW_SOURCES));

export const REVIEW_STATUSES = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
});

export const ALL_REVIEW_STATUSES = Object.freeze(Object.values(REVIEW_STATUSES));

export default function defineReviewModel(sequelize) {
  return sequelize.define(
    'Review',
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      productId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'product_id',
      },
      userId: {
        type: DataTypes.UUID,
        allowNull: true,
        defaultValue: null,
        field: 'user_id',
      },
      orderId: {
        type: DataTypes.UUID,
        allowNull: true,
        defaultValue: null,
        field: 'order_id',
      },
      source: {
        type: DataTypes.ENUM(...ALL_REVIEW_SOURCES),
        allowNull: false,
        defaultValue: REVIEW_SOURCES.CUSTOMER,
      },
      reviewerName: {
        type: DataTypes.STRING(120),
        allowNull: false,
        field: 'reviewer_name',
      },
      reviewerLocation: {
        type: DataTypes.STRING(120),
        allowNull: true,
        defaultValue: null,
        field: 'reviewer_location',
      },
      rating: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
      },
      title: {
        type: DataTypes.STRING(150),
        allowNull: true,
        defaultValue: null,
      },
      comment: {
        type: DataTypes.TEXT,
        allowNull: false,
      },
      images: {
        type: DataTypes.JSON,
        allowNull: true,
        defaultValue: null,
      },
      isVerifiedPurchase: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
        field: 'is_verified_purchase',
      },
      status: {
        type: DataTypes.ENUM(...ALL_REVIEW_STATUSES),
        allowNull: false,
        defaultValue: REVIEW_STATUSES.PENDING,
      },
      moderationNote: {
        type: DataTypes.STRING(500),
        allowNull: true,
        defaultValue: null,
        field: 'moderation_note',
      },
      moderatedByAdminId: {
        type: DataTypes.UUID,
        allowNull: true,
        defaultValue: null,
        field: 'moderated_by_admin_id',
      },
      moderatedAt: {
        type: DataTypes.DATE,
        allowNull: true,
        defaultValue: null,
        field: 'moderated_at',
      },
      createdByAdminId: {
        type: DataTypes.UUID,
        allowNull: true,
        defaultValue: null,
        field: 'created_by_admin_id',
      },
      updatedByAdminId: {
        type: DataTypes.UUID,
        allowNull: true,
        defaultValue: null,
        field: 'updated_by_admin_id',
      },
    },
    {
      tableName: 'reviews',
      timestamps: true,
      paranoid: true,
      underscored: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    }
  );
}
